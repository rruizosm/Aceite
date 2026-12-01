// Convierte el buscador oficial de establecimientos de Bonpreu i Esclat a las
// tablas comunes `stores` / `store_hours`. Funciones puras, sin red.
//
// Origen (leído el 2026-11-27, ver README-bonpreu-directory-sync.md):
//   - Listado: `var establimentsJson = [...]` incrustado en el buscador.
//   - Horarios: HTML de cada ficha; una lista de días corrientes (7-8 fechas,
//     puede empezar en la víspera) y «Horaris excepcionals» (domingos y festivos).
import { provinceFromPostalCode } from './lidl-directory.mjs';
import { addDays } from './mercadona-stores.mjs';

// Clave de la cadena en la app y en el catálogo; en la web la ruta es «bonpreu».
export const CHAIN = 'esclat';
export const SITE = 'https://www.bonpreuesclat.cat';
export const SOURCE_URL = `${SITE}/ca/cercador-d-establiments`;

// Solo supermercados: fuera minimercats, recogida online, gasolineras,
// puntos de energía y Orangutan (sin ficha propia).
export const FORMATS = {
  ESCLAT: { format: 'esclat', brand: 'Esclat' },
  BONPREU: { format: 'bonpreu', brand: 'Bonpreu' },
  BONPREU_RAPID: { format: 'bonpreu_rapid', brand: 'Bonpreu Ràpid' },
};

// Sección publicada (en minúsculas y sin acentos) → etiqueta común.
const SERVICES = {
  'fruita i verdura': 'fruta_y_verdura',
  'taulell de carn': 'carniceria',
  'carn madurada': 'carne_madurada',
  'taulell de xarcuteria i formatgeria': 'charcuteria_y_queseria',
  'taulell de peix': 'pescaderia',
  'forn de peix': 'horno_de_pescado',
  'peix de costa': 'pescado_de_costa',
  'viver de marisc': 'vivero_de_marisco',
  'taulell de fleca': 'panaderia',
  'fruita tallada': 'fruta_cortada',
  pizzes: 'pizzas',
  sushi: 'sushi',
  rostisseria: 'asador',
  bonprofit: 'bonprofit',
  parafarmacia: 'parafarmacia',
  'seccio mascotes': 'mascotas',
  'petits electrodomestics': 'pequenos_electrodomesticos',
  'parament de la llar': 'menaje_del_hogar',
  basar: 'bazar',
  textil: 'textil',
  'espai jardi': 'jardin',
  'zona de jocs': 'zona_de_juegos',
  'zona entrega a domicili': 'entrega_a_domicilio',
  'punt de recollida online': 'click_collect',
  electrolinera: 'e_charger',
};

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const plain = (value) => clean(value).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** «Seu d'Urgell, la» → «La Seu d'Urgell». */
export function municipality(raw) {
  const value = clean(raw);
  const match = /^(.+), (el|la|els|les|l')$/i.exec(value);
  if (!match) return value;
  const article = match[2].charAt(0).toUpperCase() + match[2].slice(1).toLowerCase();
  return article.endsWith("'") ? `${article}${match[1]}` : `${article} ${match[1]}`;
}

/** Extrae el listado incrustado en la página del buscador. */
export function parseLocator(html) {
  const match = /var establimentsJson\s*=\s*(\[.*\])\s*;?[ \t]*\r?$/m.exec(html);
  if (!match) throw new Error('el buscador ya no incluye establimentsJson');
  const list = JSON.parse(match[1]);
  if (!Array.isArray(list) || !list.length) throw new Error('establimentsJson vacio');
  return list;
}

export const isSupermarket = (raw) => Object.hasOwn(FORMATS, raw?.ensenya);

export function normalizeStore(raw, sourceDate, syncedAt) {
  const format = FORMATS[raw?.ensenya];
  const id = clean(raw?.codi);
  const address = clean(raw?.direccio);
  const postalCode = clean(raw?.codiPostal);
  const city = municipality(raw?.poblacio);
  const page = clean(raw?.page);
  const latitude = Number(raw?.latitud);
  const longitude = Number(raw?.longitud);
  if (!format || !/^\d+$/.test(id) || !address || !/^\d{5}$/.test(postalCode) || !city || !/^\/[^/?#\s]+$/.test(page)) return null;
  const province = provinceFromPostalCode(postalCode);
  // Península: Cataluña y alrededores; descarta las coordenadas a cero.
  if (!province || !(latitude > 39 && latitude < 43.5 && longitude > -2 && longitude < 4)) return null;
  const phone = clean(raw.telefon).replace(/\D/g, '');
  const sections = clean(raw.seccions).split(',').map(plain).filter(Boolean);
  const services = [...new Set(sections.map((section) => SERVICES[section]).filter(Boolean))].sort();
  return {
    chain: CHAIN,
    external_id: id,
    country: 'ES',
    // `descripcio` es un nombre interno («HI 1001 Vilafranca P»): no se usa.
    name: `${format.brand} ${city}`,
    format: format.format,
    address,
    postal_code: postalCode,
    city,
    province,
    latitude,
    longitude,
    phone: /^\d{9}$/.test(phone) ? phone : null,
    has_parking: raw.parking === 1 ? true : raw.parking === 0 ? false : null,
    // No publica «listo para comer», fecha de apertura ni estado.
    has_ready_meals: null,
    opened_on: null,
    services: services.length ? services : null,
    store_url: `${SITE}/ca${page}`,
    published: true,
    retired_at: null,
    source_url: SOURCE_URL,
    source_date: sourceDate,
    synced_at: syncedAt,
  };
}

/** Secciones publicadas que todavía no tienen etiqueta. */
export const unknownSections = (list) => [...new Set(list.filter(isSupermarket)
  .flatMap((raw) => clean(raw.seccions).split(',').map(plain))
  .filter((section) => section && !SERVICES[section]))].sort();

const ITEM = /<div class=['"]horari2['"]>([^<]*)<\/div>\s*<div class=['"]horari1['"]>[^<]*<\/div>\s*<div class=['"]horari3['"]>([^<]*)<\/div>/g;

const items = (html) => [...html.matchAll(ITEM)].map((match) => [clean(match[1]), clean(match[2])]);

function isoDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

/** «Tancat» → []; «09:00-14:00 16:00-21:00» → dos tramos; otra cosa → null. */
export function parseRanges(value) {
  const text = clean(value);
  if (/^tancat$/i.test(text)) return [];
  const pattern = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g;
  const ranges = [...text.matchAll(pattern)];
  if (!ranges.length || ranges.length > 2 || text.replace(pattern, '').replace(/(\s|,|\/|\bi\b)/g, '')) return null;
  const time = (h, m) => (Number(h) < 24 && Number(m) < 60 ? `${h.padStart(2, '0')}:${m}` : null);
  const parsed = ranges.map((r) => ({ opens: time(r[1], r[2]), closes: time(r[3], r[4]) }));
  if (parsed.some((r) => !r.opens || !r.closes || r.closes <= r.opens)) return null;
  return parsed.sort((a, b) => a.opens.localeCompare(b.opens));
}

/**
 * Filas desde `sourceDate`. Lo que figura en «Horaris excepcionals» manda y
 * queda marcado como especial. Una fecha que no aparece no tiene fila.
 */
export function buildStoreHours(html, externalId, sourceDate, syncedAt) {
  const issues = [];
  const start = html.indexOf('horarisNormal');
  // Una ficha sin horario no trae la lista: no es un cambio de formato.
  if (start < 0) return { rows: [], issues };
  const [regular, ...rest] = html.slice(start).split(/Horaris excepcionals/);
  const days = new Map();
  for (const [list, special] of [[items(regular), false], [items(rest.join('')), true]]) {
    for (const [rawDate, value] of list) {
      const date = isoDate(rawDate);
      const ranges = parseRanges(value);
      if (!date || !ranges) {
        issues.push(`horario:${rawDate} ${value}`.slice(0, 120));
        continue;
      }
      if (date < sourceDate) continue;
      const sunday = new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
      days.set(date, {
        chain: CHAIN,
        external_id: externalId,
        date,
        status: ranges.length ? 'open' : 'closed',
        opens: ranges[0]?.opens ?? null,
        closes: ranges[0]?.closes ?? null,
        opens_2: ranges[1]?.opens ?? null,
        closes_2: ranges[1]?.closes ?? null,
        special_code: special ? (sunday ? 'SUNDAY_SPECIFIC_DAY' : 'HOLIDAY') : null,
        source_date: sourceDate,
        synced_at: syncedAt,
      });
    }
  }
  return { rows: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), issues };
}

/** `pages`: Map external_id → HTML de la ficha (ausente si no se pudo leer). */
export function buildDirectory(list, pages, { sourceDate, syncedAt }) {
  const stores = [];
  const hours = [];
  const issues = [];
  const read = [];
  let rejected = 0;
  const seen = new Set();
  for (const raw of list.filter(isSupermarket)) {
    const store = normalizeStore(raw, sourceDate, syncedAt);
    if (!store || seen.has(store.external_id)) {
      rejected += 1;
      continue;
    }
    seen.add(store.external_id);
    stores.push(store);
    const html = pages.get(store.external_id);
    if (html === undefined) {
      issues.push(`${store.external_id} ficha:no leida`);
      continue;
    }
    read.push(store.external_id);
    const result = buildStoreHours(html, store.external_id, sourceDate, syncedAt);
    hours.push(...result.rows);
    issues.push(...result.issues.map((issue) => `${store.external_id} ${issue}`));
  }
  return { sourceDate, stores, hours, issues, rejected, read };
}

export function summarize({ stores, hours }) {
  const count = (values) => values.reduce((acc, value) => ({ ...acc, [value]: (acc[value] ?? 0) + 1 }), {});
  const dated = new Set(hours.map((row) => row.external_id));
  return {
    formatos: count(stores.map((store) => store.format)),
    motivos: count(hours.map((row) => row.special_code).filter(Boolean)),
    sinHorario: stores.filter((store) => !dated.has(store.external_id)).map((store) => `${store.external_id} ${store.name}`),
    diasPartidos: hours.filter((row) => row.opens_2).length,
    ultimaFecha: hours.reduce((max, row) => (row.date > max ? row.date : max), ''),
  };
}

// Evita que una web cambiada o a medias pise el directorio.
export function assertDirectory(directory, { minStores = 200, previousCount = 0 } = {}) {
  const { sourceDate, stores, hours, issues, rejected } = directory;
  if (stores.length < minStores) throw new Error(`solo ${stores.length} tiendas (minimo ${minStores})`);
  if (rejected > stores.length * 0.01) throw new Error(`${rejected} tiendas rechazadas`);
  const required = Math.ceil(previousCount * 0.98);
  if (stores.length < required) throw new Error(`${stores.length} tiendas frente a ${previousCount} publicadas (minimo ${required})`);
  if (issues.length > stores.length * 0.02) {
    throw new Error(`${issues.length} horarios sin interpretar, p. ej. ${issues.slice(0, 3).join('; ')}`);
  }
  for (const date of [sourceDate, addDays(sourceDate, 1)]) {
    const covered = new Set(hours.filter((row) => row.date === date).map((row) => row.external_id)).size;
    if (covered < stores.length * 0.97) {
      throw new Error(`solo ${covered} de ${stores.length} tiendas con horario del ${date}`);
    }
  }
}
