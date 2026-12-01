// Lectura de las dos fuentes del localizador oficial de Carrefour. Funciones
// puras, sin red. Formato y reglas: scripts/README-carrefour-stores-sync.md.
//
//   - locations.aspx: XML con un <marker> por punto (tienda, gasolinera, viajes).
//     `hours1` es el texto de lunes a sábado; `hours2`, el de domingos y festivos.
//   - data-festivos.aspx: JSON por mes; cada fila trae `dN` = AF (abre),
//     M (medio día) o C (cierra) para los domingos y festivos.
//
// Carrefour no publica un horario por fecha: las filas de `store_hours` se
// generan combinando ambas fuentes. Ante un texto que no se entiende, el día
// queda sin horas; sin calendario, el domingo o festivo queda sin fila.

export const CHAIN = 'carrefour';
export const SOURCE_URL = 'https://www.carrefour.es/tiendas-carrefour/buscador-de-tiendas/locations.aspx';
export const CALENDAR_URL = 'https://www.carrefour.es/tiendas-carrefour/aperturas-en-festivos/data-festivos.aspx';
export const CENTRAL_PHONE = '914908900';

// Quedan fuera Outlet, gasolineras sin tienda y agencias de viajes.
const FORMATS = {
  'Hipermercado': 'hipermercado',
  'Supermercado Carrefour Market': 'market',
  'Supermercado Carrefour Express': 'express',
  'Supermercado Carrefour Express CEPSA': 'express_cepsa',
  'Supermercado Carrefour BIO': 'bio',
};

const CALENDAR_TYPES = {
  hipermercado: ['Carrefour'],
  market: ['Carrefour Market'],
  express: ['Carrefour Express', 'Carrefour Express EESS'],
  express_cepsa: ['Carrefour Express', 'Carrefour Express EESS'],
  bio: ['Carrefour Express'],
};

const PROVINCES = ('ARABA/ÁLAVA;ALBACETE;ALACANT/ALICANTE;ALMERÍA;ÁVILA;BADAJOZ;ILLES BALEARS;BARCELONA;BURGOS;CÁCERES;'
  + 'CÁDIZ;CASTELLÓ/CASTELLÓN;CIUDAD REAL;CÓRDOBA;A CORUÑA;CUENCA;GIRONA;GRANADA;GUADALAJARA;GIPUZKOA;HUELVA;HUESCA;'
  + 'JAÉN;LEÓN;LLEIDA;LA RIOJA;LUGO;MADRID;MÁLAGA;MURCIA;NAVARRA;OURENSE;ASTURIAS;PALENCIA;LAS PALMAS;PONTEVEDRA;'
  + 'SALAMANCA;SANTA CRUZ DE TENERIFE;CANTABRIA;SEGOVIA;SEVILLA;SORIA;TARRAGONA;TERUEL;TOLEDO;VALÈNCIA/VALENCIA;'
  + 'VALLADOLID;BIZKAIA;ZAMORA;ZARAGOZA;CEUTA;MELILLA').split(';');

/** Una tienda a más de esta distancia del centro de la provincia de su CP está mal situada. */
const FAR_KM = 200;
/** Fechas listadas por al menos estas tiendas se tratan como festivo en alguna parte. */
const HOLIDAY_MIN_ROWS = 20;
const NATIONAL_HOLIDAYS = new Set(['01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25']);

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const decode = (value) => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const code = (value) => {
  const text = clean(value);
  return text && text !== 'undefined' ? text : null;
};

export function parseLocations(xml) {
  const markers = [...String(xml).matchAll(/<marker\s([\s\S]*?)\/>/g)].map((match) => Object.fromEntries(
    [...match[1].matchAll(/(\w+)="([^"]*)"/g)].map((attr) => [attr[1], decode(attr[2])]),
  ));
  if (!markers.length) throw new Error('locations.aspx sin marcadores');
  return markers;
}

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

// ── Textos de horario ────────────────────────────────────────────────────────

const TIME = '(\\d{1,2}):([0-5]\\d)';
const RANGE = `(?:de )?${TIME} a ${TIME}`;
const ALL_DAY = { opens: '00:00', closes: '24:00' };

function range(parts) {
  const [h1, m1, h2, m2] = parts;
  if (Number(h1) > 23 || Number(h2) > 24) return null;
  const opens = `${h1.padStart(2, '0')}:${m1}`;
  let closes = `${h2.padStart(2, '0')}:${m2}`;
  if (closes === '00:00') closes = '24:00';
  return { opens, closes };
}

/**
 * Horario de un día: «24 H», «de 09:00 a 22:00» o partido «de A a B y de C a D»
 * (opens_2 / closes_2). Cualquier otra cosa, null.
 */
function dayHours(text) {
  if (/^24 ?h$/.test(text)) return ALL_DAY;
  const match = new RegExp(`^de ${TIME} a ${TIME}(?: y de ${TIME} a ${TIME})?$`).exec(text);
  if (!match) return null;
  const first = range(match.slice(1, 5));
  if (!first || !match[5]) return first;
  const second = range(match.slice(5, 9));
  return second && { ...first, opens_2: second.opens, closes_2: second.closes };
}

/** Fechas concretas citadas en el texto («el 24/12», «13/10/2026»). */
function notedDates(text) {
  return [...text.matchAll(/(?<![\d:])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/g)]
    .map((m) => ({ day: m[1].padStart(2, '0'), month: m[2].padStart(2, '0'), year: m[3] ?? null }));
}
const isNoted = (noted, iso) => noted.some((n) => iso.slice(8) === n.day && iso.slice(5, 7) === n.month
  && (!n.year || iso.startsWith(n.year)));

const normalizeText = (value) => clean(value).toLowerCase().replace(/[.,;]+$/, '').replace(/\bde de\b/g, 'de');

/** Texto sin las notas sobre fechas concretas. */
const withoutNotes = (text, noted) => (noted.length
  ? normalizeText(text.split(/\s*\(|[.,] (?:el|los|días)\b/)[0])
  : text);

/** Lunes a sábado → { week: {1..6: tramo|null}, noted, opening, closed }. */
export function parseWeekdayHours(value) {
  const text = normalizeText(value);
  const noted = notedDates(text);
  const opening = /^pr[oó]xima apertura/.test(text);
  const week = {};
  for (let day = 1; day <= 6; day++) week[day] = null;
  if (opening) {
    const date = noted[0]?.year ? `${noted[0].year}-${noted[0].month}-${noted[0].day}` : null;
    return { week, noted: [], opening: { date }, closed: true };
  }
  const base = withoutNotes(text, noted);
  const clauses = base.split(/(?:, |\. | y (?=s[aá]bados? (?:de|abre)))/).map(normalizeText);
  const [general, ...extra] = clauses;
  const result = dayHours(general);
  for (let day = 1; day <= 6; day++) week[day] = result;
  let understood = Boolean(result);
  for (const clause of extra) {
    const match = /^(viernes y s[aá]bados?|s[aá]bados?|viernes)(?: abre)? (.+)$/.exec(clause);
    const hours = match && dayHours(match[2]);
    if (!hours) { understood = false; continue; }
    if (match[1].startsWith('viernes')) week[5] = hours;
    if (/s[aá]bado/.test(match[1])) week[6] = hours;
  }
  // Una cláusula sin entender puede cambiar cualquier día: no se afirma ninguno.
  if (!understood) for (let day = 1; day <= 6; day++) week[day] = null;
  const closed = !text || text === '-' || (!understood && /cerrad|cierra/.test(base));
  return { week, noted, opening: null, closed };
}

/** Domingos y festivos → { sunday, holiday, half, noted } (tramos o null). */
export function parseHolidayHours(value) {
  const text = normalizeText(value);
  const noted = notedDates(text);
  const halfMatch = new RegExp(`${RANGE} si (?:es|abre|cierra)(?: apertura de)? medi(?:o d[ií]a|a hora)`).exec(text)
    ?? new RegExp(`si (?:es|abre) medio d[ií]a, ${RANGE}`).exec(text);
  const half = halfMatch ? range(halfMatch.slice(1, 5)) : null;
  const main = normalizeText(text.split(/\s*\(|[.,] (?:el|los|días)\b/)[0]);
  const both = /^domingos (de .+?), festivos (de .+)$/.exec(main);
  if (both) return { sunday: dayHours(both[1]), holiday: dayHours(both[2]), half, noted };
  // «24 H (… por ventanilla)» y similares no son un horario de tienda completo.
  const hours = /ventanilla/.test(text) ? null : dayHours(main);
  return { sunday: hours, holiday: hours, half, noted };
}

// ── Tiendas ──────────────────────────────────────────────────────────────────

export function parsePhone(value) {
  const digits = clean(value).replace(/\D/g, '');
  return /^[6-9]\d{8}$/.test(digits) ? digits : null;
}

/** El listado publica en algunas tiendas el móvil del responsable: solo valen fijos. */
export const isLandline = (phone) => /^[89]\d{8}$/.test(phone ?? '');

/** Teléfono de atención al cliente de la ficha HTML de una tienda. */
export function parseCustomerPhone(html) {
  const match = /Tel[eé]fono Atenci[oó]n al Cliente:\s*<\/p>(?:\s|<!--[\s\S]*?-->)*<p[^>]*>\s*([\d .-]{9,})\s*</i.exec(String(html));
  return match ? parsePhone(match[1]) : null;
}

/** Etiqueta en snake_case, como el resto de cadenas en `stores.services`. */
const tag = (value) => clean(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const cleanCity = (value) => clean(clean(value).replace(/\s*\(.*?\)\s*/g, ' ').split(' - ')[0]);

export function normalizeStore(raw, externalId, sourceDate, syncedAt) {
  const format = FORMATS[clean(raw.category)];
  const name = clean(raw.name);
  const address = clean(raw.address);
  // Algún código llega sin el cero inicial («8010»).
  const postalCode = clean(raw.postal).replace(/^(\d{4})$/, '0$1');
  const city = cleanCity(raw.city);
  const province = PROVINCES[Number(postalCode.slice(0, 2)) - 1];
  const latitude = Number(raw.lat);
  const longitude = Number(raw.lng);
  const storeUrl = clean(raw.web);
  if (!format || !externalId || !name || !address || !city || !/^\d{5}$/.test(postalCode) || !province) return null;
  if (!(latitude > 27 && latitude < 44.5 && longitude > -19 && longitude < 5)) return null;
  const services = [...new Set(clean(raw.features).split(',').map(tag).filter(Boolean))].sort();
  const weekdays = parseWeekdayHours(raw.hours1);
  const opensOn = weekdays.opening?.date ?? null;
  const upcoming = Boolean(weekdays.opening) && !(opensOn && opensOn <= sourceDate);
  return {
    chain: CHAIN,
    external_id: externalId,
    country: 'ES',
    name,
    format,
    address,
    address_extra: clean(raw.address2) || null,
    postal_code: postalCode,
    city,
    province,
    latitude,
    longitude,
    phone: parsePhone(raw.phone),
    // Sin dato, vacío: que no figure un servicio no prueba que falte.
    has_parking: services.includes('aparcamiento') ? true : null,
    has_ready_meals: null,
    opened_on: opensOn,
    services: services.length ? services : null,
    hours_text: { weekdays: clean(raw.hours1) || null, holidays: clean(raw.hours2) || null },
    store_url: storeUrl.startsWith('https://') ? storeUrl : null,
    status: upcoming ? 'new_opening' : 'open',
    status_from: opensOn,
    status_to: null,
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: sourceDate,
    synced_at: syncedAt,
  };
}

const slugOf = (url) => /\/([^/]+?)(?:\.aspx)?\/?$/.exec(clean(url))?.[1]?.toLowerCase() ?? null;

/** `codat` si existe y no se repite; si no, la página de la tienda. */
export function externalIds(markers) {
  const counts = new Map();
  for (const m of markers) counts.set(code(m.codat), (counts.get(code(m.codat)) ?? 0) + 1);
  return markers.map((m) => {
    const id = code(m.codat);
    if (id && counts.get(id) === 1) return id;
    const slug = slugOf(m.web);
    return slug ? `web:${slug}` : null;
  });
}

function km(a, b) {
  return Math.hypot((a.latitude - b.latitude) * 111, (a.longitude - b.longitude) * 85);
}
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Tiendas cuyas coordenadas no cuadran con la provincia de su código postal. */
export function misplaced(stores) {
  const groups = new Map();
  for (const store of stores) {
    const key = store.postal_code.slice(0, 2);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(store);
  }
  return [...groups.values()].flatMap((list) => {
    const centre = { latitude: median(list.map((s) => s.latitude)), longitude: median(list.map((s) => s.longitude)) };
    return list.filter((s) => km(s, centre) > FAR_KM);
  });
}

// ── Calendario de domingos y festivos ────────────────────────────────────────

const dayKeys = (row) => Object.keys(row).filter((key) => /^d\d{1,2}$/.test(key));

/**
 * Meses utilizables, indexados por 'AAAA-MM'. El fichero no trae el año: se
 * acepta el mes en curso y los dos siguientes, y solo si todos sus domingos
 * aparecen en la mayoría de las filas (así se descarta un calendario caducado).
 */
export function parseCalendar(text, today) {
  const data = typeof text === 'string' ? JSON.parse(text.replace(/^﻿/, '')) : text;
  if (!Array.isArray(data?.meses)) throw new Error('data-festivos.aspx no cumple el formato esperado');
  const months = new Map();
  const year = Number(today.slice(0, 4));
  const current = Number(today.slice(5, 7));
  for (const entry of data.meses) {
    const month = Number(entry?.numeromes);
    const rows = entry?.diastienda;
    if (!(month >= 1 && month <= 12) || !rows?.length) continue;
    const offset = (month - current + 12) % 12;
    if (offset > 2) continue;
    const key = `${month < current ? year + 1 : year}-${String(month).padStart(2, '0')}`;
    const counts = new Map();
    for (const row of rows) for (const d of dayKeys(row)) counts.set(Number(d.slice(1)), (counts.get(Number(d.slice(1))) ?? 0) + 1);
    const length = new Date(Date.UTC(Number(key.slice(0, 4)), month, 0)).getUTCDate();
    const sundays = Array.from({ length }, (_, i) => i + 1)
      .filter((day) => weekday(`${key}-${String(day).padStart(2, '0')}`) === 0);
    if (!sundays.every((day) => (counts.get(day) ?? 0) > rows.length / 2)) continue;
    const holidays = new Set([...counts].filter(([, n]) => n >= Math.min(HOLIDAY_MIN_ROWS, rows.length)).map(([day]) => day));
    months.set(key, { rows, holidays, lastDay: `${key}-${String(length).padStart(2, '0')}` });
  }
  return months;
}

const STOPWORDS = new Set(('carrefour express market eess cepsa calle avenida avda plaza pza carretera ctra paseo ronda '
  + 'del las los por con bcn vlc iii').split(' '));
const tokens = (value) => new Set(clean(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOPWORDS.has(t)));
const overlap = (a, b) => [...a].filter((t) => b.has(t)).length;
const dayCodes = (row) => dayKeys(row).sort().map((d) => `${d}=${clean(row[d]).toUpperCase()}`).join();

/**
 * Fila del calendario de cada tienda en un mes. Primero las que coinciden en
 * los dos códigos; las que coinciden en uno solo necesitan además parecido de
 * nombre, ser la mejor candidata y no estar ya asignadas.
 * `stores` → [{ id, format, name, codsa, codat, tcm }]
 */
export function matchCalendar(stores, rows) {
  const matches = new Map();
  const claimed = new Set();
  const compatible = (store) => rows.filter((row) => CALENDAR_TYPES[store.format]?.includes(clean(row.tipo)));
  const pending = [];
  for (const store of stores) {
    const exact = compatible(store).filter((row) => store.codsa && store.codat
      && code(row.sap) === store.codsa && code(row.atica) === store.codat);
    if (exact.length && new Set(exact.map(dayCodes)).size === 1) {
      matches.set(store.id, exact[0]);
      for (const row of exact) claimed.add(row);
    } else if (!exact.length) pending.push(store);
  }
  const wanted = new Map();
  for (const store of pending) {
    const name = tokens(store.name);
    const scored = compatible(store)
      .filter((row) => !claimed.has(row) && ((store.codsa && code(row.sap) === store.codsa)
        || (store.codat && code(row.atica) === store.codat) || (store.tcm && code(row.idtridion) === store.tcm)))
      .map((row) => ({ row, score: overlap(name, tokens(row.nombre)) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
    if (!scored.length) continue;
    if (scored[1] && scored[1].score === scored[0].score && dayCodes(scored[1].row) !== dayCodes(scored[0].row)) continue;
    const { row } = scored[0];
    if (!wanted.has(row)) wanted.set(row, []);
    wanted.get(row).push(store);
  }
  for (const [row, list] of wanted) if (list.length === 1) matches.set(list[0].id, row);
  return matches;
}

const CALENDAR_CODES = { C: 'C', X: 'C', AF: 'FA', A: 'FA', M: 'FM', 'M/D': 'FM' };

/** Filas de `store_hours` de una tienda desde `today` hasta el fin del calendario. */
export function buildStoreHours({ externalId, hoursText, calendar, matched, today, syncedAt }) {
  const week = parseWeekdayHours(hoursText.weekdays);
  const holidays = parseHolidayHours(hoursText.holidays);
  const rows = [];
  const issues = [];
  const horizon = [...calendar.values()].map((m) => m.lastDay).sort().at(-1);
  if (!horizon) return { rows, issues };
  const base = { chain: CHAIN, external_id: externalId, source_date: today, synced_at: syncedAt };
  const add = (date, status, hours, specialCode) => rows.push({
    ...base,
    date,
    status,
    opens: hours?.opens ?? null,
    closes: hours?.closes ?? null,
    opens_2: hours?.opens_2 ?? null,
    closes_2: hours?.closes_2 ?? null,
    special_code: specialCode,
  });
  for (let date = today; date <= horizon; date = addDays(date, 1)) {
    if (week.opening && !(week.opening.date && date >= week.opening.date)) continue;
    const month = calendar.get(date.slice(0, 7));
    const row = matched.get(date.slice(0, 7));
    const day = Number(date.slice(8));
    const sunday = weekday(date) === 0;
    const raw = row?.[`d${day}`];
    if (raw !== undefined) {
      const special = CALENDAR_CODES[clean(raw).toUpperCase()];
      if (!special) {
        if (clean(raw)) issues.push(`codigo:${date}:${raw}`);
        continue;
      }
      let hours = null;
      if (special === 'FA') hours = sunday ? holidays.sunday : holidays.holiday;
      if (special === 'FM') hours = holidays.half;
      if (isNoted(holidays.noted, date)) hours = null;
      add(date, special === 'C' ? 'closed' : 'open', hours, special);
      continue;
    }
    // Sin dato en el calendario. Un domingo, o un posible festivo de una tienda
    // sin calendario ese mes, queda sin fila.
    if (sunday || !month) continue;
    if (!row && (month.holidays.has(day) || NATIONAL_HOLIDAYS.has(date.slice(5)))) continue;
    if (week.closed || isNoted(week.noted, date)) continue;
    add(date, 'open', week.week[weekday(date)], null);
  }
  return { rows, issues };
}

export function buildDirectory(xml, calendarText, { today, syncedAt }) {
  const markers = parseLocations(xml)
    .filter((m) => FORMATS[clean(m.category)] && !/^AD/i.test(clean(m.postal)));
  const ids = externalIds(markers);
  const calendar = parseCalendar(calendarText, today);
  const stores = [];
  const keys = [];
  const issues = [];
  let rejected = 0;
  const seen = new Set();
  markers.forEach((raw, index) => {
    const store = normalizeStore(raw, ids[index], today, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      issues.push(`rechazada:${clean(raw.name)}`);
      return;
    }
    seen.add(store.external_id);
    stores.push(store);
    keys.push({ id: store.external_id, format: store.format, name: store.name, codsa: code(raw.codsa), codat: code(raw.codat), tcm: code(raw.tcm) });
  });
  for (const store of misplaced(stores)) {
    store.published = false;
    issues.push(`ubicacion:${store.external_id} ${store.name} (${store.postal_code})`);
  }
  const monthly = new Map([...calendar].map(([key, month]) => [key, matchCalendar(keys, month.rows)]));
  const hours = [];
  for (const store of stores) {
    const matched = new Map([...monthly].filter(([, m]) => m.has(store.external_id)).map(([key, m]) => [key, m.get(store.external_id)]));
    const result = buildStoreHours({
      externalId: store.external_id, hoursText: store.hours_text, calendar, matched, today, syncedAt,
    });
    hours.push(...result.rows);
    issues.push(...result.issues.map((issue) => `${store.external_id} ${issue}`));
  }
  const coverage = Object.fromEntries([...monthly].map(([key, m]) => [key, m.size]));
  return { sourceDate: today, stores, hours, issues, rejected, coverage };
}

// Evita que una respuesta incompleta o un calendario antiguo pisen el directorio.
export function assertDirectory(directory, { minStores = 1500, previousCount = 0 } = {}) {
  const { sourceDate, stores, hours, rejected, coverage } = directory;
  const published = stores.filter((s) => s.published);
  if (published.length < minStores) throw new Error(`solo ${published.length} tiendas (minimo ${minStores})`);
  if (rejected > stores.length * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (published.length < required) throw new Error(`${published.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (stores.length - published.length > stores.length * 0.03) throw new Error(`${stores.length - published.length} tiendas no publicables`);
  const month = sourceDate.slice(0, 7);
  if (!(month in coverage)) throw new Error(`calendario de festivos sin el mes ${month}`);
  if (coverage[month] < stores.length * 0.75) throw new Error(`solo ${coverage[month]} tiendas con calendario en ${month}`);
  const withHours = new Set(hours.map((row) => row.external_id));
  if (withHours.size < published.length * 0.9) throw new Error(`solo ${withHours.size} tiendas con algun dia generado`);
  const timed = new Set(hours.filter((row) => row.opens).map((row) => row.external_id));
  if (timed.size < published.length * 0.85) throw new Error(`solo ${timed.size} tiendas con horas legibles`);
}
