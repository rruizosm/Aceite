// Lectura del buscador oficial de tiendas Dia. Funciones puras, sin red. Formato
// y reglas: scripts/README-dia-stores-sync.md.
//
//   - tiendas.vNNNN.json.gz: una fila por tienda Dia o Clarel, con coordenadas.
//   - buscarInformacionTienda: ficha con dirección, teléfono, horario semanal
//     (`horariosTienda`, 1 = lunes), domingos y festivos (`festivosTienda` +
//     `horariosAperturaFestivo`, vacío = cierra) y cierres temporales.
//
// Dia no publica un horario por fecha: las filas de `store_hours` se generan
// combinando el semanal y las excepciones. Ante un texto que no se entiende, el
// día queda sin fila.
import { addDays, misplaced } from './carrefour-stores.mjs';

export { addDays };

export const CHAIN = 'dia';
export const SOURCE_URL = 'https://www.dia.es/tiendas/buscador-tiendas-folletos';
export const DETAIL_URL = 'https://www.dia.es/tiendas/buscadorTiendas.html?action=buscarInformacionTienda&id=';

const PROVINCES = ('ARABA/ÁLAVA;ALBACETE;ALACANT/ALICANTE;ALMERÍA;ÁVILA;BADAJOZ;ILLES BALEARS;BARCELONA;BURGOS;CÁCERES;'
  + 'CÁDIZ;CASTELLÓ/CASTELLÓN;CIUDAD REAL;CÓRDOBA;A CORUÑA;CUENCA;GIRONA;GRANADA;GUADALAJARA;GIPUZKOA;HUELVA;HUESCA;'
  + 'JAÉN;LEÓN;LLEIDA;LA RIOJA;LUGO;MADRID;MÁLAGA;MURCIA;NAVARRA;OURENSE;ASTURIAS;PALENCIA;LAS PALMAS;PONTEVEDRA;'
  + 'SALAMANCA;SANTA CRUZ DE TENERIFE;CANTABRIA;SEGOVIA;SEVILLA;SORIA;TARRAGONA;TERUEL;TOLEDO;VALÈNCIA/VALENCIA;'
  + 'VALLADOLID;BIZKAIA;ZAMORA;ZARAGOZA;CEUTA;MELILLA').split(';');

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

function isoDate(year, month, day) {
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

// ── Lista de tiendas ─────────────────────────────────────────────────────────

/** Dirección del fichero de tiendas (cambia de versión) en la página del buscador. */
export function parseListUrl(html) {
  const input = /<input[^>]*\bid=["']gz["'][^>]*>/i.exec(String(html))?.[0];
  const url = input && /\bvalue=["']([^"']+)["']/i.exec(input)?.[1];
  if (!url?.startsWith('https://www.dia.es/')) throw new Error('buscador sin la direccion del fichero de tiendas');
  return url;
}

/** Solo tiendas Dia (`tipoTienda` 0); el fichero también trae Clarel. */
export function parseList(data) {
  if (!Array.isArray(data)) throw new Error('el fichero de tiendas no es una lista');
  return data.filter((row) => row?.tipoTienda === 0);
}

// ── Textos ───────────────────────────────────────────────────────────────────

const NATIONAL_HOLIDAYS = new Set(['01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25']);

// La ficha corta la localidad a 25 caracteres. Nombre recibido → nombre completo.
const CITY_FIXES = new Map(Object.entries({
  'Villajoyosa/Vila Joiosa (': 'Villajoyosa/La Vila Joiosa',
  'Palacios y Villafranca (L': 'Los Palacios y Villafranca',
  'Castellón de la Plana/Cas': 'Castellón de la Plana/Castelló de la Plana',
  'Almunia de Doña Godina (L': 'La Almunia de Doña Godina',
  'San Lorenzo de El Escoria': 'San Lorenzo de El Escorial',
  'Santa Margarida de Montbu': 'Santa Margarida de Montbui',
  'San Martín de Valdeiglesi': 'San Martín de Valdeiglesias',
  'San Vicente del Raspeig/S': 'San Vicente del Raspeig/Sant Vicent del Raspeig',
  'Valencina de la Concepció': 'Valencina de la Concepción',
  'Santo Domingo de la Calza': 'Santo Domingo de la Calzada',
  'Villanueva del Río y Mina': 'Villanueva del Río y Minas',
  'Hospitalet de Llobregat (': "L'Hospitalet de Llobregat",
  'Noáin (Valle de Elorz)/No': 'Noáin (Valle de Elorz)',
  'Villafranca de los Caball': 'Villafranca de los Caballeros',
  'San Sebastián de los Reye': 'San Sebastián de los Reyes',
  'Villanueva de los Castill': 'Villanueva de los Castillejos',
  'Villanueva de los Infante': 'Villanueva de los Infantes',
  'Valle de Trápaga-Trapagar': 'Valle de Trápaga-Trapagaran',
  'Villamanrique de la Conde': 'Villamanrique de la Condesa',
  'Burgo de Osma-Ciudad de O': 'El Burgo de Osma-Ciudad de Osma',
  'VILLANUEVA DE LA CONCEPCI': 'Villanueva de la Concepción',
  'Línea de la Concepción (L': 'La Línea de la Concepción',
  'Santa Maria de Palautorde': 'Santa Maria de Palautordera',
  'Villarcayo de Merindad de': 'Villarcayo de Merindad de Castilla la Vieja',
  'Pontes de García Rodrígue': 'As Pontes de García Rodríguez',
  "Vandellòs i l'Hospitalet": "Vandellòs i l'Hospitalet de l'Infant",
}));

// Fichas que llegan sin localidad: código postal → localidad.
const CITY_BY_POSTAL_CODE = { 18720: 'Torrenueva Costa', 48960: 'Galdakao' };

/** «Nucia (la)» → «La Nucia»; también la forma cortada «… Santa María (El». */
export function cleanCity(value) {
  const text = clean(value);
  if (CITY_FIXES.has(text)) return CITY_FIXES.get(text);
  const match = /^(.+?)\s*\(\s*(el|la|los|las|les|els|l'|a|o|as|os|es|sa|ses)\s*\)?$/i.exec(text);
  if (!match) return text;
  const article = match[2].charAt(0).toUpperCase() + match[2].slice(1).toLowerCase();
  return `${article}${article.endsWith("'") ? '' : ' '}${match[1]}`;
}

/** Sin número, Dia escribe «0», «SN» o «S/N». */
export const cleanAddress = (value) => clean(value).replace(/\s+(?:0|SN|S\/N\.?)$/i, ' S/N');

export function parsePhone(value) {
  const digits = clean(value).replace(/\D/g, '');
  return /^[6-9]\d{8}$/.test(digits) ? digits : null;
}

const tag = (value) => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function services(detail) {
  const tags = (detail.toolTipsPerecederos ?? []).map(tag).filter(Boolean);
  if (detail.servicioDomicilio != null) tags.push('entrega_a_domicilio');
  return tags.length ? [...new Set(tags)].sort() : null;
}

// ── Cierres temporales ───────────────────────────────────────────────────────

/** «31/12/2026» → '2026-12-31'. */
function numericDate(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean(value));
  return match ? isoDate(match[3], match[2], match[1]) : null;
}

/** «21 de octubre» (sin año) → { month, day }. */
function spokenDay(value) {
  const match = /^(\d{1,2}) de ([a-z]+)$/i.exec(clean(value));
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  return month ? { month, day: Number(match[1]) } : null;
}

/**
 * Estado de la tienda. Con `fechaApertura` está cerrada hoy; solo con inicio y
 * fin es un aviso de cierre. Un 31 de diciembre como reapertura es de relleno
 * (Dia lo usa para «sin fecha») y no se guarda.
 */
export function closure(detail, today) {
  const start = spokenDay(detail.inicioCierreTemp);
  const end = spokenDay(detail.finCierreTemp);
  const year = Number(today.slice(0, 4));
  if (clean(detail.fechaApertura)) {
    const reopens = numericDate(detail.fechaApertura);
    let from = start ? isoDate(year, start.month, start.day) : null;
    if (from && from > today) from = isoDate(year - 1, start.month, start.day);
    const to = reopens && !reopens.endsWith('-12-31') && reopens > today ? reopens : null;
    return { status: 'temp_closed', from, to };
  }
  if (!start || !end) return { status: 'open', from: null, to: null };
  // El fin es la primera fecha que no haya pasado; el inicio, la anterior a él.
  let to = isoDate(year, end.month, end.day);
  if (to && to < today) to = isoDate(year + 1, end.month, end.day);
  let from = to && isoDate(Number(to.slice(0, 4)), start.month, start.day);
  if (from && from > to) from = isoDate(Number(to.slice(0, 4)) - 1, start.month, start.day);
  if (!from || !to) return { status: 'open', from: null, to: null };
  return { status: from <= today ? 'temp_closed' : 'to_be_temp_closed', from, to };
}

// ── Horarios ─────────────────────────────────────────────────────────────────

const RANGE = /^(\d{1,2}):([0-5]\d) ?- ?(\d{1,2}):([0-5]\d)$/;

/** «09:00 - 21:00» o partido «A - B | C - D». Cualquier otra cosa, null. */
export function parseRanges(value) {
  const parts = clean(value).split('|').map((part) => RANGE.exec(part.trim()));
  if (parts.length > 2 || parts.some((m) => !m || Number(m[1]) > 23 || Number(m[3]) > 24)) return null;
  const [first, second] = parts.map(([, h1, m1, h2, m2]) => {
    const closes = `${h2.padStart(2, '0')}:${m2}`;
    return { opens: `${h1.padStart(2, '0')}:${m1}`, closes: closes === '00:00' ? '24:00' : closes };
  });
  return { ...first, opens_2: second?.opens ?? null, closes_2: second?.closes ?? null };
}

/** Domingos y festivos de la ficha: fecha → texto del horario ('' = cierra). */
export function holidayMap(detail) {
  const dates = detail.festivosTienda ?? [];
  const hours = detail.horariosAperturaFestivo ?? [];
  if (dates.length !== hours.length) return null;
  return new Map(dates.map((date, index) => [date, clean(hours[index])]));
}

/** Filas de `store_hours` de una tienda desde `today` hasta `horizon`. */
export function buildStoreHours({ externalId, detail, state, today, horizon, syncedAt }) {
  const rows = [];
  const issues = [];
  const holidays = holidayMap(detail);
  if (!holidays) return { rows, issues: ['festivos:longitudes distintas'] };
  const week = detail.horariosTienda ?? {};
  if (!Object.keys(week).length) return { rows, issues: ['semana:vacia'] };
  const base = { chain: CHAIN, external_id: externalId, source_date: today, synced_at: syncedAt };
  const empty = { opens: null, closes: null, opens_2: null, closes_2: null };
  const add = (date, status, hours, specialCode) => rows.push({ ...base, date, status, ...empty, ...hours, special_code: specialCode });
  const bad = new Set();
  for (let date = today; horizon && date <= horizon; date = addDays(date, 1)) {
    const closedNow = state.status === 'temp_closed' && (!state.to || date < state.to);
    const announced = state.status === 'to_be_temp_closed' && date >= state.from && date <= state.to;
    if (closedNow || announced) {
      add(date, 'closed', null, 'TEMPORARY_CLOSING');
      continue;
    }
    const special = holidays.has(date);
    const day = weekday(date) || 7;
    const text = special ? holidays.get(date) : clean(week[day]);
    // Un festivo nacional que la ficha no cita no se rellena con el semanal.
    if (!special && text && NATIONAL_HOLIDAYS.has(date.slice(5))) continue;
    if (!text) {
      // Una excepción vacía es un cierre; un domingo fuera del semanal, también.
      // Un laborable que falta en el semanal no se interpreta.
      if (special) add(date, 'closed', null, 'C');
      else if (day === 7) add(date, 'closed', null, null);
      continue;
    }
    const hours = parseRanges(text);
    if (!hours) { bad.add(text); continue; }
    add(date, 'open', hours, special ? 'FA' : null);
  }
  for (const text of bad) issues.push(`horario:${text}`);
  return { rows, issues };
}

/** Falta algún día de lunes a sábado: la ficha a veces llega incompleta. */
export const incompleteWeek = (detail) => [1, 2, 3, 4, 5, 6].some((day) => !clean(detail.horariosTienda?.[day]));

/**
 * Veces que merece la pena releer una ficha: muchas si falta un laborable y
 * pocas si falta el domingo en una tienda que abre todos los domingos citados
 * (cinco o más), como las que abren cada semana.
 */
export function weekRetries(detail) {
  if (incompleteWeek(detail)) return 15;
  if (clean(detail.horariosTienda?.[7])) return 0;
  const sundays = (detail.festivosTienda ?? [])
    .map((date, index) => [date, clean(detail.horariosAperturaFestivo?.[index])])
    .filter(([date]) => weekday(date) === 0);
  return sundays.length >= 5 && sundays.every(([, hours]) => hours) ? 3 : 0;
}

/** Une el horario semanal de dos lecturas de la misma ficha. */
export const mergeWeek = (detail, other) => ({
  ...detail,
  horariosTienda: { ...other.horariosTienda, ...detail.horariosTienda },
});

// ── Directorio ───────────────────────────────────────────────────────────────

export function normalizeStore(row, detail, today, syncedAt) {
  const externalId = clean(row.codigoTienda);
  const address = cleanAddress(detail.direccionPostal);
  const postalCode = clean(detail.codigoPostal).replace(/^(\d{4})$/, '0$1');
  const city = cleanCity(detail.localidad) || CITY_BY_POSTAL_CODE[postalCode];
  const province = PROVINCES[Number(postalCode.slice(0, 2)) - 1];
  const latitude = Number(row.posicionX);
  const longitude = Number(row.posicionY);
  if (!/^\d+$/.test(externalId) || !address || !city || !/^\d{5}$/.test(postalCode) || !province) return null;
  if (!(latitude > 27 && latitude < 44.5 && longitude > -19 && longitude < 5)) return null;
  const state = closure(detail, today);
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
    phone: parsePhone(detail.telefono),
    // Dia no publica estos datos.
    has_parking: null,
    has_ready_meals: null,
    opened_on: null,
    services: services(detail),
    status: state.status,
    status_from: state.from,
    status_to: state.to,
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: today,
    synced_at: syncedAt,
  };
}

/** `entries` → [{ row, detail }]; `detail` null si la ficha no se pudo leer. */
export function buildDirectory(entries, { today, syncedAt }) {
  const stores = [];
  const accepted = [];
  const issues = [];
  const failed = [];
  let rejected = 0;
  const seen = new Set();
  for (const { row, detail } of entries) {
    if (!detail) {
      failed.push(clean(row.codigoTienda));
      continue;
    }
    const store = normalizeStore(row, detail, today, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      issues.push(`${clean(row.codigoTienda)} rechazada:${clean(detail.codigoPostal)} ${clean(detail.localidad)}`);
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    accepted.push({ store, detail });
  }
  for (const store of misplaced(stores)) {
    store.published = false;
    issues.push(`${store.external_id} ubicacion:${store.postal_code} ${store.city}`);
  }
  // El calendario llega hasta la última fecha especial que publique alguna ficha.
  const horizon = accepted.flatMap(({ detail }) => detail.festivosTienda ?? [])
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .reduce((max, date) => (date > max ? date : max), '') || null;
  const hours = [];
  for (const { store, detail } of accepted) {
    const state = { status: store.status, from: store.status_from, to: store.status_to };
    const result = buildStoreHours({ externalId: store.external_id, detail, state, today, horizon, syncedAt });
    hours.push(...result.rows);
    issues.push(...result.issues.map((issue) => `${store.external_id} ${issue}`));
  }
  return { sourceDate: today, horizon, stores, hours, issues, rejected, failed };
}

// Evita que una lectura incompleta o un calendario agotado pisen el directorio.
export function assertDirectory(directory, { minStores = 2300, previousCount = 0 } = {}) {
  const { sourceDate, horizon, stores, hours, rejected, failed } = directory;
  const published = stores.filter((s) => s.published);
  const total = stores.length + rejected + failed.length;
  if (published.length < minStores) throw new Error(`solo ${published.length} tiendas (minimo ${minStores})`);
  if (failed.length > total * 0.01) throw new Error(`${failed.length} fichas sin leer`);
  if (rejected > total * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (published.length < required) throw new Error(`${published.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (stores.length - published.length > stores.length * 0.03) throw new Error(`${stores.length - published.length} tiendas no publicables`);
  if (!horizon || horizon < sourceDate) throw new Error(`calendario de festivos agotado (llega a ${horizon})`);
  const today = hours.filter((row) => row.date === sourceDate);
  if (today.length < published.length * 0.97) throw new Error(`solo ${today.length} tiendas con horario del ${sourceDate}`);
  const closed = stores.filter((s) => s.status === 'temp_closed').length;
  if (closed > stores.length * 0.1) throw new Error(`${closed} tiendas cerradas temporalmente`);
}
