#!/usr/bin/env node
// Relleno inicial (reanudable) de la ficha completa de Mercadona y de Open Food
// Facts en mercadona_products, SIN re-barrer los ~48 almacenes del catálogo.
// El sync semanal (sync-catalog.mjs) hace lo mismo pero acotado (DETAILS_MAX /
// OFF_MAX por run); esto sirve para poblar de golpe las ~6.400 fichas.
//
//   PASS=details   ficha de /api/products/{id}/ (EAN, ingredientes, alérgenos,
//                  origen, proveedor, denominación, conservación, modo de empleo)
//   PASS=off       Open Food Facts por EAN (Nutri-Score, NOVA, aditivos, tabla)
//   PASS=all       las dos, en ese orden (por defecto)
//
// RESUMABLE: cada pasada elige solo lo pendiente (nunca leído o caducado) y
// escribe por lotes de 200, así que relanzarlo continúa donde iba (Mercadona
// suelta 403/429 bajo carga). Upsert parcial con display_name+raw (NOT NULL sin
// default) y SIN unit_price (no dispara el trigger de precios). Un EAN que la
// ficha ya no trae no borra el guardado.
//
// Env: SUPABASE_URL / SUPABASE_SERVICE_ROLE (o se leen de ../.env.local).
//      IDS=29006,18383   solo esos productos (prueba)
//      LIMIT=N           tope por pasada
//      CONCURRENCY=4     fichas de Mercadona en paralelo
//      OFF_CONCURRENCY=2 y OFF_DELAY_MS=1500 (OFF: ≤100 lecturas/min)
//      DETAILS_MAX_AGE_DAYS=180 · OFF_MAX_AGE_DAYS=30
//      DRY_RUN=1         no escribe; imprime lo que guardaría
import { readFileSync } from 'node:fs';
import {
  OFF_HEADERS, offUrl, parseMercadonaDetail, parseOffProduct, pickDetailPending, pickOffPending,
  withLabelOrigin,
} from './lib/mercadona-details.mjs';

function loadEnvLocal() {
  try {
    const out = {};
    for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/)) {
      const t = line.trim(); if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('='); if (i < 1) continue;
      out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
    }
    return out;
  } catch { return {}; }
}
const env = loadEnvLocal();
const SUPABASE_URL = (process.env.SUPABASE_URL || env.SUPABASE_URL || env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
const SERVICE_ROLE = (process.env.SUPABASE_SERVICE_ROLE || env.SUPABASE_SERVICE_ROLE || '').trim();
const PASS = (process.env.PASS || 'all').toLowerCase();
const IDS = process.env.IDS ? new Set(process.env.IDS.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const LIMIT = process.env.LIMIT ? Number(process.env.LIMIT) : Infinity;
const CONCURRENCY = Number(process.env.CONCURRENCY || 4);
const OFF_CONCURRENCY = Number(process.env.OFF_CONCURRENCY || 2);
const OFF_DELAY_MS = Number(process.env.OFF_DELAY_MS || 1500);
const DETAILS_MAX_AGE_DAYS = Number(process.env.DETAILS_MAX_AGE_DAYS || 180);
const OFF_MAX_AGE_DAYS = Number(process.env.OFF_MAX_AGE_DAYS || 30);
const DRY = process.env.DRY_RUN === '1';
if (!SUPABASE_URL || !SERVICE_ROLE) { console.error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE'); process.exit(1); }
if (!['details', 'off', 'all'].includes(PASS)) { console.error('PASS debe ser details, off o all'); process.exit(1); }

const MERCA = 'https://tienda.mercadona.es/api';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mercaHeaders = { Accept: 'application/json', 'Accept-Language': 'es-ES,es;q=0.9', 'User-Agent': 'Mozilla/5.0 (compatible; QueFaltaSync/1.0; +https://quefalta.es)' };
const runStart = new Date().toISOString();

async function merca(path, wh) {
  const url = `${MERCA}${path}?lang=es&wh=${wh}`;
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(500 * 2 ** attempt + Math.random() * 300);
    const res = await fetch(url, { headers: mercaHeaders });
    if (res.ok) return res.json();
    last = res.status;
    if (res.status === 403 || res.status === 429) { await sleep(15_000 * attempt + 5_000); continue; }
    if (res.status < 500) break; // 404: no reintentar
  }
  throw new Error(`Mercadona ${last} en ${path} (wh=${wh})`);
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx]); }
  }));
}

const rest = (path, init = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...init,
  headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, ...init.headers },
});

async function fetchCatalog() {
  const rows = [];
  const PAGE = 1000;
  // origin_label (origen de la etiqueta) es opcional: sin su migración se lee sin él.
  let cols = 'id,display_name,raw,source_wh,ean,details_synced_at,off_synced_at,origin_label';
  for (let from = 0; ; from += PAGE) {
    const res = await rest(`mercadona_products?select=${cols}&published=eq.true&order=id.asc`, {
      headers: { Range: `${from}-${from + PAGE - 1}`, 'Range-Unit': 'items' },
    });
    if (res.status === 400 && cols.endsWith(',origin_label') && (await res.clone().text()).includes('origin_label')) {
      cols = cols.replace(',origin_label', '');
      from -= PAGE;
      continue;
    }
    if (!res.ok) throw new Error(`leer catálogo ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    rows.push(...batch.map((r) => ({ ...r, id: String(r.id) })));
    if (batch.length < PAGE) break;
  }
  return IDS ? rows.filter((r) => IDS.has(r.id)) : rows;
}

async function upsert(rows) {
  if (!rows.length) return;
  if (DRY) {
    for (const r of rows) { const { raw, ...rest } = r; console.log(JSON.stringify(rest)); }
    return;
  }
  const res = await rest('mercadona_products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`upsert ${res.status}: ${await res.text()}`);
}

/** Pool que escribe cada `every` filas: un corte a mitad no pierde lo ya leído. */
async function runPass(label, items, concurrency, work, every = 200) {
  const buffer = [];
  let done = 0, written = 0, failed = 0;
  const flush = async () => { const b = buffer.splice(0); written += b.length; await upsert(b); };
  await pool(items, concurrency, async (r) => {
    try {
      const row = await work(r);
      if (row) buffer.push(row);
    } catch (e) {
      failed++;
      if (failed <= 5) console.warn(`[${label}] ${r.id}: ${e.message}`);
    }
    if (++done % 250 === 0) console.log(`[${label}] ${done}/${items.length} · ${written + buffer.length} leídos · ${failed} fallidos`);
    if (buffer.length >= every) await flush();
  });
  await flush();
  console.log(`[${label}] FIN · ${items.length} pedidos · ${written} escritos · ${failed} fallidos (relanza para reintentarlos)`);
}

async function main() {
  console.log(`[details-backfill] inicio ${runStart} · PASS=${PASS}${DRY ? ' (DRY_RUN)' : ''}`);
  const catalog = await fetchCatalog();
  const state = new Map(catalog.map((r) => [r.id, r]));
  console.log(`[details-backfill] ${catalog.length} productos publicados${IDS ? ' (filtrados por IDS)' : ''}`);

  if (PASS === 'details' || PASS === 'all') {
    const todo = pickDetailPending(catalog.filter((r) => r.source_wh), state, { maxAgeDays: IDS ? 0 : DETAILS_MAX_AGE_DAYS }).slice(0, LIMIT);
    console.log(`[ficha] ${todo.length} a pedir`);
    await runPass('ficha', todo, CONCURRENCY, async (r) => {
      await sleep(40 + Math.random() * 60);
      const parsed = withLabelOrigin(parseMercadonaDetail(await merca(`/products/${r.id}/`, r.source_wh)), r.origin_label);
      const ean = parsed.ean ?? r.ean ?? null;
      state.set(r.id, { ...r, ean, details_synced_at: runStart });
      return { id: r.id, display_name: r.display_name, raw: r.raw, ...parsed, ean, details_synced_at: runStart };
    });
  }

  if (PASS === 'off' || PASS === 'all') {
    const todo = pickOffPending(catalog, state, { maxAgeDays: IDS ? 0 : OFF_MAX_AGE_DAYS }).slice(0, LIMIT);
    console.log(`[off] ${todo.length} a pedir`);
    await runPass('off', todo, OFF_CONCURRENCY, async (r) => {
      await sleep(OFF_DELAY_MS);
      let res;
      // OFF limita por minuto: ante 429/503, espera y reintenta (hasta 4 veces).
      for (let attempt = 0; ; attempt++) {
        res = await fetch(offUrl(state.get(r.id).ean), { headers: OFF_HEADERS });
        if ((res.status !== 429 && res.status !== 503) || attempt >= 3) break;
        await sleep(30_000 * (attempt + 1));
      }
      if (!res.ok && res.status !== 404) throw new Error(`OFF ${res.status}`);
      const off = parseOffProduct(res.ok ? await res.json() : null);
      return { id: r.id, display_name: r.display_name, raw: r.raw, ...off, off_synced_at: runStart };
    });
  }
}

main().catch((e) => { console.error('[details-backfill] ERROR', e); process.exit(1); });
