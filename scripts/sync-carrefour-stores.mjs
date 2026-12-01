#!/usr/bin/env node
// Sincroniza el directorio de tiendas Carrefour de España y sus horarios en
// `stores` / `store_hours`. Pensado para ejecutarse a diario desde un PC (usa
// curl: Cloudflare bloquea las IPs de datacenter).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=1500, KEEP_DAYS=60
//      REFRESH_PHONES=1  vuelve a leer las fichas ya consultadas
//      PHONE_MAX=n       tope de fichas leídas en esta ejecución
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  addDays, assertDirectory, buildDirectory, isLandline, parseCustomerPhone, CALENDAR_URL, CHAIN, SOURCE_URL,
} from './lib/carrefour-stores.mjs';

const execFileP = promisify(execFile);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 1500));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const PHONE_MAX = Number(process.env.PHONE_MAX ?? Infinity);
const REFRESH_PHONES = process.env.REFRESH_PHONES === '1';
const RUN_START = new Date().toISOString();
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(label, url, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const { stdout } = await execFileP('curl', [
        '-sSL', '--compressed', '--max-time', '60', '-A', UA, '-H', 'Accept-Language: es-ES,es;q=0.9',
        '-w', '\n__HTTP__%{http_code}', url,
      ], { maxBuffer: 32 * 1024 * 1024 });
      const mark = stdout.lastIndexOf('\n__HTTP__');
      const status = stdout.slice(mark + 9).trim();
      if (status !== '200') throw new Error(`HTTP ${status}`);
      return stdout.slice(0, mark);
    } catch (error) {
      lastError = new Error(`${label}: ${error.message.split('\n')[0]}`);
    }
    if (attempt < tries - 1) await sleep(1000 * 2 ** attempt);
  }
  throw lastError;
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

// Tiendas ya guardadas: recuento publicado y teléfonos que no hay que volver a leer.
async function previousState() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const response = await rest('estado previo',
      `stores?chain=eq.${CHAIN}&select=external_id,phone,published&order=external_id&limit=1000&offset=${from}`);
    const page = await response.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return {
    previousCount: rows.filter((r) => r.published).length,
    phones: new Map(rows.filter((r) => r.phone).map((r) => [r.external_id, r.phone])),
  };
}

// Un móvil del listado puede ser el WhatsApp del responsable: se sustituye por
// el teléfono de atención al cliente de la ficha y, si no se lee, se deja vacío.
async function resolvePhones(stores, known) {
  const pending = [];
  for (const store of stores) {
    if (!store.phone || isLandline(store.phone)) continue;
    const previous = known.get(store.external_id);
    store.phone = previous ?? null;
    if (store.store_url && (REFRESH_PHONES || !previous)) pending.push(store);
  }
  const batch = pending.slice(0, PHONE_MAX);
  console.log(`[carrefour-stores] fichas a leer por teléfono: ${batch.length} de ${pending.length}`);
  let found = 0;
  let failures = 0;
  for (const [index, store] of batch.entries()) {
    try {
      const phone = parseCustomerPhone(await download('ficha', store.store_url, 2));
      if (phone) { store.phone = phone; found += 1; }
      failures = 0;
    } catch (error) {
      console.warn(`[carrefour-stores] ${store.external_id} sin ficha: ${error.message}`);
      if (++failures >= 15) {
        console.warn('[carrefour-stores] demasiados fallos seguidos: se dejan de leer fichas');
        break;
      }
    }
    if ((index + 1) % 100 === 0) console.log(`[carrefour-stores] fichas ${index + 1}/${batch.length}`);
    await sleep(500);
  }
  console.log(`[carrefour-stores] teléfonos leídos: ${found}`);
}

async function main() {
  console.log(`[carrefour-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const cache = `?timestamp=${Date.now()}`;
  const xml = await download('locations.aspx', `${SOURCE_URL}${cache}`);
  const calendar = await download('data-festivos.aspx', `${CALENDAR_URL}${cache}`);
  const directory = buildDirectory(xml, calendar, { today, syncedAt: RUN_START });
  const { stores, hours, issues, rejected, coverage } = directory;
  console.log(`[carrefour-stores] ${stores.length} tiendas (${stores.filter((s) => s.published).length} publicables) · ${hours.length} fechas · ${hours.filter((h) => h.opens).length} con horas · ${rejected} rechazadas · ${issues.length} incidencias`);
  console.log(`[carrefour-stores] tiendas con calendario por mes: ${JSON.stringify(coverage)}`);
  for (const issue of issues.slice(0, 20)) console.log(`[carrefour-stores] incidencia ${issue}`);

  const previous = SUPABASE_URL && SUPABASE_KEY ? await previousState() : { previousCount: 0, phones: new Map() };
  assertDirectory(directory, { minStores: MIN_STORES, previousCount: previous.previousCount });
  await resolvePhones(stores, previous.phones);
  if (DRY_RUN) return;

  await upsert('stores', stores);
  await upsert('store_hours', hours);
  const before = encodeURIComponent(RUN_START);
  // Fechas futuras que ya no se generan (cambios de horario o de calendario).
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&date=gte.${today}&synced_at=lt.${before}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(today, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[carrefour-stores] OK');
}

main().catch((error) => {
  console.error('[carrefour-stores] ERROR', error);
  process.exit(1);
});
