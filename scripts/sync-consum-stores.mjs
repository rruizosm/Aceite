#!/usr/bin/env node
// Sincroniza el directorio de tiendas Consum y Charter y sus horarios en
// `stores` / `store_hours`. Pensado para ejecutarse a diario desde un PC. Lee
// una ficha por tienda (unas 1.050 peticiones).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=1000, KEEP_DAYS=60, CONCURRENCY=3
//      MAX_STORES=n     solo las n primeras fichas (requiere DRY_RUN=1)
//      OUTPUT_FILE=ruta guarda el directorio generado en JSON, para revisarlo
import { writeFile } from 'node:fs/promises';
import {
  addDays, assertDirectory, buildDirectory, parseMap, parsePage, splitAddress, CHAIN, MAP_URL,
} from './lib/consum-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 1000));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const CONCURRENCY = Math.min(6, Math.max(1, Number(process.env.CONCURRENCY || 3)));
const MAX_STORES = Number(process.env.MAX_STORES || Infinity);
const RUN_START = new Date().toISOString();
// Geocodificador oficial del IGN, para las fichas sin código postal.
const GEOCODER = 'https://www.cartociudad.es/geocoder/api/geocoder/reverseGeocode';

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}
if (!DRY_RUN && MAX_STORES !== Infinity) throw new Error('MAX_STORES solo se admite con DRY_RUN=1');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(label, url, read, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await read(response);
    } catch (error) {
      lastError = new Error(`${label}: ${error.message}`);
    }
    if (attempt < tries - 1) await sleep(1000 * 2 ** attempt);
  }
  throw lastError;
}

async function readPage(entry) {
  if (!entry.url) throw new Error(`ficha ${entry.id}: sin direccion web`);
  const page = parsePage(await download(`ficha ${entry.id}`, entry.url, (r) => r.text()));
  if (!page) throw new Error(`ficha ${entry.id}: formato desconocido`);
  return page;
}

/** Una ficha por tienda; la que no se pueda leer queda con `page: null`. */
async function readPages(list) {
  const entries = list.map((entry) => ({ entry, page: null, postal: null }));
  let next = 0;
  let done = 0;
  let streak = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < entries.length) {
      const item = entries[next++];
      try {
        item.page = await readPage(item.entry);
        streak = 0;
      } catch (error) {
        console.warn(`[consum-stores] ${error.message}`);
        // Un bloqueo o una caída: no tiene sentido seguir insistiendo.
        if (++streak >= 20) throw new Error('demasiadas fichas seguidas sin leer');
      }
      if (++done % 200 === 0) console.log(`[consum-stores] fichas ${done}/${entries.length}`);
      await sleep(100);
    }
  }));
  return entries;
}

/** Código postal de las fichas que no lo traen: el ya guardado o CartoCiudad. */
async function completePostalCodes(entries, previous) {
  const saved = new Map(previous.map((row) => [row.external_id, row]));
  const missing = entries.filter(({ page }) => page && !splitAddress(page.address).postalCode);
  let asked = 0;
  for (const item of missing) {
    const { id, latitude, longitude } = item.entry;
    const old = saved.get(id);
    // Si la tienda no se ha movido, vale el que ya se guardó.
    if (old && old.latitude === latitude && old.longitude === longitude) {
      item.postal = { postalCode: old.postal_code, city: old.city };
      continue;
    }
    asked += 1;
    try {
      const found = await download(`cartociudad ${id}`, `${GEOCODER}?lon=${longitude}&lat=${latitude}`, (r) => r.json());
      if (/^\d{5}$/.test(found?.postalCode ?? '')) item.postal = { postalCode: found.postalCode, city: found.poblacion || found.muni };
      else console.warn(`[consum-stores] cartociudad ${id}: sin codigo postal`);
    } catch (error) {
      console.warn(`[consum-stores] ${error.message}`);
    }
    await sleep(150);
  }
  console.log(`[consum-stores] ${missing.length} fichas sin codigo postal (${asked} consultadas en CartoCiudad)`);
}

async function rest(label, path, { headers, ...init } = {}, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...init,
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...headers },
        signal: AbortSignal.timeout(30000),
      });
      if (response.ok) return response;
      lastError = new Error(`${label}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    await sleep(750 * 2 ** attempt);
  }
  throw lastError;
}

async function upsert(table, rows) {
  for (let index = 0; index < rows.length; index += 500) {
    await rest(`upsert ${table}`, table, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(index, index + 500)),
    });
  }
}

async function publishedStores() {
  const stores = [];
  for (let from = 0; ; from += 1000) {
    const response = await rest('estado previo',
      `stores?chain=eq.${CHAIN}&published=is.true&select=external_id,postal_code,city,latitude,longitude&order=external_id&limit=1000&offset=${from}`);
    const page = await response.json();
    stores.push(...page);
    if (page.length < 1000) return stores;
  }
}

function summary({ horizon, stores, hours, issues, rejected, failed }) {
  const count = (list, key) => Object.fromEntries(list.reduce((m, item) => m.set(key(item), (m.get(key(item)) ?? 0) + 1), new Map()));
  console.log(`[consum-stores] ${stores.length} tiendas (${stores.filter((s) => s.published).length} publicables) · ${hours.length} fechas hasta ${horizon} · ${rejected} rechazadas · ${failed.length} sin ficha · ${issues.length} incidencias`);
  console.log(`[consum-stores] formatos ${JSON.stringify(count(stores, (s) => s.format))} · estados ${JSON.stringify(count(stores, (s) => s.status))}`);
  console.log(`[consum-stores] días ${JSON.stringify(count(hours, (h) => `${h.status}${h.special_code ? `/${h.special_code}` : ''}`))}`);
  for (const issue of issues.slice(0, 30)) console.log(`[consum-stores] incidencia ${issue}`);
}

async function main() {
  console.log(`[consum-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const list = parseMap(await download('mapa', MAP_URL, (r) => r.json()));
  console.log(`[consum-stores] ${list.length} tiendas en el mapa`);
  if (list.length < Math.min(MIN_STORES, MAX_STORES)) throw new Error(`solo ${list.length} tiendas en el mapa`);
  const previous = SUPABASE_URL && SUPABASE_KEY ? await publishedStores() : [];
  const entries = await readPages(list.slice(0, MAX_STORES));
  await completePostalCodes(entries, previous);
  const directory = buildDirectory(entries, { today, syncedAt: RUN_START });
  summary(directory);
  if (process.env.OUTPUT_FILE) await writeFile(process.env.OUTPUT_FILE, JSON.stringify(directory));

  if (MAX_STORES !== Infinity) return console.log('[consum-stores] prueba parcial: sin comprobaciones');
  assertDirectory(directory, { minStores: MIN_STORES, previousCount: previous.length });
  console.log('[consum-stores] comprobaciones superadas');
  if (DRY_RUN) return;

  const { stores, hours, failed } = directory;
  await upsert('stores', stores);
  await upsert('store_hours', hours);
  // Una ficha que ha fallado hoy conserva sus datos anteriores.
  const keep = failed.length ? `&external_id=not.in.(${failed.map(encodeURIComponent).join(',')})` : '';
  const before = encodeURIComponent(RUN_START);
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&date=gte.${today}&synced_at=lt.${before}${keep}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(today, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}${keep}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[consum-stores] OK');
}

main().catch((error) => {
  console.error('[consum-stores] ERROR', error);
  process.exit(1);
});
