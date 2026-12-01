// Lectura del localizador oficial de bonÀrea. Funciones puras, sin red. Formato y
// reglas: scripts/README-bonarea-stores-sync.md.
//
//   - Localitzador/Get: lista por tipo (súper, botiga, centro) con coordenadas.
//   - Localitzador/GetByID: horario semanal en texto, teléfono, enlace, servicios
//     contiguos (`closest`) y aviso de próxima apertura.
//   - GetInfoShop: calendario HTML (abierto o cerrado) del mes y los dos siguientes.
//   - CartoCiudad (IGN): código postal y municipio a partir de las coordenadas.
//
// bonÀrea no publica un horario por fecha: las filas de `store_hours` combinan el
// calendario (abierto o cerrado) con las horas del texto semanal.
import { addDays, misplaced } from './carrefour-stores.mjs';

export { addDays };

export const CHAIN = 'bonarea';
export const SOURCE_URL = 'https://www.bonarea.com/es/default/ourshops';
export const LOCATOR_URL = 'https://www.bonarea-agrupa.com/locator/Localitzador/';
export const CALENDAR_URL = 'https://www.bonarea.com/es/default/GetInfoShop';
export const GEOCODE_URL = 'https://www.cartociudad.es/geocoder/api/geocoder/reverseGeocode';
/** Opciones del localizador que son tiendas de alimentación. */
export const LIST_OPTIONS = ['super', 'botiga', 'centre'];

// Tipología del localizador → `stores.format` y enseña.
const FORMATS = {
  SUPER: { format: 'super', brand: 'bonÀrea' },
  AREA: { format: 'botiga', brand: 'bonÀrea' },
  CENTRE: { format: 'area', brand: 'Àrea bonÀrea' },
};

// Servicios contiguos («BOX*1005» → box). Se omiten los agrarios y el butano.
const SERVICES = {
  BOX: 'bonarea_box',
  BENZINERA: 'gasolinera',
  BUFET: 'bufet',
  ELECTROLINERA: 'puntos_de_recarga_de_coches_electricos',
  OFCAIXAGUISSONA: 'caixaguissona',
};

// Provincia del localizador → dos primeras cifras del código postal. Andorra no
// está: la web organiza las tiendas por provincias españolas.
export const PROVINCE_CODES = {
  BARCELONA: '08', CASTELLON: '12', GIRONA: '17', GUADALAJARA: '19', HUESCA: '22', 'LA RIOJA': '26',
  LLEIDA: '25', MADRID: '28', NAVARRA: '31', TARRAGONA: '43', TERUEL: '44', VALENCIA: '46', ZARAGOZA: '50',
};

// Revisado el 28-11-2026: junto al límite municipal, CartoCiudad asigna el vecino.
export const CITY_OVERRIDES = { 42513: 'Esplugues de Llobregat', 42569: 'Sant Joan Despí' };

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAYS = { LUNES: 1, MARTES: 2, MIERCOLES: 3, JUEVES: 4, VIERNES: 5, SABADO: 6, DOMINGO: 7 };
const NATIONAL_HOLIDAYS = new Set(['01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25']);

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const plain = (value) => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

export const isSpain = (item) => Object.hasOwn(PROVINCE_CODES, plain(item?.address?.province));

// ── Textos ───────────────────────────────────────────────────────────────────

export const cleanAddress = (value) => clean(value).replace(/\s+(?:00?|SN|S\/N\.?)$/i, ' S/N');

export function parsePhone(value) {
  const digits = clean(value).replace(/\D/g, '');
  return /^[6-9]\d{8}$/.test(digits) ? digits : null;
}

export function services(detail) {
  const tags = (detail.closest ?? []).map((item) => SERVICES[String(item?.id).split('*')[0]]).filter(Boolean);
  return tags.length ? [...new Set(tags)].sort() : null;
}

/** «MASNOU, EL» → «masnou»: para comparar con el municipio del IGN. */
const cityKey = (value) => plain(value).replace(/^(.*), (L'|EL|LA|LES|ELS|LOS|LAS)$/, '$2$1').replace(/[^A-Z]/g, '');

export function sameCity(published, official) {
  const a = cityKey(published);
  return clean(official).split('/').some((part) => {
    const b = cityKey(part);
    return b.includes(a) || a.includes(b);
  });
}

// ── Horario semanal ──────────────────────────────────────────────────────────

const SEGMENT = /^(?:De ([A-Z]+) a ([A-Z]+)|El ([A-Z]+) de) \(([^()]+)\)$/i;
const RANGE = /^([01]\d|2[0-4]):([0-5]\d) a ([01]\d|2[0-4]):([0-5]\d)$/;

function parseRanges(text) {
  const parts = text.split('/').map((part) => RANGE.exec(part.trim()));
  if (parts.length > 2 || parts.some((m) => !m)) return null;
  const [first, second] = parts.map(([, h1, m1, h2, m2]) => (
    { opens: `${h1}:${m1}`, closes: `${h2}:${m2}` === '00:00' ? '24:00' : `${h2}:${m2}` }
  ));
  return { ...first, opens_2: second?.opens ?? null, closes_2: second?.closes ?? null };
}

/**
 * «De LUNES a SABADO (09:00 a 21:00)<BR>El DOMINGO de (10:00 a 14:00)» → horas
 * por día (1 = lunes). Un tramo posterior manda («El VIERNES de»). Si alguna
 * línea no se entiende, null.
 */
export function parseSchedule(text) {
  const week = {};
  const lines = String(text ?? '').split(/<br\s*\/?>/i).map(clean).filter(Boolean);
  for (const line of lines) {
    const match = SEGMENT.exec(line);
    if (!match) return null;
    const from = WEEKDAYS[plain(match[1] ?? match[3])];
    const to = WEEKDAYS[plain(match[2] ?? match[3])];
    const hours = parseRanges(match[4]);
    if (!from || !to || to < from || !hours) return null;
    for (let day = from; day <= to; day++) week[day] = hours;
  }
  return lines.length ? week : null;
}

// ── Calendario ───────────────────────────────────────────────────────────────

/**
 * Tablas mensuales de la ficha → Map fecha → 'open' | 'closed'. Los días pasados
 * (`passat`) no cuentan. null si una celda tiene una clase desconocida.
 */
export function parseCalendar(html) {
  const days = new Map();
  for (const table of String(html ?? '').split(/<table[^>]*class="table-calendar"/i).slice(1)) {
    const body = table.split(/<\/table>/i)[0];
    const title = />\s*([A-Za-z]+) (\d{4})\s*<\/td>/.exec(body);
    const month = title ? MONTHS.indexOf(title[1].toLowerCase()) + 1 : 0;
    if (!month) return null;
    for (const [, attributes, day] of body.matchAll(/<td([^>]*)>\s*(\d{1,2})\s*<\/td>/g)) {
      const kind = /class="([^"]*)"/.exec(attributes)?.[1].trim();
      if (kind === 'passat') continue;
      if (kind !== 'obert' && kind !== 'tancat') return null;
      days.set(`${title[2]}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`, kind === 'obert' ? 'open' : 'closed');
    }
  }
  return days;
}

/**
 * Filas de `store_hours` de una tienda. Manda el calendario. Un día abierto sin
 * horas en el semanal queda «por confirmar»; un cierre en un día que el semanal
 * abre es especial (`C`); un festivo nacional abierto se marca `FA` y lleva las
 * horas de su día de la semana.
 */
export function buildStoreHours({ externalId, week, calendar, today, syncedAt }) {
  const base = { chain: CHAIN, external_id: externalId, source_date: today, synced_at: syncedAt };
  const empty = { opens: null, closes: null, opens_2: null, closes_2: null };
  return [...calendar].filter(([date]) => date >= today).sort(([a], [b]) => a.localeCompare(b)).map(([date, status]) => {
    const usual = week?.[weekday(date)];
    if (status === 'closed') return { ...base, date, status, ...empty, special_code: usual ? 'C' : null };
    const holiday = NATIONAL_HOLIDAYS.has(date.slice(5));
    return { ...base, date, status, ...empty, ...usual, special_code: holiday ? 'FA' : null };
  });
}

// ── Directorio ───────────────────────────────────────────────────────────────

/** Respuesta de CartoCiudad → { postal_code, city, province }. */
export function parseGeocode(data) {
  const postalCode = clean(data?.postalCode);
  const city = clean(data?.muni).replaceAll('"', "'");
  const province = clean(data?.province).replaceAll('"', "'");
  return /^\d{5}$/.test(postalCode) && city && province ? { postal_code: postalCode, city, province } : null;
}

export const isUpcoming = (item) => /pr[oó]xima apertura/i.test(item?.nearOpenText ?? '');

/** `place` es { postal_code, city, province }, del IGN o de la carga anterior. */
export function normalizeStore(item, detail, place, today, syncedAt) {
  const externalId = clean(item.id);
  const kind = FORMATS[item.tipology];
  const address = cleanAddress(detail.address?.street ?? item.address?.street);
  const latitude = Number(item.coordenades?.latitude);
  const longitude = Number(item.coordenades?.longitude);
  const provinceCode = PROVINCE_CODES[plain(item.address?.province)];
  if (!/^\d+$/.test(externalId) || !kind || !address || !place) return null;
  if (place.postal_code.slice(0, 2) !== provinceCode) return null;
  if (!(latitude > 35 && latitude < 44.5 && longitude > -10 && longitude < 5)) return null;
  const city = CITY_OVERRIDES[externalId] ?? place.city;
  const upcoming = isUpcoming(item) || isUpcoming(detail);
  const url = clean(detail.url);
  const schedule = String(detail.horari ?? '').split(/<br\s*\/?>/i).map(clean).filter(Boolean).join('; ');
  return {
    chain: CHAIN,
    external_id: externalId,
    country: 'ES',
    name: `${kind.brand} ${city.split('/')[0]}`,
    format: kind.format,
    address,
    postal_code: place.postal_code,
    city,
    province: place.province,
    latitude,
    longitude,
    phone: parsePhone(detail.address?.phone),
    // bonÀrea no publica estos datos.
    has_parking: null,
    has_ready_meals: null,
    opened_on: null,
    services: services(detail),
    status: upcoming ? 'new_opening' : 'open',
    status_from: null,
    status_to: null,
    hours_text: schedule ? { weekdays: schedule, holidays: null } : null,
    store_url: url.startsWith('https://www.bonarea.com/') ? url : null,
    // Una próxima apertura no se publica hasta que abra.
    published: !upcoming,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: today,
    synced_at: syncedAt,
  };
}

/**
 * `entries` → [{ item, detail, calendar, place }]; `detail` null si la ficha, el
 * calendario o la ubicación no se pudieron leer.
 */
export function buildDirectory(entries, { today, syncedAt }) {
  const stores = [];
  const hours = [];
  const issues = [];
  const notes = [];
  const failed = [];
  const unreadable = [];
  let rejected = 0;
  const seen = new Set();
  for (const { item, detail, calendar, place } of entries) {
    const id = clean(item.id);
    if (!detail) {
      failed.push(id);
      continue;
    }
    const store = normalizeStore(item, detail, place, today, syncedAt);
    if (!store || seen.has(id)) {
      rejected += 1;
      issues.push(`${id} rechazada:${item.address?.province} ${place?.postal_code ?? 'sin ubicacion'}`);
      continue;
    }
    seen.add(id);
    stores.push(store);
    if (!sameCity(item.address?.city, store.city)) notes.push(`${id} municipio:${item.address?.city} → ${store.city}`);
    if (!store.published) continue;
    const text = clean(detail.horari);
    const week = parseSchedule(text);
    if (text && !week) {
      unreadable.push(id);
      issues.push(`${id} horario:${text}`);
    }
    if (!calendar) {
      unreadable.push(id);
      issues.push(`${id} calendario:ilegible`);
      continue;
    }
    const rows = buildStoreHours({ externalId: id, week, calendar, today, syncedAt });
    if (!rows.length) notes.push(`${id} sin horario`);
    hours.push(...rows);
  }
  for (const store of misplaced(stores)) {
    store.published = false;
    issues.push(`${store.external_id} ubicacion:${store.postal_code} ${store.city}`);
  }
  const horizon = hours.reduce((max, row) => (row.date > max ? row.date : max), '') || null;
  return { sourceDate: today, horizon, stores, hours, issues, notes, rejected, failed, unreadable: [...new Set(unreadable)] };
}

// Evita que una lectura incompleta pise el directorio.
export function assertDirectory(directory, { minStores = 580, previousCount = 0 } = {}) {
  const { sourceDate, horizon, stores, hours, rejected, failed, unreadable } = directory;
  const published = stores.filter((s) => s.published);
  const total = stores.length + rejected + failed.length;
  if (published.length < minStores) throw new Error(`solo ${published.length} tiendas (minimo ${minStores})`);
  if (failed.length > total * 0.01) throw new Error(`${failed.length} fichas sin leer`);
  if (rejected > total * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (published.length < required) throw new Error(`${published.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (unreadable.length > published.length * 0.02) throw new Error(`${unreadable.length} tiendas con horarios sin interpretar`);
  if (!horizon || horizon < addDays(sourceDate, 30)) throw new Error(`calendario demasiado corto (llega a ${horizon})`);
  const today = hours.filter((row) => row.date === sourceDate);
  if (today.length < published.length * 0.97) throw new Error(`solo ${today.length} tiendas con horario del ${sourceDate}`);
  // Un calendario o un semanal que cambie de formato dejaría casi todo cerrado o sin horas.
  const withHours = hours.filter((row) => row.opens).length;
  if (withHours < hours.length * 0.7) throw new Error(`solo ${withHours} de ${hours.length} fechas con horas`);
}
