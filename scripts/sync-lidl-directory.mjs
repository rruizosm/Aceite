#!/usr/bin/env node
// Sincroniza las tiendas Lidl España y sus horarios por fecha en `stores` /
// `store_hours`. Debe ejecutarse a diario: Lidl publica unos pocos días vista.
// No toca `lidl_stores` (de eso se encarga sync-lidl-stores.mjs).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE, LIDL_STORES_API_KEY
//      DRY_RUN=1, PAGE_SIZE=250, MIN_STORES=700, KEEP_DAYS=60
import { assertDirectory, buildDirectory, CHAIN, summarize } from './lib/lidl-directory.mjs';
import { addDays } from './lib/mercadona-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const API_KEY = process.env.LIDL_STORES_API_KEY;
const DRY_RUN = process.env.DRY_RUN === '1';
const PAGE_SIZE = Math.min(250, Math.max(20, Number(process.env.PAGE_SIZE || 250)));
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 700));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const RUN_START = new Date().toISOString();
const DIRECTORY_URL = 'https://live.api.schwarz/odj/stores-api/v2/myapi/stores-frontend/stores';

if (!API_KEY) throw new Error('Falta LIDL_STORES_API_KEY');
if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}

async function request(label, url, init = {}, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (response.ok) return response;
      lastError = new Error(`${label}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 750 * 2 ** attempt));
  }
  throw lastError;
}

async function fetchAllStores() {
  const stores = [];
  let total = null;
  for (let offset = 0; total == null || offset < total; offset += PAGE_SIZE) {
    const url = new URL(DIRECTORY_URL);
    url.search = new URLSearchParams({ limit: PAGE_SIZE, offset, country_code: 'ES' });
    const response = await request(`directorio offset=${offset}`, url, {
      headers: { Accept: 'application/json', 'x-apikey': API_KEY },
    });
    const payload = await response.json();
    const items = Array.isArray(payload?.items) ? payload.items : null;
    const reportedTotal = Number(payload?.meta?.total);
    if (!items || !Number.isFinite(reportedTotal) || reportedTotal < 1) {
      throw new Error(`directorio Lidl invalido en offset=${offset}`);
    }
    total ??= reportedTotal;
    if (reportedTotal !== total) throw new Error(`el total de tiendas cambio durante la paginacion (${total} -> ${reportedTotal})`);
    if (items.length === 0) throw new Error(`pagina vacia en ${offset}/${total}`);
    stores.push(...items);
  }
  if (stores.length !== total) throw new Error(`se esperaban ${total} tiendas y llegaron ${stores.length}`);
  return stores;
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
  console.log(`[lidl-directory] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const sourceDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const directory = buildDirectory(await fetchAllStores(), { sourceDate, syncedAt: RUN_START });
  const { stores, hours, issues, rejected } = directory;
  console.log(`[lidl-directory] ${stores.length} tiendas · ${hours.length} fechas · ${rejected} rechazadas · ${issues.length} incidencias`);
  console.log(`[lidl-directory] ${JSON.stringify(summarize(directory))}`);
  for (const issue of issues.slice(0, 10)) console.log(`[lidl-directory] incidencia ${issue}`);

  const previousCount = SUPABASE_URL && SUPABASE_KEY ? await publishedCount() : 0;
  assertDirectory(directory, { minStores: MIN_STORES, previousCount });
  if (DRY_RUN) return;

  await upsert('stores', stores);
  await upsert('store_hours', hours);
  const before = encodeURIComponent(RUN_START);
  // Fechas futuras que Lidl ya no anuncia.
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&date=gte.${sourceDate}&synced_at=lt.${before}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(sourceDate, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[lidl-directory] OK');
}

main().catch((error) => {
  console.error('[lidl-directory] ERROR', error);
  process.exit(1);
});
