// Convierte la respuesta del directorio oficial de Lidl (stores-frontend) a las
// tablas comunes `stores` / `store_hours`. Funciones puras, sin red.
//
// Contrato usado por la web oficial (leído en su JavaScript el 2026-11-27):
//   - status: { name, from, to }
//   - openingHours: { timeZone, items: [{ date, reason, timeRanges: [{ from, to }] }] }
//     Un día sin tramos está cerrado; puede haber dos tramos. Los 7 días
//     publicados llevan reason: REGULAR, SUNDAY_PERIOD, SUNDAY_REPEAT,
//     SUNDAY_SPECIFIC_DAY, HOLIDAY, TEMPORARY_CLOSING o PERMANENT_CLOSING.
//   - marketingData.infoIcons: [{ name, category }]
import { lidlCatalogStoreId } from './lidl-stores.mjs';
import { addDays } from './mercadona-stores.mjs';

export const CHAIN = 'lidl';
export const SOURCE_URL = 'https://www.lidl.es/s/es-ES/tiendas/';

// Mismos nombres que usa el fichero de Mercadona en `stores.province`.
const PROVINCES = [
  'ARABA/ÁLAVA', 'ALBACETE', 'ALACANT/ALICANTE', 'ALMERÍA', 'ÁVILA', 'BADAJOZ', 'ILLES BALEARS',
  'BARCELONA', 'BURGOS', 'CÁCERES', 'CÁDIZ', 'CASTELLÓ/CASTELLÓN', 'CIUDAD REAL', 'CÓRDOBA',
  'A CORUÑA', 'CUENCA', 'GIRONA', 'GRANADA', 'GUADALAJARA', 'GIPUZKOA', 'HUELVA', 'HUESCA', 'JAÉN',
  'LEÓN', 'LLEIDA', 'LA RIOJA', 'LUGO', 'MADRID', 'MÁLAGA', 'MURCIA', 'NAVARRA', 'OURENSE',
  'ASTURIAS', 'PALENCIA', 'LAS PALMAS', 'PONTEVEDRA', 'SALAMANCA', 'SANTA CRUZ DE TENERIFE',
  'CANTABRIA', 'SEGOVIA', 'SEVILLA', 'SORIA', 'TARRAGONA', 'TERUEL', 'TOLEDO', 'VALÈNCIA/VALENCIA',
  'VALLADOLID', 'BIZKAIA', 'ZAMORA', 'ZARAGOZA', 'CEUTA', 'MELILLA',
];

/** Provincia por los dos primeros dígitos del código postal. */
export const provinceFromPostalCode = (postalCode) => PROVINCES[Number(postalCode.slice(0, 2)) - 1] ?? null;

// Motivos que marcan una fecha como especial; REGULAR es un día corriente.
const SPECIAL_REASONS = new Set([
  'SUNDAY_PERIOD', 'SUNDAY_REPEAT', 'SUNDAY_SPECIFIC_DAY',
  'HOLIDAY', 'TEMPORARY_CLOSING', 'PERMANENT_CLOSING',
]);
const ISLANDS = /\s*\((?:Tenerife|Gran Canaria|Lanzarote|Fuerteventura|La Palma|La Gomera|El Hierro)\)$/i;

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const snake = (value) => clean(value)
  .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  .replace(/[^A-Za-z0-9]+/g, '_')
  .replace(/^_|_$/g, '')
  .toLowerCase();

function isoDate(value) {
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(clean(value))?.[0];
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

/**
 * Hora local «HH:MM» de un instante. Sin zona se lee tal cual; con `Z` o
 * desfase se convierte a la zona de la tienda.
 */
export function localTime(value, timeZone) {
  const match = /T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(clean(value));
  if (!match) return null;
  let [, hours, minutes, offset] = match;
  if (offset) {
    const date = new Date(clean(value));
    if (Number.isNaN(date.getTime())) return null;
    [hours, minutes] = new Intl.DateTimeFormat('en-GB', {
      timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(date).split(':');
  }
  if (hours === '24') return '23:59';
  return Number(hours) < 24 && Number(minutes) < 60 ? `${hours}:${minutes}` : null;
}

export function normalizeStore(raw, sourceDate, syncedAt) {
  const id = lidlCatalogStoreId(raw?.objectNumber);
  const address = raw?.address ?? {};
  const street = clean(address.streetName).replace(/[\s,]+$/, '');
  const number = clean(address.streetNumber);
  const postalCode = clean(address.zip);
  const city = clean(address.city).replace(ISLANDS, '');
  const latitude = Number(address.latitude);
  const longitude = Number(address.longitude);
  const status = snake(raw?.status?.name);
  if (!id || !street || !/^\d{5}$/.test(postalCode) || !city || !status) return null;
  const province = provinceFromPostalCode(postalCode);
  // España, incluidas Canarias.
  if (!province || !(latitude > 27 && latitude < 44.5 && longitude > -19 && longitude < 5)) return null;
  const icons = Array.isArray(raw.marketingData?.infoIcons) ? raw.marketingData.infoIcons : [];
  const services = [...new Set(icons.map((icon) => snake(icon?.name)).filter(Boolean))].sort();
  return {
    chain: CHAIN,
    external_id: id,
    country: 'ES',
    address: number ? `${street}, ${number}` : street,
    postal_code: postalCode,
    city,
    province,
    latitude,
    longitude,
    // Lidl no publica teléfono, «listo para comer» ni fecha de apertura.
    phone: null,
    has_parking: services.length ? services.includes('parking') || services.includes('paid_parking') : null,
    has_ready_meals: null,
    opened_on: null,
    services: services.length ? services : null,
    status,
    status_from: isoDate(raw.status.from),
    status_to: isoDate(raw.status.to),
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: sourceDate,
    synced_at: syncedAt,
  };
}

// Una fila por fecha publicada desde `sourceDate`.
export function buildStoreHours(raw, externalId, sourceDate, syncedAt) {
  const rows = new Map();
  const issues = [];
  const timeZone = raw.openingHours?.timeZone || 'Europe/Madrid';
  const items = Array.isArray(raw.openingHours?.items) ? raw.openingHours.items : [];
  for (const item of items) {
    const date = isoDate(item?.date);
    if (!date || !Array.isArray(item.timeRanges)) {
      issues.push(`dia:${item?.date}`);
      continue;
    }
    if (date < sourceDate) continue;
    const ranges = item.timeRanges
      .map((range) => ({ opens: localTime(range?.from, timeZone), closes: localTime(range?.to, timeZone) }))
      .sort((a, b) => String(a.opens).localeCompare(String(b.opens)));
    if (ranges.length > 2 || ranges.some((range) => !range.opens || !range.closes)) {
      issues.push(`tramos:${date} ${JSON.stringify(item.timeRanges).slice(0, 200)}`);
      continue;
    }
    const reason = clean(item.reason).toUpperCase();
    if (reason && reason !== 'REGULAR' && !SPECIAL_REASONS.has(reason)) issues.push(`motivo:${reason}`);
    rows.set(date, {
      chain: CHAIN,
      external_id: externalId,
      date,
      status: ranges.length ? 'open' : 'closed',
      opens: ranges[0]?.opens ?? null,
      closes: ranges[0]?.closes ?? null,
      opens_2: ranges[1]?.opens ?? null,
      closes_2: ranges[1]?.closes ?? null,
      special_code: SPECIAL_REASONS.has(reason) ? reason : null,
      source_date: sourceDate,
      synced_at: syncedAt,
    });
  }
  return { rows: [...rows.values()].sort((a, b) => a.date.localeCompare(b.date)), issues };
}

export function buildDirectory(sourceStores, { sourceDate, syncedAt }) {
  const stores = [];
  const hours = [];
  const issues = [];
  let rejected = 0;
  const seen = new Set();
  for (const raw of sourceStores) {
    const store = normalizeStore(raw, sourceDate, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    const result = buildStoreHours(raw, store.external_id, sourceDate, syncedAt);
    hours.push(...result.rows);
    issues.push(...result.issues.map((issue) => `${store.external_id} ${issue}`));
  }
  return { sourceDate, stores, hours, issues, rejected };
}

export function summarize({ stores, hours }) {
  const count = (values) => values.reduce((acc, value) => ({ ...acc, [value]: (acc[value] ?? 0) + 1 }), {});
  return {
    estados: count(stores.map((store) => store.status)),
    motivos: count(hours.map((row) => row.special_code).filter(Boolean)),
    diasPartidos: hours.filter((row) => row.opens_2).length,
    ultimaFecha: hours.reduce((max, row) => (row.date > max ? row.date : max), ''),
  };
}

// Evita que una respuesta incompleta o sin horarios pise el directorio.
export function assertDirectory(directory, { minStores = 700, previousCount = 0 } = {}) {
  const { sourceDate, stores, hours, issues, rejected } = directory;
  if (stores.length < minStores) throw new Error(`solo ${stores.length} tiendas (minimo ${minStores})`);
  if (rejected > stores.length * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (stores.length < required) throw new Error(`${stores.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  // Un motivo desconocido no impide leer el horario.
  const unreadable = issues.filter((issue) => !issue.includes(' motivo:')).length;
  if (unreadable > stores.length * 0.01) {
    throw new Error(`${unreadable} horarios sin interpretar, p. ej. ${issues.slice(0, 3).join('; ')}`);
  }
  const open = stores.filter((store) => store.status === 'open');
  const dated = (date) => new Set(hours.filter((row) => row.date === date).map((row) => row.external_id));
  for (const date of [sourceDate, addDays(sourceDate, 1)]) {
    const withDate = dated(date);
    const covered = open.filter((store) => withDate.has(store.external_id)).length;
    if (covered < open.length * 0.98) {
      throw new Error(`solo ${covered} de ${open.length} tiendas abiertas con horario del ${date}`);
    }
  }
}
