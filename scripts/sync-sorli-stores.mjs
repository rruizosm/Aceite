#!/usr/bin/env node
// Sincroniza el directorio de supermercados Sorli y sus horarios en `stores` /
// `store_hours`. Pensado para ejecutarse a diario.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=90, KEEP_DAYS=60, HORIZON_DAYS=28
//      OUTPUT_FILE=ruta guarda el directorio generado en JSON, para revisarlo
import { writeFile } from 'node:fs/promises';
import {
  addDays, assertDirectory, buildDirectory, decode, CHAIN, CITIES_URL, STORES_URL,
} from './lib/sorli-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 90));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const HORIZON_DAYS = Math.min(60, Math.max(7, Number(process.env.HORIZON_DAYS || 28)));
const RUN_START = new Date().toISOString();

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(label, url, init = {}, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (response.ok) return response;
      lastError = new Error(`${label}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      lastError = new Error(`${label}: ${error.message}`);
    }
    if (attempt < tries - 1) await sleep(750 * 2 ** attempt);
  }
  throw lastError;
}

/** Todas las páginas de una colección de la API de WordPress. */
async function readAll(label, url) {
  const items = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const response = await request(label, `${url}?per_page=100&page=${page}`);
    pages = Number(response.headers.get('x-wp-totalpages'));
    const total = Number(response.headers.get('x-wp-total'));
    const batch = await response.json();
    if (!Array.isArray(batch) || !pages) throw new Error(`${label}: respuesta inesperada`);
    items.push(...batch);
    if (page === pages && items.length !== total) throw new Error(`${label}: ${items.length} de ${total}`);
  }
  return items;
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
  const response = await rest('estado previo',
    `stores?chain=eq.${CHAIN}&published=is.true&select=external_id&limit=1`, { headers: { Prefer: 'count=exact' } });
  const count = Number(response.headers.get('content-range')?.split('/')[1]);
  if (!Number.isFinite(count)) throw new Error('no se pudo contar las tiendas publicadas');
  return count;
}

function summary({ total, stores, hours, issues, corrected, unlocated, unparsed, rejected }) {
  const dates = hours.map((row) => row.date).sort();
  console.log(`[sorli-stores] ${total} supermercados · ${stores.length} cargables (${stores.filter((s) => s.published).length} publicables) · ${unlocated.length} sin coordenadas · ${rejected} rechazados · ${unparsed.length} horarios ilegibles`);
  console.log(`[sorli-stores] ${hours.length} fechas de ${dates[0]} a ${dates.at(-1)} (${hours.filter((r) => r.status === 'closed').length} cerradas, ${hours.filter((r) => r.opens_2).length} partidas)`);
  for (const label of corrected) console.log(`[sorli-stores] ubicacion corregida ${label}`);
  for (const label of unlocated) console.log(`[sorli-stores] sin coordenadas ${label}`);
  for (const issue of issues) console.log(`[sorli-stores] incidencia ${issue}`);
}

async function main() {
  console.log(`[sorli-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const items = await readAll('tiendas', STORES_URL);
  const cities = new Map((await readAll('municipios', CITIES_URL)).map((city) => [city.id, decode(city.name)]));
  const directory = buildDirectory(items, cities, { today, syncedAt: RUN_START, days: HORIZON_DAYS });
  summary(directory);
  if (process.env.OUTPUT_FILE) await writeFile(process.env.OUTPUT_FILE, JSON.stringify(directory));

  const previousCount = SUPABASE_URL && SUPABASE_KEY ? await publishedCount() : 0;
  assertDirectory(directory, { minStores: MIN_STORES, previousCount });
  console.log('[sorli-stores] comprobaciones superadas');
  if (DRY_RUN) return;

  await upsert('stores', directory.stores);
  await upsert('store_hours', directory.hours);
  const before = encodeURIComponent(RUN_START);
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&date=gte.${today}&synced_at=lt.${before}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(today, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[sorli-stores] OK');
}

main().catch((error) => {
  console.error('[sorli-stores] ERROR', error);
  process.exit(1);
});
