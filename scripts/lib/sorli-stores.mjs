// Lectura del localizador oficial de sorli.com (API REST de WordPress). Funciones
// puras, sin red. Formato y reglas: scripts/README-sorli-stores-sync.md.
//
// Sorli solo publica un horario semanal en texto libre (catalán), sin calendario
// de festivos: las filas de `store_hours` se generan para unas semanas. Ante un
// texto que no se entiende, la tienda queda sin horario.
import { addDays } from './carrefour-stores.mjs';

export { addDays };

export const CHAIN = 'sorli';
export const SOURCE_URL = 'https://www.sorli.com/ca/';
export const STORES_URL = 'https://www.sorli.com/ca/wp-json/wp/v2/stores';
export const CITIES_URL = 'https://www.sorli.com/ca/wp-json/wp/v2/ciutat';

/** `storetype` de los supermercados; 5 es Sorlinyam y 6 las gasolineras Sorligo. */
const SUPERMARKET = 4;

const PROVINCES = { '08': 'BARCELONA', 17: 'GIRONA', 25: 'LLEIDA', 43: 'TARRAGONA' };

// Ubicaciones que la web no publica o publica mal, geolocalizadas por dirección
// en CartoCiudad (IGN) el 28-11-2026. `id_sorli` → [dirección, valor publicado
// sin espacios, latitud, longitud]. Solo se aplican mientras Sorli mantenga esa
// dirección y ese valor.
const LOCATION_FIXES = new Map([
  ['343', ['Avinguda Puig de Rimila, 14-20', '', 41.476942, 2.066338]],
  ['238', ['Carrer Floridablanca, 101', '', 41.543174, 2.4513]],
  ['181', ['Carrer de la Constitució, 115', '', 41.369219, 2.133674]],
  ['341', ['Carrer Avinguda Cerdanyola, 10', '', 41.47364, 2.088492]],
  ['342', ['Carrer Pere Calders, 3', '', 41.410242, 1.924112]],
  ['340', ['Carrer de Valldoreix, 44', '', 41.468806, 2.079985]],
  ['179', ["C/ d'Entença, 99", '', 41.380098, 2.149791]],
  ['337', ['Avinguda Montalnou, 52', '', 41.579182, 2.513656]],
  // La web la sitúa en Barcelona. El 107 no figura: se usa el número 103.
  ['173', ['Carrer Nàpols, 107', '41.394998,2.179732', 41.455521, 2.219085]],
]);

const SERVICES = {
  carn: 'carniceria',
  xarc: 'charcuteria',
  verd: 'fruta_y_verdura',
  peix: 'pescaderia',
  pa: 'panaderia',
  caf: 'cafeteria',
};

const ENTITIES = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>' };

export const decode = (value) => String(value ?? '')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&(amp|quot|apos|nbsp|lt|gt);/g, (_, name) => ENTITIES[name]);

const clean = (value) => decode(value).replace(/\s+/g, ' ').trim();
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

export function parsePhone(value) {
  const digits = clean(value).replace(/\D/g, '');
  return /^[6-9]\d{8}$/.test(digits) ? digits : null;
}

/** «41.522042, 2.371620» → { latitude, longitude }, solo dentro de Cataluña. */
export function parseCoordinates(value) {
  const match = /^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/.exec(clean(value));
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return latitude > 40.4 && latitude < 42.9 && longitude > 0.1 && longitude < 3.4 ? { latitude, longitude } : null;
}

// ── Horario semanal ──────────────────────────────────────────────────────────

const DAY_NUMBERS = {
  dilluns: 1, dimarts: 2, dimecres: 3, dijous: 4, divendres: 5, divendes: 5, dissabte: 6, diumenge: 7,
};
const DAY = Object.keys(DAY_NUMBERS).join('|');
const TIME = '(\\d{1,2})[:.]([0-5]\\d) ?h?';
// La «a» es opcional: una ficha escribe «17:00 21:00».
const RANGE = `${TIME} (?:a )?${TIME}`;
const LINE = new RegExp(`^(?:botig(?:a|ues): )?(?:de )?(${DAY})(?:(?: a |-| - )(${DAY}))?:? (?:de )?${RANGE}(?: i (?:de )?${RANGE})? ?\\.?$`);

export const hoursLines = (text) => String(text ?? '').split(/<br\s*\/?>|\r?\n/i)
  .map((line) => clean(line.replace(/<[^>]*>/g, ' '))).filter(Boolean);

function range(h1, m1, h2, m2) {
  if (Number(h1) > 23 || Number(h2) > 24) return null;
  const opens = `${h1.padStart(2, '0')}:${m1}`;
  const closes = `${h2.padStart(2, '0')}:${m2}`;
  return opens < closes ? { opens, closes } : null;
}

/**
 * Texto semanal → Map día (1 = lunes) → tramos. Las líneas de la panadería
 * («Fleca») se ignoran. Cualquier otra línea no reconocida invalida el texto.
 */
export function parseWeek(text) {
  const week = new Map();
  for (const line of hoursLines(text)) {
    const lower = line.toLocaleLowerCase('ca');
    if (lower.startsWith('fleca')) continue;
    const match = LINE.exec(lower);
    if (!match) return null;
    const [, from, to, ...times] = match;
    const first = range(...times.slice(0, 4));
    const second = times[4] ? range(...times.slice(4)) : null;
    if (!first || (times[4] && (!second || second.opens <= first.closes))) return null;
    const start = DAY_NUMBERS[from];
    const end = to ? DAY_NUMBERS[to] : start;
    if (end < start) return null;
    for (let day = start; day <= end; day++) {
      if (week.has(day)) return null;
      week.set(day, { ...first, opens_2: second?.opens ?? null, closes_2: second?.closes ?? null });
    }
  }
  return week.size ? week : null;
}

// ── Festivos ─────────────────────────────────────────────────────────────────

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
export function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const FIXED_HOLIDAYS = new Set([
  '01-01', '01-06', '05-01', '06-24', '08-15', '09-11', '10-12', '11-01', '12-06', '12-08', '12-25', '12-26',
]);

/** Festivo en toda Cataluña (los dos locales de cada municipio no se conocen). */
export function isHoliday(date) {
  if (FIXED_HOLIDAYS.has(date.slice(5))) return true;
  const sunday = easter(Number(date.slice(0, 4)));
  return date === addDays(sunday, -2) || date === addDays(sunday, 1);
}

/**
 * Filas de `store_hours` desde `today` durante `days` días. Sin fila: festivos,
 * laborables que el texto no cita y domingos de diciembre no citados (puede
 * haber aperturas autorizadas). El resto de domingos no citados figura cerrado.
 */
export function buildStoreHours({ externalId, week, today, days, syncedAt }) {
  const rows = [];
  const base = { chain: CHAIN, external_id: externalId, source_date: today, synced_at: syncedAt };
  const empty = { opens: null, closes: null, opens_2: null, closes_2: null };
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(today, offset);
    if (isHoliday(date)) continue;
    const day = weekday(date);
    const hours = week.get(day);
    if (hours) rows.push({ ...base, date, status: 'open', ...hours, special_code: null });
    else if (day === 7 && date.slice(5, 7) !== '12') rows.push({ ...base, date, status: 'closed', ...empty, special_code: null });
  }
  return rows;
}

// ── Directorio ───────────────────────────────────────────────────────────────

function services(acf) {
  const tags = (acf.serveis || []).map((code) => SERVICES[code]).filter(Boolean);
  const delivery = clean(acf.servei_domicili);
  if (delivery && delivery !== '-') tags.push('entrega_a_domicilio');
  return tags.length ? [...new Set(tags)].sort() : null;
}

/** Coordenadas de la ficha, salvo que haya una corrección vigente. */
export function locate(externalId, address, published) {
  const fix = LOCATION_FIXES.get(externalId);
  if (fix && fix[0] === address && fix[1] === clean(published).replace(/\s/g, '')) {
    return { latitude: fix[2], longitude: fix[3], fixed: true };
  }
  const location = parseCoordinates(published);
  return location && { ...location, fixed: false };
}

/** Ficha → { store, fixed } o { reason } cuando no se puede cargar. */
export function normalizeStore(item, cities, today, syncedAt) {
  const acf = item.acf ?? {};
  const name = clean(item.title?.rendered);
  const externalId = clean(acf.id_sorli);
  const address = clean(acf.direccio);
  const postalCode = clean(acf.cp);
  const city = clean(cities.get(item.ciutat?.[0]));
  const province = PROVINCES[postalCode.slice(0, 2)];
  if (!/^\d+$/.test(externalId) || !address || !city || !/^\d{5}$/.test(postalCode) || !province) {
    return { reason: 'datos' };
  }
  const location = locate(externalId, address, acf.coordenades);
  if (!location) return { reason: 'coordenadas' };
  const { latitude, longitude, fixed } = location;
  const lines = hoursLines(acf.horaris);
  return {
    fixed,
    store: {
      chain: CHAIN,
      external_id: externalId,
      country: 'ES',
      name: name || null,
      format: 'supermercado',
      address,
      postal_code: postalCode,
      city,
      province,
      latitude,
      longitude,
      phone: parsePhone(acf.telefon),
      // Solo se anuncia cuando lo hay: su ausencia no confirma que no exista.
      has_parking: (acf.serveis || []).includes('park') ? true : null,
      has_ready_meals: null,
      opened_on: null,
      services: services(acf),
      hours_text: lines.length ? { weekdays: lines.join(' · '), holidays: null } : null,
      store_url: item.link || null,
      published: true,
      retired_at: null,
      source_url: SOURCE_URL,
      source_date: today,
      synced_at: syncedAt,
    },
  };
}

/** `items`: fichas de la API; `cities`: Map id → nombre del municipio. */
export function buildDirectory(items, cities, { today, syncedAt, days = 28 }) {
  const supermarkets = items.filter((item) => item.storetype?.[0] === SUPERMARKET);
  const stores = [];
  const hours = [];
  const issues = [];
  const unlocated = [];
  const unparsed = [];
  const corrected = [];
  let rejected = 0;
  const seen = new Set();
  for (const item of supermarkets) {
    const acf = item.acf ?? {};
    const label = `${clean(acf.id_sorli)} ${clean(item.title?.rendered)}`;
    const { store, reason, fixed } = normalizeStore(item, cities, today, syncedAt);
    if (reason === 'coordenadas') {
      unlocated.push(label);
      continue;
    }
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      issues.push(`${label} rechazada:${clean(acf.cp)} ${clean(acf.direccio)}`);
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    if (fixed) corrected.push(label);
    const week = parseWeek(acf.horaris);
    if (!week) {
      unparsed.push(label);
      issues.push(`${label} horario:${hoursLines(acf.horaris).join(' | ')}`);
      continue;
    }
    hours.push(...buildStoreHours({ externalId: store.external_id, week, today, days, syncedAt }));
  }
  return { sourceDate: today, total: supermarkets.length, stores, hours, issues, corrected, unlocated, unparsed, rejected };
}

// Evita que una lectura incompleta o un cambio de formato pisen el directorio.
export function assertDirectory(directory, { minStores = 90, previousCount = 0 } = {}) {
  const { total, stores, unlocated, unparsed, rejected } = directory;
  const published = stores.filter((s) => s.published);
  if (published.length < minStores) throw new Error(`solo ${published.length} tiendas (minimo ${minStores})`);
  if (rejected > Math.max(1, total * 0.02)) throw new Error(`${rejected} tiendas rechazadas`);
  if (unlocated.length > total * 0.12) throw new Error(`${unlocated.length} tiendas sin coordenadas`);
  if (unparsed.length > total * 0.05) throw new Error(`${unparsed.length} horarios ilegibles`);
  const required = Math.ceil(previousCount * 0.98);
  if (published.length < required) throw new Error(`${published.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
}
