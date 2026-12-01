#!/usr/bin/env node
// Sincroniza los supermercados Bonpreu i Esclat y sus horarios por fecha en
// `stores` / `store_hours`. Debe ejecutarse a diario: la web publica una semana
// y los domingos y festivos del mes siguiente. No toca el catálogo.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=200, KEEP_DAYS=60, DELAY_MS=500
import {
  assertDirectory, buildDirectory, CHAIN, isSupermarket, normalizeStore, parseLocator,
  SOURCE_URL, summarize, unknownSections,
} from './lib/bonpreu-directory.mjs';
import { addDays } from './lib/mercadona-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 200));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const DELAY_MS = Math.max(200, Number(process.env.DELAY_MS || 500));
const RUN_START = new Date().toISOString();
const USER_AGENT = 'Mozilla/5.0 (compatible; store-directory-sync)';

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(label, url, init = {}, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      // El cuerpo se lee aquí para reintentar también las respuestas cortadas.
      const body = await response.text();
      if (response.ok) return { body, headers: response.headers };
      lastError = new Error(`${label}: HTTP ${response.status} ${body.slice(0, 300)}`);
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    if (attempt < tries - 1) await sleep(750 * 2 ** attempt);
  }
  throw lastError;
}

const page = async (label, url) => (await request(label, url, { headers: { 'User-Agent': USER_AGENT } })).body;

async function fetchPages(stores) {
  const pages = new Map();
  let failedInARow = 0;
  for (const store of stores) {
    await sleep(DELAY_MS);
    try {
      pages.set(store.external_id, await page(`ficha ${store.external_id}`, store.store_url));
      failedInARow = 0;
    } catch (error) {
      console.log(`[bonpreu-directory] ${error.message.slice(0, 200)}`);
      if (++failedInARow >= 5) throw new Error('cinco fichas seguidas sin respuesta');
    }
  }
  return pages;
}

const rest = (label, path, { headers, ...init } = {}) => request(label, `${SUPABASE_URL}/rest/v1/${path}`, {
  ...init,
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...headers },
});

async function upsert(table, rows) {
  for (let index = 0; index < rows.length; index += 500) {
    await rest(`upsert ${table}`, table, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(index, index + 500)),
    });
  }
}

async function publishedCount() {
  const response = await rest(
    'estado previo',
    `stores?chain=eq.${CHAIN}&published=is.true&select=external_id&limit=1`,
    { headers: { Prefer: 'count=exact' } },
  );
  const count = Number(response.headers.get('content-range')?.split('/')[1]);
  if (!Number.isFinite(count)) throw new Error('no se pudo contar las tiendas publicadas');
  return count;
}

async function main() {
  console.log(`[bonpreu-directory] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const sourceDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const list = parseLocator(await page('buscador', SOURCE_URL));
  const candidates = list.filter(isSupermarket)
    .map((raw) => normalizeStore(raw, sourceDate, RUN_START)).filter(Boolean);
  console.log(`[bonpreu-directory] ${list.length} establecimientos · ${candidates.length} supermercados`);
  if (candidates.length < MIN_STORES) throw new Error(`solo ${candidates.length} supermercados (minimo ${MIN_STORES})`);

  const directory = buildDirectory(list, await fetchPages(candidates), { sourceDate, syncedAt: RUN_START });
  const { stores, hours, issues, rejected, read } = directory;
  console.log(`[bonpreu-directory] ${stores.length} tiendas · ${hours.length} fechas · ${rejected} rechazadas · ${issues.length} incidencias`);
  console.log(`[bonpreu-directory] ${JSON.stringify(summarize(directory))}`);
  for (const issue of issues.slice(0, 10)) console.log(`[bonpreu-directory] incidencia ${issue}`);
  const unknown = unknownSections(list);
  if (unknown.length) console.log(`[bonpreu-directory] secciones sin etiqueta: ${unknown.join(', ')}`);

  const previousCount = SUPABASE_URL && SUPABASE_KEY ? await publishedCount() : 0;
  assertDirectory(directory, { minStores: MIN_STORES, previousCount });
  if (DRY_RUN) return;

  await upsert('stores', stores);
  await upsert('store_hours', hours);
  const before = encodeURIComponent(RUN_START);
  // Fechas futuras que ya no se anuncian; solo en las fichas leídas hoy.
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&external_id=in.(${read.join(',')})&date=gte.${sourceDate}&synced_at=lt.${before}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(sourceDate, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[bonpreu-directory] OK');
}

main().catch((error) => {
  console.error('[bonpreu-directory] ERROR', error);
  process.exit(1);
});
