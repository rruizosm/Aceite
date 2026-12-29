#!/usr/bin/env node
// Sincroniza el catálogo de Mercadona → Supabase (catálogo + búsqueda).
//
// MULTI-ALMACÉN: la API de Mercadona es POR ALMACÉN (`wh`); cada almacén tiene su
// propio catálogo. Para obtener TODOS los productos (incluidos los regionales, p.ej.
// aguas locales como "Font Agudes" que solo existen en Catalunya) este sync barre
// VARIOS almacenes —uno por provincia, resueltos dinámicamente por código postal—
// y une los productos por id (los ids son GLOBALES: un id = el mismo producto en
// toda España, o ausente). Guarda en `source_wh` un almacén que SÍ tiene cada
// producto para que el cliente pida su detalle sin 404.
//
// Pensado para correr 1×/semana (lunes, GitHub Action). Sin dependencias: fetch de Node 18+.
//
// Variables de entorno:
//   SUPABASE_URL            p.ej. https://xxxx.supabase.co            (obligatoria)
//   SUPABASE_SERVICE_ROLE   service_role key (¡secreta!)             (obligatoria)
//   MERCADONA_WHS           opcional, lista CSV de almacenes a barrer. Si se omite,
//                           se resuelven dinámicamente (1 CP por provincia).
//   MERCADONA_MAX_WHS       opcional, recorta la lista de almacenes (debug).
//   CONCURRENCY             opcional, subcategorías en paralelo por almacén (def 2).
//   CATEGORY_REQUEST_DELAY_MS separación base entre subcategorías por worker (def 250 ms).
//   MERCADONA_BLOCK_COOLDOWN_MS pausa global mínima ante 403/429 (def 30 s).
//   CATEGORY_RETRY_PASSES   pasadas finales para recuperar categorías fallidas (def 2).
//   CATEGORY_RETRY_COOLDOWN_MS pausa antes de cada pasada final (def 60 s).
//   MAX_CATEGORY_FAILURE_RATE opcional, máximo porcentaje de N2 fallidas antes de
//                           abortar sin escribir ni despublicar (def 3%).
//   DRY_RUN=1               no escribe en Supabase (solo cuenta e informa).
//
// Probar en local:  SUPABASE_URL=... SUPABASE_SERVICE_ROLE=... DRY_RUN=1 MERCADONA_MAX_WHS=3 node scripts/sync-catalog.mjs

import { canonicalPricePerUnit } from './lib/price.mjs';
import { markStale as markStaleBatched } from './lib/stale.mjs';
import { PROVINCE_COMMUNITY } from './lib/province-community.mjs';
import { recordCatalogSync } from './lib/sync-status.mjs';
import { hasGlutenFreeName } from './lib/gluten-free-names.mjs';
import { createSharedCooldown } from './lib/mercadona-rate-limit.mjs';
import { priceSnapshot, provinceWarehouses, regionalPrices } from './lib/mercadona-regional-prices.mjs';
import {
  OFF_HEADERS, offUrl, parseMercadonaDetail, parseOffProduct, pickDetailPending, pickOffPending,
  withLabelOrigin,
} from './lib/mercadona-details.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE;
const WHS_ENV = process.env.MERCADONA_WHS;
const MAX_WHS = process.env.MERCADONA_MAX_WHS ? Number(process.env.MERCADONA_MAX_WHS) : Infinity;
const CONCURRENCY = Number(process.env.CONCURRENCY || 2);
const CATEGORY_REQUEST_DELAY_MS = Number(process.env.CATEGORY_REQUEST_DELAY_MS || 250);
const MERCADONA_BLOCK_COOLDOWN_MS = Number(process.env.MERCADONA_BLOCK_COOLDOWN_MS || 30_000);
const CATEGORY_RETRY_PASSES = Number(process.env.CATEGORY_RETRY_PASSES || 2);
const CATEGORY_RETRY_CONCURRENCY = Number(process.env.CATEGORY_RETRY_CONCURRENCY || 1);
const CATEGORY_RETRY_COOLDOWN_MS = Number(process.env.CATEGORY_RETRY_COOLDOWN_MS || 60_000);
const MAX_CATEGORY_FAILURE_RATE = Number(process.env.MAX_CATEGORY_FAILURE_RATE || 0.03);
const DRY = process.env.DRY_RUN === '1';
// Pasada de FICHA: el EAN, los ingredientes, alérgenos, origen, proveedor,
// denominación, conservación y modo de empleo solo están en el DETALLE por
// producto (/products/{id}/), no en los listados → pasada aparte, INCREMENTAL:
// primero los que no tienen EAN, luego los que nunca se leyeron y por último los
// más antiguos que DETAILS_MAX_AGE_DAYS. Tope por run: DETAILS_MAX (antes EAN_MAX).
// El relleno inicial de las ~6.400 fichas va con scripts/backfill-mercadona-details.mjs.
const SKIP_DETAILS = process.env.SKIP_DETAILS === '1' || process.env.SKIP_EAN === '1';
const DETAILS_MAX_ENV = process.env.DETAILS_MAX ?? process.env.EAN_MAX;
const DETAILS_MAX = DETAILS_MAX_ENV ? Number(DETAILS_MAX_ENV) : Infinity;
const DETAILS_CONCURRENCY = Number(process.env.DETAILS_CONCURRENCY || process.env.EAN_CONCURRENCY || 6);
const DETAILS_MAX_AGE_DAYS = Number(process.env.DETAILS_MAX_AGE_DAYS || 180);
// Pasada de Open Food Facts por EAN (Nutri-Score, NOVA, aditivos, tabla por 100 g).
// No toca la API de Mercadona. OFF pide ≤100 lecturas de producto por minuto.
const SKIP_OFF = process.env.SKIP_OFF === '1';
const OFF_MAX = Number(process.env.OFF_MAX || 500);
const OFF_CONCURRENCY = Number(process.env.OFF_CONCURRENCY || 2);
const OFF_DELAY_MS = Number(process.env.OFF_DELAY_MS || 1500);
const OFF_MAX_AGE_DAYS = Number(process.env.OFF_MAX_AGE_DAYS || 30);

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE');
  process.exit(1);
}

const MERCA = 'https://tienda.mercadona.es/api';
// mad1 PRIMERO: es el almacén por defecto del cliente, así los productos nacionales
// quedan con source_wh=mad1 y sus datos (precio) son los de Madrid. bcn1 para el
// catalán regional (ver pasada `ca`). El resto se resuelve por código postal.
const FORCED_WHS = ['mad1', 'bcn1'];
// Almacenes donde merece la pena la 2ª pasada en català (idioma regional).
const CA_WHS = ['mad1', 'bcn1'];
// Almacén de REFERENCIA: si un producto aparece aquí, se considera NACIONAL (está
// en el catálogo por defecto del cliente). Lo que NO está aquí es regional → se
// marca con la(s) CCAA donde sí aparece (ver computeRegions).
const REFERENCE_WH = 'mad1';
// Provincias forzadas de los almacenes de FORCED_WHS (no se resuelven por CP):
// mad1 sirve Madrid (28), bcn1 Barcelona (08). Las demás salen de resolvePostalCode.
const FORCED_WH_PROVINCES = { mad1: '28', bcn1: '08' };

const runStart = new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mercaCooldown = createSharedCooldown({
  baseCooldownMs: MERCADONA_BLOCK_COOLDOWN_MS,
  sleep,
});

const compactDiagnostic = (value, maxLength = 180) => String(value ?? '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, maxLength);

const mercaHeaders = (lang) => ({
  Accept: 'application/json',
  'Accept-Language': lang === 'ca' ? 'ca-ES,ca;q=0.9,es;q=0.8' : 'es-ES,es;q=0.9',
  'User-Agent': 'Mozilla/5.0 (compatible; QueFaltaSync/1.0; +https://quefalta.es)',
  'x-version': 'v9317',
});

async function merca(path, lang = 'es', wh = 'mad1') {
  const url = `${MERCA}${path}${path.includes('?') ? '&' : '?'}lang=${lang}&wh=${wh}`;
  // Reintentos con backoff + cooldown COMPARTIDO: cuando el WAF limita la IP del
  // runner, todos los workers paran. Sin esta coordinación cada worker agotaba sus
  // cuatro intentos durante la misma ventana de 403 y dejaba categorías al azar.
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(500 * 2 ** attempt + Math.random() * 300);
    await mercaCooldown.wait();
    const res = await fetch(url, { headers: mercaHeaders(lang) });
    if (res.ok) return res.json();
    last = res.status;
    if (res.status === 403 || res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      const cooldown = mercaCooldown.block(retryAfter);
      if (cooldown.started) {
        const headerSummary = [
          ['retry-after', retryAfter],
          ['server', res.headers.get('server')],
          ['x-cache', res.headers.get('x-cache')],
          ['cf-ray', res.headers.get('cf-ray')],
          ['x-amz-cf-id', res.headers.get('x-amz-cf-id')],
        ].filter(([, value]) => value).map(([key, value]) => `${key}=${compactDiagnostic(value, 80)}`).join(' ');
        let body = '';
        try { body = compactDiagnostic(await res.text()); } catch { /* diagnóstico opcional */ }
        console.warn(
          `[sync] Mercadona ${res.status}: pausa global ${Math.ceil(cooldown.cooldownMs / 1000)}s`
          + ` (${path}, wh=${wh}, intento=${attempt + 1})`
          + `${headerSummary ? ` · ${headerSummary}` : ''}${body ? ` · body=${body}` : ''}`,
        );
      }
      continue;
    }
    if (res.status < 500) break; // 404 etc.: no reintentar
  }
  throw new Error(`Mercadona ${last} en ${path} (wh=${wh})`);
}

// Pool sencillo: ejecuta `fn` sobre `items` con como mucho `n` en vuelo a la vez.
async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

// Resuelve el almacén (`wh`) de un código postal vía el endpoint de la web.
// El almacén viene en la cabecera de respuesta `x-customer-wh`.
async function resolvePostalCode(cp) {
  try {
    const res = await fetch(`${MERCA}/postal-codes/actions/change-pc/`, {
      method: 'POST',
      headers: { ...mercaHeaders('es'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_postal_code: cp }),
    });
    if (!res.ok) return null;
    return res.headers.get('x-customer-wh') || null;
  } catch {
    return null;
  }
}

// Lista de almacenes a barrer + el mapa almacén→provincias que sirve (para deducir
// las CCAA de los productos regionales). Por defecto: mad1 + bcn1 (forzados, con
// provincia conocida) + uno por provincia (01..52), resuelto probando varios CP
// hasta que uno conteste. Varias provincias pueden compartir almacén (un almacén
// sirve una zona), así que `whProvinces` es almacén → Set de provincias.
async function resolveWarehouses() {
  const whProvinces = new Map(); // wh -> Set(provincia '01'..'52')
  const note = (wh, prov) => {
    if (!wh) return;
    if (!whProvinces.has(wh)) whProvinces.set(wh, new Set());
    if (prov) whProvinces.get(wh).add(prov);
  };
  for (const [wh, prov] of Object.entries(FORCED_WH_PROVINCES)) note(wh, prov);

  if (WHS_ENV) {
    const list = WHS_ENV.split(',').map((s) => s.trim()).filter(Boolean);
    for (const wh of list) note(wh, null);
    const whs = [...new Set([...FORCED_WHS, ...list])].slice(0, MAX_WHS);
    return { whs, whProvinces };
  }

  const suffixes = ['001', '002', '004', '080', '200', '500', '700'];
  for (let pp = 1; pp <= 52; pp++) {
    const prov = String(pp).padStart(2, '0');
    for (const suf of suffixes) {
      const wh = await resolvePostalCode(prov + suf);
      if (wh) { note(wh, prov); break; }
      await sleep(40);
    }
  }
  const whs = [...new Set([...FORCED_WHS, ...whProvinces.keys()])].slice(0, MAX_WHS);
  return { whs, whProvinces };
}

// Almacén → comunidades que cubre (unión de las CCAA de sus provincias).
function buildWhCommunities(whProvinces) {
  const whCommunities = new Map(); // wh -> Set(CCAA)
  for (const [wh, provs] of whProvinces) {
    const set = new Set();
    for (const prov of provs) {
      const c = PROVINCE_COMMUNITY[prov];
      if (c) set.add(c);
    }
    whCommunities.set(wh, set);
  }
  return whCommunities;
}

// Dado el conjunto de almacenes donde aparece un producto, devuelve la lista de
// CCAA si es REGIONAL (no está en el almacén de referencia), o null si es nacional
// (está en mad1) o no se pudo atribuir a ninguna comunidad (fallback seguro: sin
// insignia ante la duda).
function computeRegions(whSet, whCommunities) {
  if (whSet.has(REFERENCE_WH)) return null; // nacional
  const communities = new Set();
  for (const wh of whSet) for (const c of whCommunities.get(wh) ?? []) communities.add(c);
  return communities.size ? [...communities].sort((a, b) => a.localeCompare(b, 'es')) : null;
}

// upsert vía REST de Supabase (merge-duplicates = ON CONFLICT DO UPDATE por PK).
async function upsert(table, rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_ROLE,
        Authorization: `Bearer ${SERVICE_ROLE}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new Error(`upsert ${table} ${res.status}: ${await res.text()}`);
  }
}

// Lo que no apareció en esta pasada se marca como no publicado (soft-delete).
// Por lotes con reintentos (lib/stale.mjs): el UPDATE único de toda la tabla
// moría por statement_timeout (57014) cuando la BD iba cargada.
const markStale = (table) => markStaleBatched({ url: SUPABASE_URL, key: SERVICE_ROLE, table, runStart });

// La columna llega con su migración: sin ella, el sync sigue sin precios por zona.
async function hasRegionalPricesColumn() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/mercadona_products?select=regional_prices&limit=1`, {
    headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}` },
  });
  if (res.ok) return true;
  const body = await res.text();
  if (res.status === 400 && body.includes('regional_prices')) return false;
  throw new Error(`read regional_prices ${res.status}: ${body}`);
}

/** id → { ean, details_synced_at, off_synced_at, origin_label } de todo el catálogo guardado.
 *  origin_label (origen leído de la etiqueta) es opcional: sin su migración se lee sin él. */
async function fetchDetailState() {
  const state = new Map();
  const PAGE = 1000;
  let cols = 'id,ean,details_synced_at,off_synced_at,origin_label';
  for (let from = 0; ; from += PAGE) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/mercadona_products?select=${cols}&order=id.asc`, {
      headers: {
        apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`,
        Range: `${from}-${from + PAGE - 1}`, 'Range-Unit': 'items',
      },
    });
    if (res.status === 400 && cols.includes('origin_label') && (await res.clone().text()).includes('origin_label')) {
      cols = 'id,ean,details_synced_at,off_synced_at';
      from -= PAGE;
      continue;
    }
    if (!res.ok) throw new Error(`read detail state ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    for (const r of batch) state.set(String(r.id), r);
    if (batch.length < PAGE) break;
  }
  return state;
}

async function main() {
  console.log(`[sync] inicio ${runStart}${DRY ? ' (DRY_RUN)' : ''}`);

  // 0) Almacenes a barrer (+ qué provincias sirve cada uno, para deducir las CCAA).
  const { whs, whProvinces } = await resolveWarehouses();
  console.log(`[sync] ${whs.length} almacenes: ${whs.join(', ')}`);

  // 1) Categorías (árbol GLOBAL, igual en todos los almacenes) → tabla de
  //    categorías + lista de N2 que hay que recorrer en cada almacén.
  const cats = (await merca('/categories/', 'es', whs[0])).results;
  const catRows = [];
  const n2 = [];
  for (const n1 of cats) {
    catRows.push({ id: n1.id, name: n1.name, parent_id: null, sort_order: n1.order, published: true, synced_at: runStart });
    for (const sub of n1.categories ?? []) {
      catRows.push({ id: sub.id, name: sub.name, parent_id: n1.id, sort_order: sub.order, published: sub.published ?? true, synced_at: runStart });
      n2.push({ id: sub.id, name: sub.name });
    }
  }
  console.log(`[sync] ${cats.length} categorías N1, ${n2.length} subcategorías N2`);

  // 2) Recorrer cada almacén × cada N2 y UNIR productos por id. El primer almacén
  //    que aporta un producto fija su `source_wh` (mad1 va primero → los nacionales
  //    quedan con datos de Madrid; los regionales con su almacén de zona).
  const products = new Map();
  let categoryRequests = 0;
  const failedCategories = [];
  // id → Set de almacenes donde aparece (para la exclusividad regional). Se acumula
  // aunque los DATOS del producto ya los aportara un almacén anterior.
  const whsOfProduct = new Map();
  const whPriority = new Map(whs.map((wh, index) => [wh, index]));
  // id → almacén → precio en ese almacén (para el precio por provincia).
  const pricesOfProduct = new Map();

  const collectCategory = async (wh, sub) => {
    const detail = await merca(`/categories/${sub.id}/`, 'es', wh);
    for (const group of detail.categories ?? []) {
      for (const p of group.products ?? []) {
        if (!p.published) continue;
        const id = String(p.id);
        let whSet = whsOfProduct.get(id);
        if (!whSet) { whSet = new Set(); whsOfProduct.set(id, whSet); }
        whSet.add(wh);
        let snapshots = pricesOfProduct.get(id);
        if (!snapshots) { snapshots = new Map(); pricesOfProduct.set(id, snapshots); }
        snapshots.set(wh, priceSnapshot(p.price_instructions ?? {}));
        const existing = products.get(id);
        // En la pasada de recuperación puede llegar tarde una categoría de un
        // almacén anterior. Debe recuperar también su prioridad como source_wh.
        if (existing && whPriority.get(existing.source_wh) <= whPriority.get(wh)) continue;
        const pi = p.price_instructions ?? {};
        const ppu = canonicalPricePerUnit(pi.reference_price, pi.reference_format);
        products.set(id, {
          id,
          display_name: p.display_name,
          slug: p.slug ?? null,
          packaging: p.packaging ?? null,
          thumbnail: p.thumbnail ?? null,
          category_id: sub.id,
          category_name: sub.name,
          unit_price: pi.unit_price != null ? Number(pi.unit_price) : null,
          price_per_unit: ppu?.value ?? null,
          price_per_unit_unit: ppu?.unit ?? null,
          published: true,
          source_wh: wh,
          raw: p,
          synced_at: runStart,
        });
      }
    }
  };

  const waitForCategorySlot = () => sleep(CATEGORY_REQUEST_DELAY_MS + Math.random() * 100);

  for (const wh of whs) {
    const before = products.size;
    await pool(n2, CONCURRENCY, async (sub) => {
      await waitForCategorySlot();
      try {
        categoryRequests++;
        await collectCategory(wh, sub);
      } catch (e) {
        failedCategories.push({ wh, sub });
        console.warn(`[sync] ${wh} subcategoría ${sub.id} falló: ${e.message}`);
      }
    });
    console.log(`[sync] almacén ${wh}: +${products.size - before} nuevos (total ${products.size})`);
  }

  // Segunda oportunidad fuera de la ráfaga original. Se reintentan solo las parejas
  // almacén/categoría pendientes, primero tras una pausa larga y luego en serie para
  // no volver a activar el límite de la IP del runner.
  let pendingCategories = failedCategories;
  for (let pass = 1; pass <= CATEGORY_RETRY_PASSES && pendingCategories.length; pass++) {
    const pauseMs = Math.max(CATEGORY_RETRY_COOLDOWN_MS, mercaCooldown.remainingMs());
    console.log(
      `[sync] recuperación ${pass}/${CATEGORY_RETRY_PASSES}: ${pendingCategories.length} categorías pendientes`
      + ` · pausa ${Math.ceil(pauseMs / 1000)}s`,
    );
    await sleep(pauseMs);

    const nextPending = [];
    await pool(pendingCategories, CATEGORY_RETRY_CONCURRENCY, async ({ wh, sub }) => {
      await waitForCategorySlot();
      try {
        await collectCategory(wh, sub);
      } catch (e) {
        nextPending.push({ wh, sub });
        console.warn(`[sync] ${wh} subcategoría ${sub.id} reintento ${pass} falló: ${e.message}`);
      }
    });
    console.log(
      `[sync] recuperación ${pass}: ${pendingCategories.length - nextPending.length} recuperadas`
      + ` · ${nextPending.length} pendientes`,
    );
    pendingCategories = nextPending;
  }

  const categoryFailures = pendingCategories.length;
  const categoryFailureRate = categoryRequests ? categoryFailures / categoryRequests : 1;
  console.log(`[sync] categorías: ${categoryRequests - categoryFailures}/${categoryRequests} correctas (${categoryFailures} fallidas)`);
  if (categoryFailureRate > MAX_CATEGORY_FAILURE_RATE) {
    throw new Error(`Demasiadas subcategorías fallidas (${categoryFailures}/${categoryRequests}, ${(categoryFailureRate * 100).toFixed(1)}%); se aborta antes de escribir o despublicar`);
  }

  // 2b) Segunda pasada en CATALÁN (bilingüe): solo en los almacenes de CA_WHS
  //     (idioma regional). Mismos ids/precios, solo cambia el texto → columna
  //     display_name_ca. Si un producto no aparece aquí, cae al castellano.
  const caNames = new Map();
  for (const wh of CA_WHS.filter((w) => whs.includes(w))) {
    await pool(n2, CONCURRENCY, async (sub) => {
      await waitForCategorySlot();
      try {
        const detail = await merca(`/categories/${sub.id}/`, 'ca', wh);
        for (const group of detail.categories ?? []) {
          for (const p of group.products ?? []) {
            if (p.display_name && !caNames.has(String(p.id))) caNames.set(String(p.id), p.display_name);
          }
        }
      } catch (e) {
        console.warn(`[sync] ${wh} subcategoría ${sub.id} (ca) falló: ${e.message}`);
      }
    });
  }
  console.log(`[sync] ${caNames.size} nombres en català`);
  for (const row of products.values()) {
    row.display_name_ca = caNames.get(row.id) ?? null;
    row.gluten_free_label = hasGlutenFreeName(row.display_name, row.display_name_ca);
  }

  // 2c) Exclusividad regional: de los almacenes donde aparece cada producto. Si no
  //     está en el almacén de referencia (mad1) es regional → CCAA donde sí está.
  const whCommunities = buildWhCommunities(whProvinces);
  let regionalCount = 0;
  for (const row of products.values()) {
    row.regions = computeRegions(whsOfProduct.get(row.id) ?? new Set([row.source_wh]), whCommunities);
    if (row.regions) regionalCount++;
  }
  console.log(`[sync] ${regionalCount} productos exclusivos de alguna CCAA`);

  const rows = [...products.values()];
  console.log(`[sync] ${rows.length} productos únicos`);

  // 2d) Precio por provincia donde difiere del base. Solo con el barrido completo:
  //     con MERCADONA_WHS/MAX_WHS no se toca la columna (se borrarían zonas).
  const fullSweep = !WHS_ENV && MAX_WHS === Infinity;
  if (fullSweep && (DRY || await hasRegionalPricesColumn())) {
    const byProvince = provinceWarehouses(whProvinces, REFERENCE_WH);
    for (const row of rows) {
      row.regional_prices = regionalPrices(pricesOfProduct.get(row.id), row.source_wh, byProvince);
    }
    const priced = rows.filter((r) => r.regional_prices);
    const perProvince = {};
    for (const r of priced) {
      for (const prov of Object.keys(r.regional_prices)) perProvince[prov] = (perProvince[prov] ?? 0) + 1;
    }
    console.log(`[sync] ${priced.length} productos con precio distinto en alguna provincia (${byProvince.size} provincias)`);
    console.log(`[sync] diferencias por provincia: ${Object.entries(perProvince).sort(([a], [b]) => a.localeCompare(b)).map(([p, n]) => `${p}=${n}`).join(' ')}`);
  } else {
    console.warn(`[sync] precios por provincia omitidos (${fullSweep ? 'falta la migración regional_prices' : 'barrido parcial'})`);
  }

  if (rows.length === 0) throw new Error('0 productos: la API no devolvió nada (¿IP bloqueada / wh inválido?)');

  if (DRY) {
    const regional = rows.filter((r) => r.regions?.length);
    console.log(`[sync] DRY_RUN — no se escribe. ${regional.length} productos regionales. Muestra:`);
    for (const r of regional.slice(0, 12)) {
      console.log(`         ${r.id}  ${r.display_name}  → ${r.regions.join(', ')} (source_wh=${r.source_wh})`);
    }
    return;
  }

  // 3) Volcar a Supabase y marcar lo que ya no existe.
  await upsert('mercadona_categories', catRows);
  await upsert('mercadona_products', rows);
  await markStale('mercadona_products');
  await markStale('mercadona_categories');

  // 4) FICHA por producto (/products/{id}/, con el source_wh del producto: los
  //    regionales dan 404 en mad1): EAN + ingredientes, alérgenos, origen,
  //    proveedor, denominación, conservación y modo de empleo. INCREMENTAL y acotado
  //    (DETAILS_MAX). La nutrición de Mercadona se extrae en su workflow específico
  //    desde la foto de etiqueta: NO usar su ausencia para reencolar miles de fichas.
  //    Va DESPUÉS del upsert de catálogo para que un fallo/timeout aquí no tire
  //    precios; su upsert reenvía display_name+raw (NOT NULL sin default) y NO
  //    unit_price (no disparar el trigger de precios). Un EAN que la ficha ya no
  //    trae no borra el guardado. SKIP_DETAILS=1 (o SKIP_EAN=1) la salta.
  let detailState = null;
  if (!SKIP_DETAILS || !SKIP_OFF) {
    try { detailState = await fetchDetailState(); } catch (e) { console.warn(`[sync] ficha/OFF: estado no leído (${e.message.split('\n')[0]})`); }
  }
  if (!SKIP_DETAILS && detailState) {
    try {
      const pending = pickDetailPending(rows, detailState, { maxAgeDays: DETAILS_MAX_AGE_DAYS });
      const batch = pending.slice(0, DETAILS_MAX);
      console.log(`[sync] ficha: ${pending.length} pendientes · ${batch.length} a pedir`);
      const detailRows = [];
      let done = 0, failed = 0, newEan = 0, written = 0;
      await pool(batch, DETAILS_CONCURRENCY, async (r) => {
        await sleep(30 + Math.random() * 50); // educado con la API
        try {
          const d = await merca(`/products/${r.id}/`, 'es', r.source_wh);
          const prev = detailState.get(r.id) ?? {};
          const parsed = withLabelOrigin(parseMercadonaDetail(d), prev.origin_label);
          const ean = parsed.ean ?? prev.ean ?? null;
          if (ean && !prev.ean) newEan++;
          detailRows.push({ id: r.id, display_name: r.display_name, raw: r.raw, ...parsed, ean, details_synced_at: runStart });
          detailState.set(r.id, { ...prev, ean, details_synced_at: runStart });
        } catch { failed++; } /* 404 puntual (producto retirado entre pasadas): se reintenta otro run */
        if (++done % 500 === 0) console.log(`[sync] ficha ${done}/${batch.length} · ${written + detailRows.length} leídas`);
        // Escritura por lotes: un corte a mitad no pierde lo ya leído.
        if (detailRows.length >= 500) { const b = detailRows.splice(0); written += b.length; await upsert('mercadona_products', b); }
      });
      if (detailRows.length) { written += detailRows.length; await upsert('mercadona_products', detailRows); }
      console.log(`[sync] ficha: ${written} escritas (${newEan} EAN nuevos, ${failed} fallidas, ${pending.length - batch.length} quedan para el próximo run)`);
    } catch (e) { console.warn(`[sync] ficha: pasada omitida (${e.message.split('\n')[0]})`); }
  }

  // 5) Open Food Facts por EAN: Nutri-Score, NOVA, aditivos y tabla por 100 g/ml
  //    (ODbL, la web cita la fuente). Nunca consultados primero, luego los más
  //    antiguos que OFF_MAX_AGE_DAYS. «not_found» también se guarda para no
  //    repetir cada semana. Acotado por OFF_MAX; SKIP_OFF=1 la salta.
  if (!SKIP_OFF && detailState) {
    try {
      const pending = pickOffPending(rows, detailState, { maxAgeDays: OFF_MAX_AGE_DAYS });
      const batch = pending.slice(0, OFF_MAX);
      console.log(`[sync] OFF: ${pending.length} pendientes · ${batch.length} a pedir`);
      const offRows = [];
      let done = 0, failed = 0, found = 0, written = 0;
      await pool(batch, OFF_CONCURRENCY, async (r) => {
        await sleep(OFF_DELAY_MS);
        try {
          let res;
          // OFF limita por minuto: ante 429/503, espera y reintenta (hasta 4 veces).
          for (let attempt = 0; ; attempt++) {
            res = await fetch(offUrl(detailState.get(r.id).ean), { headers: OFF_HEADERS });
            if ((res.status !== 429 && res.status !== 503) || attempt >= 3) break;
            await sleep(30_000 * (attempt + 1));
          }
          if (!res.ok && res.status !== 404) throw new Error(`OFF ${res.status}`);
          const off = parseOffProduct(res.ok ? await res.json() : null);
          if (off.off_status === 'found') found++;
          offRows.push({ id: r.id, display_name: r.display_name, raw: r.raw, ...off, off_synced_at: runStart });
        } catch { failed++; }
        if (++done % 100 === 0) console.log(`[sync] OFF ${done}/${batch.length} · ${found} encontrados`);
        if (offRows.length >= 500) { const b = offRows.splice(0); written += b.length; await upsert('mercadona_products', b); }
      });
      if (offRows.length) { written += offRows.length; await upsert('mercadona_products', offRows); }
      console.log(`[sync] OFF: ${written} escritos (${found} encontrados, ${failed} fallidos, ${pending.length - batch.length} quedan para el próximo run)`);
    } catch (e) { console.warn(`[sync] OFF: pasada omitida (${e.message.split('\n')[0]})`); }
  }

  await recordCatalogSync({ url: SUPABASE_URL, key: SERVICE_ROLE, store: 'mercadona' });
  console.log('[sync] OK');
}

main().catch((e) => {
  console.error('[sync] ERROR', e);
  process.exit(1);
});
