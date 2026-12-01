#!/usr/bin/env node
// Sincroniza el directorio de tiendas Dia y sus horarios en `stores` /
// `store_hours`. Pensado para ejecutarse a diario desde un PC (dia.es bloquea
// las IPs de datacenter). Lee una ficha por tienda (unas 2.500 peticiones).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=2300, KEEP_DAYS=60, CONCURRENCY=3
//      MAX_STORES=n     solo las n primeras fichas (requiere DRY_RUN=1)
//      OUTPUT_FILE=ruta guarda el directorio generado en JSON, para revisarlo
import { writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import {
  addDays, assertDirectory, buildDirectory, mergeWeek, parseList, parseListUrl, weekRetries,
  CHAIN, DETAIL_URL, SOURCE_URL,
} from './lib/dia-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 2300));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const CONCURRENCY = Math.min(6, Math.max(1, Number(process.env.CONCURRENCY || 3)));
const MAX_STORES = Number(process.env.MAX_STORES || Infinity);
const RUN_START = new Date().toISOString();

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

async function readList() {
  const url = parseListUrl(await download('buscador', SOURCE_URL, (r) => r.text()));
  const bytes = await download('lista', url, async (r) => Buffer.from(await r.arrayBuffer()));
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return parseList(JSON.parse((gzipped ? gunzipSync(bytes) : bytes).toString('utf8')));
}

async function readDetail(id) {
  const read = () => download(`ficha ${id}`, `${DETAIL_URL}${id}`, (r) => r.json());
  let detail = await read();
  if (!detail?.direccionPostal) throw new Error(`ficha ${id}: sin direccion`);
  // dia.es omite a ratos días del horario semanal: se repite y se unen.
  for (let again = 0; again < weekRetries(detail); again++) {
    await sleep(Math.min(1500, 300 * (again + 1)));
    detail = mergeWeek(detail, await read().catch(() => ({})));
  }
  return detail;
}

/** Una ficha por tienda; la que no se pueda leer queda con `detail: null`. */
async function readDetails(rows) {
  const entries = rows.map((row) => ({ row, detail: null }));
  let next = 0;
  let done = 0;
  let streak = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < entries.length) {
      const entry = entries[next++];
      try {
        entry.detail = await readDetail(entry.row.idTienda);
        streak = 0;
      } catch (error) {
        console.warn(`[dia-stores] ${error.message}`);
        // Un bloqueo o una caída: no tiene sentido seguir insistiendo.
        if (++streak >= 20) throw new Error('demasiadas fichas seguidas sin leer');
      }
      if (++done % 250 === 0) console.log(`[dia-stores] fichas ${done}/${entries.length}`);
      await sleep(100);
    }
  }));
  return entries;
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

async function publishedIds() {
  const ids = [];
  for (let from = 0; ; from += 1000) {
    const response = await rest('estado previo',
      `stores?chain=eq.${CHAIN}&published=is.true&select=external_id&order=external_id&limit=1000&offset=${from}`);
    const page = await response.json();
    ids.push(...page.map((row) => row.external_id));
    if (page.length < 1000) return ids;
  }
}

function summary({ horizon, stores, hours, issues, rejected, failed }) {
  const count = (list, key) => Object.fromEntries(list.reduce((m, item) => m.set(key(item), (m.get(key(item)) ?? 0) + 1), new Map()));
  console.log(`[dia-stores] ${stores.length} tiendas (${stores.filter((s) => s.published).length} publicables) · ${hours.length} fechas hasta ${horizon} · ${rejected} rechazadas · ${failed.length} sin ficha · ${issues.length} incidencias`);
  console.log(`[dia-stores] estados ${JSON.stringify(count(stores, (s) => s.status))}`);
  console.log(`[dia-stores] días ${JSON.stringify(count(hours, (h) => `${h.status}${h.special_code ? `/${h.special_code}` : ''}`))}`);
  for (const issue of issues.slice(0, 30)) console.log(`[dia-stores] incidencia ${issue}`);
}

async function main() {
  console.log(`[dia-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const list = await readList();
  console.log(`[dia-stores] ${list.length} tiendas Dia en la lista`);
  if (list.length < Math.min(MIN_STORES, MAX_STORES)) throw new Error(`solo ${list.length} tiendas en la lista`);
  const directory = buildDirectory(await readDetails(list.slice(0, MAX_STORES)), { today, syncedAt: RUN_START });
  summary(directory);
  if (process.env.OUTPUT_FILE) await writeFile(process.env.OUTPUT_FILE, JSON.stringify(directory));

  const previous = SUPABASE_URL && SUPABASE_KEY ? await publishedIds() : [];
  if (MAX_STORES !== Infinity) return console.log('[dia-stores] prueba parcial: sin comprobaciones');
  assertDirectory(directory, { minStores: MIN_STORES, previousCount: previous.length });
  console.log('[dia-stores] comprobaciones superadas');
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
  console.log('[dia-stores] OK');
}

main().catch((error) => {
  console.error('[dia-stores] ERROR', error);
  process.exit(1);
});
