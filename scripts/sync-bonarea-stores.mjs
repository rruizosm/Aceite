#!/usr/bin/env node
// Sincroniza el directorio de tiendas bonÀrea y sus horarios en `stores` /
// `store_hours`. Pensado para ejecutarse a diario desde un PC. Lee ficha y
// calendario de cada tienda (unas 1.250 peticiones). No toca el catálogo.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=580, KEEP_DAYS=60, CONCURRENCY=3
//      MAX_STORES=n     solo las n primeras tiendas (requiere DRY_RUN=1)
//      OUTPUT_FILE=ruta guarda el directorio generado en JSON, para revisarlo
import { writeFile } from 'node:fs/promises';
import {
  addDays, assertDirectory, buildDirectory, isSpain, parseCalendar, parseGeocode,
  CALENDAR_URL, CHAIN, GEOCODE_URL, LIST_OPTIONS, LOCATOR_URL,
} from './lib/bonarea-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 580));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const CONCURRENCY = Math.min(6, Math.max(1, Number(process.env.CONCURRENCY || 3)));
const MAX_STORES = Number(process.env.MAX_STORES || Infinity);
const RUN_START = new Date().toISOString();

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}
if (!DRY_RUN && MAX_STORES !== Infinity) throw new Error('MAX_STORES solo se admite con DRY_RUN=1');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(label, url, init, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = new Error(`${label}: ${error.message}`);
    }
    if (attempt < tries - 1) await sleep(1000 * 2 ** attempt);
  }
  throw lastError;
}

const post = (label, url, fields) => download(label, url, { method: 'POST', body: new URLSearchParams(fields) });

async function readList() {
  const items = [];
  for (const option of LIST_OPTIONS) {
    const list = await post(`lista ${option}`, `${LOCATOR_URL}Get`, { [`options[${option}]`]: 'true', language: 'es' });
    if (!Array.isArray(list) || !list.length) throw new Error(`lista ${option}: vacia o con otro formato`);
    items.push(...list);
  }
  return items;
}

async function readPlace(item) {
  const { latitude, longitude } = item.coordenades;
  const data = await download(`ubicacion ${item.id}`, `${GEOCODE_URL}?lat=${latitude}&lon=${longitude}`);
  const place = parseGeocode(data);
  if (!place) throw new Error(`ubicacion ${item.id}: sin codigo postal`);
  return place;
}

/** `known`: ubicación ya guardada; se reutiliza si la tienda no se ha movido. */
async function readStore(item, known) {
  const detail = await post(`ficha ${item.id}`, `${LOCATOR_URL}GetByID`, { id: item.id, tipus: item.type, language: 'es' });
  if (!detail?.address?.street) throw new Error(`ficha ${item.id}: sin direccion`);
  const info = await post(`calendario ${item.id}`, CALENDAR_URL, { id: item.id });
  if (!info?.success) throw new Error(`calendario ${item.id}: sin respuesta`);
  const saved = known.get(String(item.id));
  const moved = !saved || saved.latitude !== item.coordenades.latitude || saved.longitude !== item.coordenades.longitude;
  return { item, detail, calendar: parseCalendar(info.htmlInfoShop), place: moved ? await readPlace(item) : saved };
}

/** Una entrada por tienda; la que no se pueda leer queda con `detail: null`. */
async function readStores(items, known) {
  const entries = items.map((item) => ({ item, detail: null }));
  let next = 0;
  let done = 0;
  let streak = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < entries.length) {
      const index = next++;
      try {
        entries[index] = await readStore(entries[index].item, known);
        streak = 0;
      } catch (error) {
        console.warn(`[bonarea-stores] ${error.message}`);
        // Un bloqueo o una caída: no tiene sentido seguir insistiendo.
        if (++streak >= 20) throw new Error('demasiadas tiendas seguidas sin leer');
      }
      if (++done % 100 === 0) console.log(`[bonarea-stores] tiendas ${done}/${entries.length}`);
      await sleep(200);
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

/** Tiendas ya guardadas (menos de 1.000). */
async function savedStores() {
  const response = await rest('estado previo',
    `stores?chain=eq.${CHAIN}&select=external_id,published,latitude,longitude,postal_code,city,province&order=external_id&limit=1000`);
  return response.json();
}

function summary({ horizon, stores, hours, issues, notes, rejected, failed }) {
  const count = (list, key) => Object.fromEntries(list.reduce((m, item) => m.set(key(item), (m.get(key(item)) ?? 0) + 1), new Map()));
  console.log(`[bonarea-stores] ${stores.length} tiendas (${stores.filter((s) => s.published).length} publicables) · ${hours.length} fechas hasta ${horizon} · ${rejected} rechazadas · ${failed.length} sin ficha · ${issues.length} incidencias`);
  console.log(`[bonarea-stores] formatos ${JSON.stringify(count(stores, (s) => s.format))} · estados ${JSON.stringify(count(stores, (s) => s.status))}`);
  console.log(`[bonarea-stores] días ${JSON.stringify(count(hours, (h) => `${h.status}${h.opens ? '' : '/sin horas'}${h.special_code ? `/${h.special_code}` : ''}`))}`);
  for (const issue of issues.slice(0, 30)) console.log(`[bonarea-stores] incidencia ${issue}`);
  for (const note of notes) console.log(`[bonarea-stores] nota ${note}`);
}

async function main() {
  console.log(`[bonarea-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const list = await readList();
  const spain = list.filter(isSpain);
  console.log(`[bonarea-stores] ${list.length} tiendas en el localizador, ${spain.length} en España`);
  if (spain.length < Math.min(MIN_STORES, MAX_STORES)) throw new Error(`solo ${spain.length} tiendas en la lista`);
  const previous = SUPABASE_URL && SUPABASE_KEY ? await savedStores() : [];
  const known = new Map(previous.map((row) => [row.external_id, row]));
  const directory = buildDirectory(await readStores(spain.slice(0, MAX_STORES), known), { today, syncedAt: RUN_START });
  summary(directory);
  if (process.env.OUTPUT_FILE) await writeFile(process.env.OUTPUT_FILE, JSON.stringify(directory));

  if (MAX_STORES !== Infinity) return console.log('[bonarea-stores] prueba parcial: sin comprobaciones');
  assertDirectory(directory, { minStores: MIN_STORES, previousCount: previous.filter((row) => row.published).length });
  console.log('[bonarea-stores] comprobaciones superadas');
  if (DRY_RUN) return;

  const { stores, hours, failed, unreadable } = directory;
  await upsert('stores', stores);
  await upsert('store_hours', hours);
  // Una tienda que hoy no se ha podido leer conserva sus datos anteriores.
  const keepList = (ids) => (ids.length ? `&external_id=not.in.(${ids.map(encodeURIComponent).join(',')})` : '');
  const before = encodeURIComponent(RUN_START);
  await rest('limpiar fechas retiradas',
    `store_hours?chain=eq.${CHAIN}&date=gte.${today}&synced_at=lt.${before}${keepList([...failed, ...unreadable])}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(today, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}${keepList(failed)}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[bonarea-stores] OK');
}

main().catch((error) => {
  console.error('[bonarea-stores] ERROR', error);
  process.exit(1);
});
