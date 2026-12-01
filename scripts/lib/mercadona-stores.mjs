// Lectura del fichero que usa el localizador oficial de Mercadona
// (info.mercadona.es/es/supermercados). Funciones puras, sin red.
//
// Formato verificado en el JS del localizador (2026-11-27):
//   - `in` / `fi`: apertura y cierre separados por '#'. La posición N es el día
//     `fechaCreacion` + N, NO un día fijo de la semana.
//   - Valores: HHMM, C (cerrado), CR (cerrado por reforma).
//   - `fs`: fechas especiales 'dd/mm/aa-CODIGO'. C = cerrado, FA = festivo
//     abierto todo el día, FM = festivo abierto medio día, CR = reforma.

export const CHAIN = 'mercadona';
export const SOURCE_URL = 'https://storage.googleapis.com/pro-bucket-wcorp-files/json/data.js';

const SPECIAL_STATUS = { C: 'closed', CR: 'renovation', FA: 'open', FM: 'open' };

export function parseDataJs(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('data.js sin objeto JSON');
  const data = JSON.parse(text.slice(start, end + 1));
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(data?.fechaCreacion ?? '');
  if (!match || !Array.isArray(data.tiendasFull)) throw new Error('data.js no cumple el formato esperado');
  const sourceDate = isoDate(match[3], match[2], match[1]);
  if (!sourceDate) throw new Error(`fechaCreacion invalida: ${data.fechaCreacion}`);
  return { sourceDate, stores: data.tiendasFull };
}

function isoDate(year, month, day) {
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseTime(value) {
  const match = /^([01]\d|2[0-3])([0-5]\d)$/.exec(value ?? '');
  return match ? `${match[1]}:${match[2]}` : null;
}

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const flag = (value) => (value === 'S' ? true : value === 'N' ? false : null);

export function normalizeStore(raw, sourceDate, syncedAt) {
  const externalId = clean(raw?.id);
  const address = clean(raw?.dr);
  const postalCode = clean(raw?.cp);
  const city = clean(raw?.lc);
  const province = clean(raw?.pv);
  const latitude = Number(raw?.lt);
  const longitude = Number(raw?.lg);
  if (!/^\d+$/.test(externalId) || !address || !/^\d{5}$/.test(postalCode) || !city || !province) return null;
  // España, incluidas Canarias.
  if (!(latitude > 27 && latitude < 44.5 && longitude > -19 && longitude < 5)) return null;
  const opened = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw?.fap ?? '');
  return {
    chain: CHAIN,
    external_id: externalId,
    country: 'ES',
    address,
    postal_code: postalCode,
    city,
    province,
    latitude,
    longitude,
    phone: clean(raw.tf) || null,
    has_parking: flag(raw.pk),
    has_ready_meals: flag(raw.lpc),
    opened_on: opened ? isoDate(opened[3], opened[2], opened[1]) : null,
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: sourceDate,
    synced_at: syncedAt,
  };
}

// Una fila por fecha: los 7 días con horario y, más allá, las fechas especiales.
// `issues` cuenta lo que no se ha podido interpretar (el sync decide si aborta).
export function buildStoreHours(raw, sourceDate, syncedAt) {
  const rows = new Map();
  const issues = [];
  const base = { chain: CHAIN, external_id: clean(raw.id), source_date: sourceDate, synced_at: syncedAt };
  const opening = String(raw.in ?? '').split('#');
  const closing = String(raw.fi ?? '').split('#');
  if (opening.length !== 7 || closing.length !== 7) issues.push(`semana:${raw.in}|${raw.fi}`);
  else {
    opening.forEach((value, index) => {
      const date = addDays(sourceDate, index);
      const opens = parseTime(value);
      const closes = parseTime(closing[index]);
      let status = null;
      if (opens && closes) status = 'open';
      else if (value === 'C' && closing[index] === 'C') status = 'closed';
      else if (value === 'CR' && closing[index] === 'CR') status = 'renovation';
      if (!status) {
        issues.push(`dia:${value}|${closing[index]}`);
        return;
      }
      rows.set(date, { ...base, date, status, opens, closes, special_code: null });
    });
  }
  for (const entry of String(raw.fs ?? '').split('#').filter(Boolean)) {
    const match = /^(\d{2})\/(\d{2})\/(\d{2})-([A-Z]+)$/.exec(entry);
    const date = match && isoDate(`20${match[3]}`, match[2], match[1]);
    const code = match?.[4];
    if (!date || !(code in SPECIAL_STATUS)) {
      issues.push(`especial:${entry}`);
      continue;
    }
    if (date < sourceDate) continue;
    const day = rows.get(date);
    if (!day) {
      rows.set(date, { ...base, date, status: SPECIAL_STATUS[code], opens: null, closes: null, special_code: code });
    } else if (day.status === SPECIAL_STATUS[code]) {
      day.special_code = code;
    } else {
      // El horario diario y la fecha especial se contradicen: manda el diario.
      issues.push(`conflicto:${day.status}/${code}`);
    }
  }
  return { rows: [...rows.values()].sort((a, b) => a.date.localeCompare(b.date)), issues };
}

export function buildDirectory(text, { syncedAt, country = 'ES' }) {
  const { sourceDate, stores: sourceStores } = parseDataJs(text);
  const stores = [];
  const hours = [];
  const issues = [];
  let rejected = 0;
  const seen = new Set();
  for (const raw of sourceStores.filter((store) => store?.p === country)) {
    const store = normalizeStore(raw, sourceDate, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    const result = buildStoreHours(raw, sourceDate, syncedAt);
    hours.push(...result.rows);
    issues.push(...result.issues.map((issue) => `${store.external_id} ${issue}`));
  }
  return { sourceDate, stores, hours, issues, rejected };
}

// Evita que un fichero incompleto o antiguo despublique o pise el directorio.
export function assertDirectory(directory, { today, minStores = 1500, maxAgeDays = 2, previousCount = 0, previousSourceDate = null }) {
  const { sourceDate, stores, hours, issues, rejected } = directory;
  if (stores.length < minStores) throw new Error(`solo ${stores.length} tiendas (minimo ${minStores})`);
  if (rejected > stores.length * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (stores.length < required) throw new Error(`${stores.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (sourceDate < addDays(today, -maxAgeDays)) throw new Error(`fichero antiguo: ${sourceDate} (hoy ${today})`);
  if (previousSourceDate && sourceDate < previousSourceDate) {
    throw new Error(`fichero ${sourceDate} anterior al ya guardado ${previousSourceDate}`);
  }
  const unreadable = issues.filter((issue) => !issue.includes(' conflicto:')).length;
  if (unreadable > stores.length * 0.01) {
    throw new Error(`${unreadable} horarios sin interpretar, p. ej. ${issues.slice(0, 3).join('; ')}`);
  }
  const withToday = new Set(hours.filter((row) => row.date === sourceDate).map((row) => row.external_id));
  if (withToday.size < stores.length * 0.99) throw new Error(`solo ${withToday.size} tiendas con horario del ${sourceDate}`);
}
