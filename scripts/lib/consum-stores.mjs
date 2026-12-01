// Lectura del localizador oficial de tiendas Consum y Charter. Funciones puras,
// sin red. Formato y reglas: scripts/README-consum-stores-sync.md.
//
//   - get-map-list: una entrada por tienda con ID, coordenadas, teléfono y
//     servicios.
//   - Ficha /supermercados/<slug>/: dirección con código postal (a veces falta),
//     cierre temporal, semana genérica y «Horario especial» por fechas.
//
// Consum no publica un horario por fecha: las filas de `store_hours` se generan
// con el cierre temporal, las fechas especiales y la semana, por ese orden. Ante
// un texto que no se entiende, el día queda sin fila.
import { addDays, misplaced } from './carrefour-stores.mjs';
import { cleanCity } from './dia-stores.mjs';

export { addDays };

export const CHAIN = 'consum';
export const SOURCE_URL = 'https://www.consum.es/supermercados/';
export const MAP_URL = 'https://www.consum.es/get-map-list/block_otros_supermercados_consum/';

const PROVINCES = ('ARABA/ÁLAVA;ALBACETE;ALACANT/ALICANTE;ALMERÍA;ÁVILA;BADAJOZ;ILLES BALEARS;BARCELONA;BURGOS;CÁCERES;'
  + 'CÁDIZ;CASTELLÓ/CASTELLÓN;CIUDAD REAL;CÓRDOBA;A CORUÑA;CUENCA;GIRONA;GRANADA;GUADALAJARA;GIPUZKOA;HUELVA;HUESCA;'
  + 'JAÉN;LEÓN;LLEIDA;LA RIOJA;LUGO;MADRID;MÁLAGA;MURCIA;NAVARRA;OURENSE;ASTURIAS;PALENCIA;LAS PALMAS;PONTEVEDRA;'
  + 'SALAMANCA;SANTA CRUZ DE TENERIFE;CANTABRIA;SEGOVIA;SEVILLA;SORIA;TARRAGONA;TERUEL;TOLEDO;VALÈNCIA/VALENCIA;'
  + 'VALLADOLID;BIZKAIA;ZAMORA;ZARAGOZA;CEUTA;MELILLA').split(';');

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

export const decode = (value) => String(value ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
  if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? all;
  return String.fromCodePoint(Number(code[1].toLowerCase() === 'x' ? `0${code.slice(1)}` : code.slice(1)));
});

/** HTML → texto en una línea. */
const text = (html) => decode(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function isoDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

// ── Mapa ─────────────────────────────────────────────────────────────────────

/** Respuesta AJAX del mapa → una entrada por tienda. */
export function parseMap(data) {
  const maps = Array.isArray(data)
    ? data.flatMap((command) => Object.values(command?.settings?.geofield_google_map ?? {}))
    : [];
  const features = maps.flatMap((map) => map?.data?.features ?? []);
  if (!features.length) throw new Error('el mapa no trae tiendas');
  return features.map((feature) => {
    const { properties = {}, geometry = {} } = feature;
    const html = String(properties.description ?? '');
    const href = /href="((?:https:\/\/www\.consum\.es)?\/supermercados\/[^"]+)"/.exec(html)?.[1];
    const services = /class="supermarket-services">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    return {
      id: String(properties.entity_id ?? '').trim(),
      url: href ? new URL(decode(href), SOURCE_URL).href : null,
      name: text(properties.tooltip),
      longitude: Number(geometry.coordinates?.[0]),
      latitude: Number(geometry.coordinates?.[1]),
      phone: decode(/href="tel:([^"]*)"/.exec(html)?.[1] ?? ''),
      services: [...services.matchAll(/alt="([^"]*)"/g)].map((m) => text(m[1])),
    };
  });
}

// ── Ficha ────────────────────────────────────────────────────────────────────

function linkedData(html) {
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(json);
      const store = (data['@graph'] ?? [data]).find((item) => item?.['@type'] === 'Store');
      if (store) return store;
    } catch { /* otro bloque */ }
  }
  return null;
}

/** Partes de la ficha que interesan, o null si la página no es la de una tienda. */
export function parsePage(html) {
  const page = String(html);
  const start = page.indexOf('node--type-centro');
  const end = page.indexOf('div-global-servicios', start);
  if (start < 0 || end < 0) return null;
  const block = page.slice(start, end);
  const address = /class="div-direccion">([\s\S]*?)<\/div>/.exec(block)?.[1];
  const hoursStart = block.indexOf('id="horarios_centro"');
  if (address === undefined || hoursStart < 0) return null;
  const hours = block.slice(hoursStart, block.indexOf('</div>', hoursStart));
  const [, special = ''] = hours.split(/Horario especial:/);
  const locality = linkedData(page)?.address?.addressLocality;
  const banner = /<img alt="(Consum|Charter)"/i.exec(block)?.[1];
  return {
    address: text(address),
    locality: text(Array.isArray(locality) ? locality.join(', ') : locality),
    format: banner?.toLowerCase() ?? null,
    notice: text(/class="temporarily_closed"[^>]*>([\s\S]*?)<\/p>/.exec(block)?.[1]),
    week: [...hours.matchAll(/<p class=['"]day['"]>([\s\S]*?)<\/p>/g)].map((m) => text(m[1])),
    special: text(special),
  };
}

/**
 * «Calle, 12, 46970, CIUDAD, PROVINCIA» → calle, código postal y ciudad. Sin
 * código postal, la línea entera es la calle.
 */
export function splitAddress(line) {
  const value = String(line ?? '').replace(/\s+/g, ' ').trim();
  // Cuatro cifras solo son un código postal sin el cero si detrás viene la ciudad.
  const match = /^(.*?),\s*(\d{5}(?=\s|,|$)|[1-9]\d{3}(?=\s*,\s*\D))\s*,?\s*(.*)$/.exec(value);
  if (!match) return { street: value.replace(/[,\s]+$/, ''), postalCode: null, city: null };
  return {
    street: match[1].trim(),
    postalCode: match[2].padStart(5, '0'),
    city: match[3].split(',')[0].trim() || null,
  };
}

const LOWER = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'i', 'les', 'els', 'dels', 'd', 'l']);

/** Pone en tipo título una localidad escrita en mayúsculas; el resto no se toca. */
export function cityName(value) {
  const city = cleanCity(value);
  if (!city || city !== city.toLocaleUpperCase('es')) return city;
  return city.toLocaleLowerCase('es').replace(/\p{L}+/gu, (word, index, all) => {
    // Tras «/», «(» o al principio empieza un nombre: los artículos van en mayúscula.
    const starts = index === 0 || /[/(]\s*$/.test(all.slice(0, index));
    return !starts && LOWER.has(word) ? word : word.charAt(0).toLocaleUpperCase('es') + word.slice(1);
  });
}

/** Solo fijos: un móvil puede ser el personal de quien lleva la tienda. */
export function parsePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '').replace(/^34(?=\d{9}$)/, '');
  return /^[89]\d{8}$/.test(digits) ? digits : null;
}

const SERVICE_TAGS = {
  Transporte: 'entrega_a_domicilio',
  'Compra Online': 'compra_online',
  Carnicería: 'carniceria',
  Charcutería: 'charcuteria',
  Pescadería: 'pescaderia',
  Perfumería: 'perfumeria',
  Bodega: 'bodega',
  Frutería: 'fruta_y_verdura',
  Panadería: 'panaderia',
  Gasolinera: 'gasolinera',
  'Recarga coche': 'puntos_de_recarga_de_coches_electricos',
};

/** El aparcamiento va en `has_parking`; sin icono no se sabe si lo hay. */
export function services(names) {
  const tags = [];
  const unknown = [];
  let parking = null;
  for (const name of names) {
    if (name === 'Parking') parking = true;
    else if (SERVICE_TAGS[name]) tags.push(SERVICE_TAGS[name]);
    else if (name) unknown.push(name);
  }
  return { tags: tags.length ? [...new Set(tags)].sort() : null, parking, unknown };
}

// ── Cierres temporales y horarios ────────────────────────────────────────────

const OPEN = { status: 'open', from: null, to: null };

/** Aviso de la ficha → estado; null si el aviso no se entiende. */
export function closure(notice, today) {
  if (!notice) return OPEN;
  const match = /^Cerrado temporalmente desde el (\d{2}\/\d{2}\/\d{4}) hasta el (\d{2}\/\d{2}\/\d{4})\.?$/i.exec(notice);
  const from = match && isoDate(match[1]);
  const to = match && isoDate(match[2]);
  if (!from || !to || from > to) return null;
  if (to < today) return OPEN;
  return { status: from <= today ? 'temp_closed' : 'to_be_temp_closed', from, to };
}

const RANGE = /^(\d{1,2}):([0-5]\d) ?- ?(\d{1,2}):([0-5]\d)$/;

/** «09:00-21:00» o partido «A-B y C-D». Cualquier otra cosa, null. */
export function parseRanges(value) {
  const parts = String(value ?? '').trim().split(/\s+y\s+/).map((part) => RANGE.exec(part));
  if (parts.length > 2 || parts.some((m) => !m || Number(m[1]) > 23 || Number(m[3]) > 24)) return null;
  const [first, second] = parts.map(([, h1, m1, h2, m2]) => {
    const opens = `${h1.padStart(2, '0')}:${m1}`;
    const closes = `${h2.padStart(2, '0')}:${m2}`;
    // «00:00-23:59» es todo el día y un cierre a las «00:00», medianoche.
    return { opens, closes: closes === '00:00' || (opens === '00:00' && closes === '23:59') ? '24:00' : closes };
  });
  return { ...first, opens_2: second?.opens ?? null, closes_2: second?.closes ?? null };
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const CLOSED = { closed: true };

/** Semana genérica: día (0 = domingo) → tramos, CLOSED o el texto ilegible. */
export function parseWeek(lines) {
  const week = new Map();
  const bad = [];
  for (const line of lines) {
    const match = /^([^:]+):\s*(.*)$/.exec(line);
    const day = match ? WEEKDAYS.indexOf(match[1].trim().toLowerCase()) : -1;
    const value = match?.[2].trim() ?? '';
    const hours = /^cerrado$/i.test(value) ? CLOSED : parseRanges(value);
    if (day < 0 || !hours || week.has(day)) bad.push(line);
    else week.set(day, hours);
  }
  return { week, bad };
}

const SPECIAL = /(Abierto|Cerrado):|(\d{2}\/\d{2}\/\d{4})(?::\s*(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}(?:\s+y\s+\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})?))?/g;

/** «Abierto: dd/mm/aaaa: A-B Cerrado: dd/mm/aaaa» → fecha → tramos o CLOSED. */
export function parseSpecial(value) {
  const dates = new Map();
  const bad = [];
  const source = String(value ?? '');
  const leftover = source.replace(SPECIAL, ' ').trim();
  if (leftover) bad.push(leftover);
  let section = null;
  for (const [, heading, day, ranges] of source.matchAll(SPECIAL)) {
    if (heading) {
      section = heading;
      continue;
    }
    const date = isoDate(day);
    const hours = section === 'Cerrado' && !ranges ? CLOSED : section === 'Abierto' && ranges ? parseRanges(ranges) : null;
    if (!date || !hours || dates.has(date)) bad.push(`${section} ${day}`);
    // La fecha queda anotada aunque no se entienda: no vale la semana genérica.
    if (date) dates.set(date, dates.has(date) ? null : hours);
  }
  return { dates, bad };
}

const NATIONAL_HOLIDAYS = new Set(['01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25']);

/** Filas de `store_hours` de una tienda desde `today` hasta `horizon`. */
export function buildStoreHours({ externalId, week, special, state, today, horizon, syncedAt }) {
  const rows = [];
  const base = { chain: CHAIN, external_id: externalId, source_date: today, synced_at: syncedAt };
  const empty = { opens: null, closes: null, opens_2: null, closes_2: null };
  const add = (date, status, hours, specialCode) => rows.push({ ...base, date, status, ...empty, ...hours, special_code: specialCode });
  for (let date = today; horizon && date <= horizon; date = addDays(date, 1)) {
    if (state.from && date >= state.from && date <= state.to) {
      add(date, 'closed', null, 'TEMPORARY_CLOSING');
      continue;
    }
    const isSpecial = special.has(date);
    const day = isSpecial ? special.get(date) : week.get(new Date(`${date}T00:00:00Z`).getUTCDay());
    if (!day) continue;
    // Un festivo nacional que la ficha no cita no se rellena con la semana.
    if (!isSpecial && !day.closed && NATIONAL_HOLIDAYS.has(date.slice(5))) continue;
    if (day.closed) add(date, 'closed', null, isSpecial ? 'C' : null);
    else add(date, 'open', day, isSpecial ? 'FA' : null);
  }
  return rows;
}

// ── Directorio ───────────────────────────────────────────────────────────────

/**
 * `postal` completa lo que la ficha no trae: { postalCode, city } de
 * CartoCiudad o del directorio ya guardado.
 */
export function normalizeStore(entry, page, postal, today, syncedAt) {
  const { street, postalCode: published, city: lineCity } = splitAddress(page.address);
  const postalCode = published ?? postal?.postalCode ?? '';
  const city = cityName(page.locality || lineCity || postal?.city || '');
  const province = PROVINCES[Number(postalCode.slice(0, 2)) - 1];
  const { latitude, longitude } = entry;
  if (!/^\d+$/.test(entry.id) || !street || !city || !/^\d{5}$/.test(postalCode) || !province) return null;
  if (!(latitude > 35 && latitude < 44.5 && longitude > -10 && longitude < 5)) return null;
  const state = closure(page.notice, today) ?? { status: 'temp_closed', from: null, to: null };
  const offer = services(entry.services);
  return {
    chain: CHAIN,
    external_id: entry.id,
    country: 'ES',
    name: entry.name || null,
    format: page.format,
    address: street,
    postal_code: postalCode,
    city,
    province,
    latitude,
    longitude,
    phone: parsePhone(entry.phone),
    has_parking: offer.parking,
    // Consum no publica estos datos.
    has_ready_meals: null,
    opened_on: null,
    services: offer.tags,
    status: state.status,
    status_from: state.from,
    status_to: state.to,
    store_url: entry.url,
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: today,
    synced_at: syncedAt,
  };
}

/** `entries` → [{ entry, page, postal }]; `page` null si la ficha no se leyó. */
export function buildDirectory(entries, { today, syncedAt }) {
  const stores = [];
  const accepted = [];
  const issues = [];
  const failed = [];
  const unreadable = new Set();
  let rejected = 0;
  const seen = new Set();
  for (const { entry, page, postal } of entries) {
    // Sin ficha, o sin el código postal que había que buscar fuera: se conserva
    // lo que ya estuviera guardado.
    if (!page || (!splitAddress(page.address).postalCode && !postal)) {
      failed.push(entry.id);
      continue;
    }
    const store = normalizeStore(entry, page, postal, today, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      issues.push(`${entry.id} rechazada:${page.address} | ${page.locality}`);
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    const { week, bad: badWeek } = parseWeek(page.week);
    const { dates: special, bad: badSpecial } = parseSpecial(page.special);
    const state = closure(page.notice, today);
    const problems = [
      ...badWeek.map((line) => `semana:${line}`),
      ...badSpecial.map((line) => `especial:${line}`),
      ...(week.size < 7 && !badWeek.length ? [`semana:solo ${week.size} dias`] : []),
      ...(state ? [] : [`aviso:${page.notice}`]),
    ];
    if (problems.length) unreadable.add(store.external_id);
    problems.push(...services(entry.services).unknown.map((name) => `servicio:${name}`));
    if (!store.format) problems.push('formato:sin rotulo');
    issues.push(...problems.map((problem) => `${store.external_id} ${problem}`));
    // Con un aviso o un bloque especial ilegible no se sabe qué días valen.
    if (state && !(badSpecial.length && !special.size)) accepted.push({ store, week, special, state });
  }
  for (const store of misplaced(stores)) {
    store.published = false;
    issues.push(`${store.external_id} ubicacion:${store.postal_code} ${store.city}`);
  }
  // El calendario llega hasta la última fecha especial que publique alguna ficha.
  const horizon = accepted.flatMap(({ special }) => [...special.keys()])
    .reduce((max, date) => (date > max ? date : max), '') || null;
  const hours = accepted.flatMap(({ store, week, special, state }) => buildStoreHours({
    externalId: store.external_id, week, special, state, today, horizon, syncedAt,
  }));
  return { sourceDate: today, horizon, stores, hours, issues, rejected, failed, unreadable: unreadable.size };
}

// Evita que una lectura incompleta o un calendario agotado pisen el directorio.
export function assertDirectory(directory, { minStores = 1000, previousCount = 0 } = {}) {
  const { sourceDate, horizon, stores, hours, rejected, failed, unreadable } = directory;
  const published = stores.filter((s) => s.published);
  const total = stores.length + rejected + failed.length;
  if (published.length < minStores) throw new Error(`solo ${published.length} tiendas (minimo ${minStores})`);
  if (failed.length > total * 0.01) throw new Error(`${failed.length} fichas sin leer`);
  if (rejected > total * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  if (unreadable > total * 0.01) throw new Error(`${unreadable} tiendas con horario sin interpretar`);
  const required = Math.ceil(previousCount * 0.98);
  if (published.length < required) throw new Error(`${published.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (stores.length - published.length > stores.length * 0.03) throw new Error(`${stores.length - published.length} tiendas no publicables`);
  if (!horizon || horizon < sourceDate) throw new Error(`calendario de fechas especiales agotado (llega a ${horizon})`);
  const today = hours.filter((row) => row.date === sourceDate);
  if (today.length < published.length * 0.97) throw new Error(`solo ${today.length} tiendas con horario del ${sourceDate}`);
  const closed = stores.filter((s) => s.status === 'temp_closed').length;
  if (closed > stores.length * 0.1) throw new Error(`${closed} tiendas cerradas temporalmente`);
}
