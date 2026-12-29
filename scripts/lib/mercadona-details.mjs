// Ficha completa de Mercadona (/api/products/{id}/) y datos de Open Food Facts
// por EAN → columnas de mercadona_products (migración 20261205172556).
//
// Funciones puras + selección de pendientes: las usan sync-catalog.mjs (pasada
// semanal, acotada) y backfill-mercadona-details.mjs (relleno inicial reanudable).
// La web las pinta en el HTML de la ficha al compilar (SEO/AEO): no se inventa
// nada, solo se guarda lo que publica cada fuente. Open Food Facts es ODbL.

import { validGlobalGtin } from './gtin.mjs';
import { originColumns } from './origin-normalizer.mjs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Texto plano desde el HTML de Mercadona («<p>Bicarbonato…» → «Bicarbonato…»). */
export function htmlText(value) {
  if (value == null) return null;
  const text = String(value)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|li|div)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

// Mercadona rellena a veces alérgenos con un código interno («x99.»): no es un dato.
const isJunk = (text) => !text || /^[x\-.\s]*\d*[.\s]*$/i.test(text) || !/\p{L}{3}/u.test(text);

const isUpper = (s) => s === s.toUpperCase() && s !== s.toLowerCase();

/** Proveedores sin duplicados de mayúsculas («JESÚS NAVARRO, S.A.» y «Jesús Navarro, S.A.» → uno). */
export function supplierNames(suppliers) {
  const byKey = new Map();
  for (const s of Array.isArray(suppliers) ? suppliers : []) {
    const name = htmlText(s?.name);
    if (!name) continue;
    const key = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const prev = byKey.get(key);
    // Mejor la versión en caja normal que la de TODO MAYÚSCULAS.
    if (!prev || (isUpper(prev) && !isUpper(name))) byKey.set(key, name);
  }
  return byKey.size ? [...byKey.values()].join(', ') : null;
}

/**
 * Columnas de la ficha de Mercadona. `ean` solo si es un GTIN global válido
 * (null si no: el que llame decide si conserva el que ya había).
 */
/**
 * Si la ficha no trae origen, conserva el país y la región leídos de la etiqueta
 * (origin_label, scripts/sync-label-origin.mjs) en vez de dejarlos vacíos al releer la ficha.
 */
export function withLabelOrigin(parsed, originLabel) {
  if (parsed.origin || !originLabel) return parsed;
  return { ...parsed, ...originColumns(originLabel) };
}

export function parseMercadonaDetail(d) {
  const details = d?.details ?? {};
  const ni = d?.nutrition_information ?? {};
  const allergens = htmlText(ni.allergens);
  const origin = htmlText(details.origin ?? d?.origin);
  return {
    ean: validGlobalGtin(d?.ean),
    ingredients: htmlText(ni.ingredients),
    allergens: isJunk(allergens) ? null : allergens,
    origin,
    // País(es) y región normalizados desde el texto; el texto original se conserva.
    // Requiere la migración 20261220120000_mercadona_origin_filter.sql.
    ...originColumns(origin),
    manufacturer: supplierNames(details.suppliers),
    legal_name: htmlText(details.legal_name ?? d?.legal_name),
    storage_instructions: htmlText(details.storage_instructions),
    usage_instructions: htmlText(details.usage_instructions),
  };
}

/* ───────────────────────── Open Food Facts ───────────────────────── */

export const OFF_FIELDS = ['nutriscore_grade', 'nova_group', 'additives_tags', 'nutriments'];
export const offUrl = (ean) => `https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=${OFF_FIELDS.join(',')}`;
// Identificación genérica del cliente, como pide OFF a los clientes automáticos.
export const OFF_HEADERS = { Accept: 'application/json', 'User-Agent': 'QueFaltaSync/1.0 (+https://quefalta.es)' };

const NUTRIMENTS = [
  ['energy_kj', 'energy-kj_100g'],
  ['energy_kcal', 'energy-kcal_100g'],
  ['fat', 'fat_100g'],
  ['saturated_fat', 'saturated-fat_100g'],
  ['carbohydrates', 'carbohydrates_100g'],
  ['sugars', 'sugars_100g'],
  ['fiber', 'fiber_100g'],
  ['proteins', 'proteins_100g'],
  ['salt', 'salt_100g'],
];

const num = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null;
};

/** «en:e500ii» → «E500ii». Solo aditivos E-xxx. */
export function additiveCodes(tags) {
  if (!Array.isArray(tags)) return [];
  const out = new Set();
  for (const t of tags) {
    const m = /^(?:[a-z]{2}:)?e(\d{3,4})([a-z]*)$/i.exec(String(t ?? '').trim());
    if (m) out.add(`E${m[1]}${m[2].toLowerCase()}`);
  }
  return [...out];
}

/**
 * Columnas de Open Food Facts desde la respuesta de /api/v2/product/{ean}.json.
 * HTTP 404 o `status: 0` → not_found (se guarda para no repetir la consulta cada semana).
 */
export function parseOffProduct(json) {
  const p = json?.status === 1 ? json.product : null;
  if (!p) return { off_status: 'not_found', off_nutriscore: null, off_nova: null, off_additives: null, off_nutriments: null };
  const grade = typeof p.nutriscore_grade === 'string' ? p.nutriscore_grade.trim().toUpperCase() : '';
  const nova = Number(p.nova_group);
  const nutriments = {};
  for (const [key, src] of NUTRIMENTS) {
    const v = num(p.nutriments?.[src]);
    if (v != null) nutriments[key] = v;
  }
  const additives = additiveCodes(p.additives_tags);
  return {
    off_status: 'found',
    off_nutriscore: /^[A-E]$/.test(grade) ? grade : null,
    off_nova: Number.isInteger(nova) && nova >= 1 && nova <= 4 ? nova : null,
    off_additives: additives.length ? additives : null,
    off_nutriments: Object.keys(nutriments).length ? nutriments : null,
  };
}

/* ───────────────────────── Qué pedir en cada pasada ───────────────────────── */

const DAY = 86_400_000;
const age = (iso, now) => (iso ? now - Date.parse(iso) : Infinity);
// Más antiguo primero, sin NaN con dos «nunca» (Infinity − Infinity).
const olderFirst = (a, b) => (a === b ? 0 : a > b ? -1 : 1);

/**
 * Productos a los que pedir la ficha, por prioridad: sin EAN, sin ficha nunca
 * leída y, por último, fichas más antiguas que `maxAgeDays`.
 * `state`: Map(id → { ean, details_synced_at }).
 */
export function pickDetailPending(rows, state, { maxAgeDays = 180, now = Date.now() } = {}) {
  const rank = (r) => {
    const s = state.get(r.id) ?? {};
    if (!s.ean) return 0;
    if (!s.details_synced_at) return 1;
    return age(s.details_synced_at, now) > maxAgeDays * DAY ? 2 : null;
  };
  return rows
    .map((r) => ({ r, k: rank(r), a: age(state.get(r.id)?.details_synced_at, now) }))
    .filter((x) => x.k != null)
    .sort((x, y) => x.k - y.k || olderFirst(x.a, y.a))
    .map((x) => x.r);
}

/** Productos con EAN a consultar en OFF: nunca consultados primero, luego los más antiguos. */
export function pickOffPending(rows, state, { maxAgeDays = 30, now = Date.now() } = {}) {
  return rows
    .filter((r) => state.get(r.id)?.ean && age(state.get(r.id)?.off_synced_at, now) > maxAgeDays * DAY)
    .sort((x, y) => olderFirst(age(state.get(x.id)?.off_synced_at, now), age(state.get(y.id)?.off_synced_at, now)));
}
