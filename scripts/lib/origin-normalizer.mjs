// Normaliza el texto libre de origen (Mercadona, en castellano; Ametller Origen, en
// catalán y con comarcas) a país(es) y región.
//
// El texto original se conserva siempre; esto solo añade dos campos estructurados:
//   · countries: códigos ISO 3166-1 alfa-2, en el orden en que aparecen en el texto.
//   · region:    nombre de región/provincia/localidad cuando se indica y es inequívoco.
//
// Reglas (ver docs/auditoria-origen-productos-2026-12-02.md):
//   · Un país solo se asigna si el texto lo nombra, o si nombra un lugar de España
//     (provincia, comunidad, isla, denominación de origen española o una localidad
//     de la tabla curada). Nunca se infiere por marca, EAN, proveedor o nombre.
//   · «UE», «EU», zonas de pesca, manantiales sin lugar y valores basura no producen país.
//   · Varios países en el mismo texto se devuelven todos (mezclas y listas).
//   · La región es única: si el texto cita varias del mismo nivel, queda en null.
//
// Los valores no reconocidos devuelven { countries: [], region: null }: el sync los
// lista para ampliar las tablas, pero nunca se adivinan.

/** Quita acentos, pasa a minúsculas y deja solo letras, números y espacios. */
export function normalizeOriginText(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

/* ───────────────────────────── Países ───────────────────────────── */
// [código, ...alias normalizados]. Castellano, catalán y variantes vistas en los datos.
export const COUNTRY_ALIASES = [
  ['ES', 'espana', 'espanya'],
  ['AD', 'andorra'], ['AL', 'albania'], ['AM', 'armenia'], ['AT', 'austria'],
  ['BE', 'belgica'], ['BG', 'bulgaria'], ['BA', 'bosnia'], ['BY', 'bielorrusia', 'bielorussia'],
  ['CH', 'suiza', 'suissa'], ['CY', 'chipre', 'xipre'], ['CZ', 'republica checa', 'rep checa', 'chequia', 'republica txeca', 'txequia'],
  ['DE', 'alemania', 'alemanya', 'germany'], ['DK', 'dinamarca'], ['EE', 'estonia'], ['FI', 'finlandia'],
  ['FR', 'francia', 'francesa', 'franca', 'france'], ['GB', 'reino unido', 'gran bretana', 'regne unit', 'united kingdom'], ['GR', 'grecia'],
  ['HR', 'croacia'], ['HU', 'hungria', 'hongria'], ['IE', 'irlanda'], ['IS', 'islandia'],
  ['IT', 'italia'], ['LT', 'lituania'], ['LU', 'luxemburgo', 'luxemburg'], ['LV', 'letonia'],
  ['MD', 'moldavia'], ['MK', 'macedonia del norte', 'macedonia del nord'], ['MT', 'malta'], ['NL', 'paises bajos', 'holanda', 'paisos baixos'],
  ['NO', 'noruega'], ['PL', 'polonia'], ['PT', 'portugal'], ['RO', 'rumania', 'romania'],
  ['RS', 'serbia'], ['RU', 'rusia', 'russia'], ['SE', 'suecia'], ['SI', 'eslovenia'],
  ['SK', 'eslovaquia'], ['UA', 'ucrania', 'ucraina'], ['TR', 'turquia'],
  ['AR', 'argentina'], ['BO', 'bolivia'], ['BR', 'brasil'], ['CA', 'canada'],
  ['CL', 'chile', 'xile'], ['CO', 'colombia'], ['CR', 'costa rica'], ['CU', 'cuba'],
  ['DO', 'republica dominicana'], ['EC', 'ecuador', 'equador'], ['GT', 'guatemala'],
  ['HN', 'honduras', 'hondures'], ['MX', 'mexico', 'mexic'], ['NI', 'nicaragua'], ['PA', 'panama'],
  ['PE', 'peru'], ['PY', 'paraguay', 'paraguai'], ['SV', 'el salvador'], ['US', 'estados unidos', 'eeuu', 'ee uu', 'eua', 'usa', 'estats units'],
  ['UY', 'uruguay', 'uruguai'], ['VE', 'venezuela', 'venecuela'],
  ['AU', 'australia'], ['NZ', 'nueva zelanda', 'nova zelanda'],
  ['BD', 'bangladesh'], ['CN', 'china', 'xina'], ['HK', 'hong kong'], ['ID', 'indonesia'],
  ['IL', 'israel'], ['IN', 'india'], ['IR', 'iran'], ['JP', 'japon', 'japo'], ['KH', 'camboya', 'cambodja'],
  ['KR', 'corea del sur', 'corea del sud'], ['LK', 'sri lanka', 'ceylan'], ['MY', 'malasia', 'malaisia'],
  ['PH', 'filipinas', 'filipines', 'phillipines'], ['PK', 'pakistan'], ['TH', 'tailandia', 'thailandia'],
  ['TW', 'taiwan'], ['VN', 'vietnam', 'viet nam'],
  ['DZ', 'argelia', 'algeria'], ['CI', 'costa de marfil', 'costa d ivori'], ['CV', 'cabo verde', 'cap verd'], ['EG', 'egipto', 'egipte'],
  ['ET', 'etiopia'], ['GH', 'ghana'], ['KE', 'kenia', 'kenya'], ['MA', 'marruecos', 'marroc'],
  ['MR', 'mauritania'], ['NA', 'namibia'], ['SN', 'senegal'], ['TN', 'tunez', 'tunis', 'tunisia'],
  ['ZA', 'sudafrica', 'sud africa'],
  ['BF', 'burkina faso'],
  ['CF', 'republica centroafricana', 'republica centreafricana'],
  ['JO', 'jordania'], ['MW', 'malawi', 'malaui'], ['UG', 'uganda'],
  ['GE', 'georgia'], ['GL', 'groenlandia'], ['JM', 'jamaica'], ['MG', 'madagascar'],
  ['NG', 'nigeria'], ['RE', 'reunion'],
];

/* ───────────── Geografía española y localidades curadas ───────────── */
// rank: 3 provincia/isla · 2 comarca/localidad · 1 comunidad autónoma.
const prov = (region, ...aliases) => ({ country: 'ES', region, rank: 3, aliases });
const ccaa = (region, ...aliases) => ({ country: 'ES', region, rank: 1, aliases });
const place = (country, region, ...aliases) => ({ country, region, rank: 2, aliases });

export const PLACES = [
  // Provincias e islas
  prov('A Coruña', 'a coruna', 'la coruna', 'coruna', 'la corunya', 'corunya'),
  prov('Álava', 'alava', 'araba'),
  prov('Albacete', 'albacete'),
  prov('Alicante', 'alicante', 'alacant'),
  prov('Almería', 'almeria'),
  prov('Asturias', 'asturias'),
  prov('Ávila', 'avila'),
  prov('Badajoz', 'badajoz'),
  prov('Barcelona', 'barcelona'),
  prov('Burgos', 'burgos'),
  prov('Cáceres', 'caceres'),
  prov('Cádiz', 'cadiz'),
  prov('Cantabria', 'cantabria'),
  prov('Castellón', 'castellon', 'castello'),
  prov('Ciudad Real', 'ciudad real'),
  prov('Córdoba', 'cordoba', 'cordova'),
  prov('Cuenca', 'cuenca'),
  prov('Girona', 'girona', 'gerona'),
  prov('Granada', 'granada'),
  prov('Guadalajara', 'guadalajara'),
  prov('Gipuzkoa', 'gipuzkoa', 'guipuzcoa', 'guipuscoa'),
  prov('Huelva', 'huelva'),
  prov('Huesca', 'huesca'),
  prov('Jaén', 'jaen'),
  prov('La Rioja', 'la rioja', 'rioja'),
  prov('León', 'leon', 'lleo'),
  prov('Lleida', 'lleida', 'lerida'),
  prov('Lugo', 'lugo'),
  prov('Madrid', 'madrid'),
  prov('Málaga', 'malaga'),
  prov('Murcia', 'murcia'),
  prov('Navarra', 'navarra'),
  prov('Ourense', 'ourense', 'orense'),
  prov('Palencia', 'palencia'),
  prov('Pontevedra', 'pontevedra'),
  prov('Salamanca', 'salamanca'),
  prov('Santa Cruz de Tenerife', 'santa cruz de tenerife'),
  prov('Tenerife', 'tenerife'),
  prov('Las Palmas', 'las palmas', 'les palmes'),
  prov('Segovia', 'segovia'),
  prov('Sevilla', 'sevilla', 'sevillla'),
  prov('Soria', 'soria'),
  prov('Tarragona', 'tarragona'),
  prov('Teruel', 'teruel', 'terol'),
  prov('Toledo', 'toledo'),
  prov('Valencia', 'valencia'),
  prov('Valladolid', 'valladolid'),
  prov('Bizkaia', 'bizkaia', 'vizcaya', 'biscaia'),
  prov('Zamora', 'zamora'),
  prov('Zaragoza', 'zaragoza', 'saragossa'),
  prov('Ceuta', 'ceuta'),
  prov('Melilla', 'melilla'),
  prov('Mallorca', 'mallorca'),
  prov('Menorca', 'menorca'),
  prov('Ibiza', 'ibiza', 'eivissa'),
  // Comunidades autónomas
  ccaa('Andalucía', 'andalucia'),
  ccaa('Aragón', 'aragon'),
  ccaa('Illes Balears', 'islas baleares', 'illes balears', 'baleares'),
  ccaa('Canarias', 'islas canarias', 'canarias'),
  ccaa('Castilla y León', 'castilla y leon'),
  ccaa('Castilla-La Mancha', 'castilla la mancha', 'castella la manxa', 'la mancha'),
  ccaa('Cataluña', 'cataluna', 'catalunya'),
  ccaa('Comunitat Valenciana', 'comunitat valenciana', 'comunidad valenciana'),
  ccaa('Extremadura', 'extremadura'),
  ccaa('Galicia', 'galicia'),
  ccaa('País Vasco', 'pais vasco', 'pais basc', 'euskadi'),
  // Reino Unido: naciones
  place('GB', 'Escocia', 'escocia'),
  place('GB', 'Inglaterra', 'inglaterra', 'anglaterra'),
  place('GB', 'Gales', 'gales'),
  // Comarcas y localidades que aparecen hoy en los datos (tabla curada)
  place('ES', 'Sierra de Segura', 'sierra de segura'),
  place('ES', 'Sierra de Gredos', 'sierra de gredos'),
  place('ES', 'Sierra de Albarracín', 'sierra de albarracin'),
  place('ES', 'Cornisa Cantábrica', 'cornisa cantabrica'),
  place('ES', 'Girona', 'ribes de freser', 'caldes de malavella'),
  place('ES', 'Alicante', 'jijona', 'petrer'),
  place('ES', 'Castellón', 'benicarlo'),
  place('ES', 'Valencia', 'beniganim'),
  place('FR', 'La Reunión', 'isla de la reunion'),
  place('FR', 'Sains Richaumont', 'sains richaumont'),
  place('NL', 'Nunspeet', 'nunspeet'),
  place('DE', 'Chemnitz', 'chemnitz'),
  place('PT', 'Vagos', 'vagos'),
  place('IT', 'Manerbio', 'manerbio'),
  { country: 'ES', region: 'Cuenca', rank: 3, aliases: ['conca'], wholeText: true },
  // Solo el texto completo: «Tierra de Castilla y León» es otra comunidad.
  { country: 'ES', region: 'Castilla-La Mancha', rank: 1, aliases: ['tierra de castilla'], wholeText: true },
  // Comarcas y macizos de Catalunya (Ametller Origen declara el origen a este nivel)
  ...[
    'Alt Camp', 'Alt Empordà', 'Alt Penedès', 'Alta Ribagorça', 'Anoia', 'Bages', 'Baix Camp',
    'Baix Ebre', 'Baix Empordà', 'Baix Llobregat', 'Barcelonès', 'Berguedà', 'Conca de Barberà',
    'Garraf', 'Garrotxa', 'Gironès', 'Maresme', 'Moianès', 'Montseny', 'Montsià', 'Noguera',
    'Osona', 'Penedès', 'Pla de l\u2019Estany', 'Ribera d\u2019Ebre', 'Ripollès',
    'Tarragonès', 'Terra Alta', 'Urgell', 'Vallès Occidental', 'Vallès Oriental',
  ].map((name) => place('ES', name, normalizeOriginText(name))),
  place('ES', 'Navarra', 'tudela'),
  place('ES', 'La Selva', 'selva'),
  // Denominaciones de origen/IGP españolas → comunidad (null si abarcan varias)
  ...[
    ['Aragón', 'campo de borja', 'somontano', 'pago ayles', 'carinena'],
    ['La Rioja', 'calificada rioja', 'd o rioja', 'd o c rioja', 'do rioja', 'doc rioja', 'denominacion de origen rioja'],
    ['Castilla y León', 'rueda', 'ribera del duero', 'cigales', 'do toro', 'dop toro'],
    ['Castilla-La Mancha', 'valdepenas', 'almansa', 'queso manchego'],
    ['Comunitat Valenciana', 'utiel requena'],
    ['Cataluña', 'priorat', 'montsant', 'costers del segre', 'corpinnat', 'do penedes', 'do emporda',
      'do terra alta', 'do conca de barbera'],
    ['País Vasco', 'getariako txakolina'],
    ['Galicia', 'do ribeiro', 'dop ribeiro', 'ribeira sacra', 'rias baixas', 'monterrei', 'queso tetilla', 'arzua ulloa'],
    ['Andalucía', 'jerez xeres sherry', 'sanlucar de barrameda', 'montilla moriles', 'trevelez'],
    ['Cantabria', 'nata de cantabria', 'sobao pasiego'],
    ['Menorca', 'mahon menorca'],
    ['Mallorca', 'sobrasada de mallorca'],
    ['Extremadura', 'pimenton de la vera'],
    [null, 'jumilla', 'd o cava', 'do cava', 'dop cava', 'd o p idiazabal', 'idiazabal'],
  ].map(([region, ...aliases]) => ({ country: 'ES', region, rank: 1, aliases })),
];

const PRODUCER_STATEMENT = /(^| )(producido|fabricado|elaborado|envasado|distribuido|importado) por( |$)/;
const ES_NATIONAL =/(^| )origen( de [a-z ]+?)? nacional( |$)/;

function compile() {
  const entries = [];
  for (const [code, ...aliases] of COUNTRY_ALIASES) {
    for (const alias of aliases) entries.push({ alias, kind: 'country', country: code });
  }
  for (const p of PLACES) {
    for (const alias of p.aliases) {
      entries.push({ alias, kind: 'place', country: p.country, region: p.region, rank: p.rank, wholeText: p.wholeText });
    }
  }
  // Más largo primero: «castilla la mancha» antes que «la mancha», «costa rica» antes que «costa».
  entries.sort((a, b) => b.alias.length - a.alias.length);
  return entries.map((e) => ({ ...e, re: new RegExp(e.wholeText ? `^()${e.alias}$` : `(^| )${e.alias}( |$)`) }));
}
const ENTRIES = compile();

/**
 * @param {string|null|undefined} text Texto original del origen.
 * @returns {{ countries: string[], region: string|null }}
 */
export function normalizeOrigin(text) {
  let rest = normalizeOriginText(text);
  if (!rest) return { countries: [], region: null };
  // «Producido por: <empresa y dirección>» declara al fabricante, no el origen.
  if (PRODUCER_STATEMENT.test(rest)) return { countries: [], region: null };

  const found = []; // { index, country, region?, rank? }
  const claim = (index, length, item) => {
    found.push({ index, ...item });
    rest = rest.slice(0, index) + ' '.repeat(length) + rest.slice(index + length);
  };

  const national = ES_NATIONAL.exec(rest);
  if (national) claim(national.index, national[0].length, { country: 'ES' });

  for (const entry of ENTRIES) {
    for (;;) {
      const m = entry.re.exec(rest);
      if (!m) break;
      const index = m.index + m[1].length;
      claim(index, entry.alias.length, {
        country: entry.country, region: entry.kind === 'place' ? entry.region : undefined, rank: entry.rank,
      });
    }
  }
  if (!found.length) return { countries: [], region: null };

  found.sort((a, b) => a.index - b.index);
  const countries = [...new Set(found.map((f) => f.country))];

  // Región: el nivel más específico (provincia > comarca/localidad > comunidad); si hay
  // varias regiones distintas en el mismo nivel, el texto es ambiguo y no se elige.
  let region = null;
  for (const rank of [3, 2, 1]) {
    const regions = [...new Set(found.filter((f) => f.rank === rank && f.region).map((f) => f.region))];
    if (regions.length === 1) { region = regions[0]; break; }
    if (regions.length > 1) break;
  }
  return { countries, region };
}

/** Columnas `origin_countries` / `origin_region` para un texto de origen (null si no hay dato). */
export function originColumns(text) {
  const { countries, region } = normalizeOrigin(text);
  return {
    origin_countries: countries.length ? countries : null,
    origin_region: region,
  };
}

/** Quita los restos de HTML que arrastran algunos textos («Producto de España <div id=»). */
export const cleanOriginText = (value) => String(value ?? '')
  .replace(/<[^<>]*>?/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * bonÀrea une dos campos: «<origen>. <país>». Cuando el origen ya nombra solo países
 * extranjeros, el «España» final no describe el producto (Tabasco: «EE.UU. España»).
 * Tampoco cuenta dónde se tuesta o envasa si el país de origen va aparte, y con varios
 * países no se asigna región.
 */
export function bonareaOriginColumns(text) {
  let clean = cleanOriginText(text);
  if (/pa[ií]s de origen/i.test(clean)) clean = clean.replace(/\b(tostado y )?envasado en [^.]*\.?/i, '');
  const head = clean.replace(/\.\s*(españa|espanya)\.?$/i, '');
  let columns = originColumns(clean);
  if (head !== clean) {
    const own = originColumns(head);
    if (own.origin_countries && !own.origin_countries.includes('ES')) columns = own;
  }
  return columns.origin_countries?.length > 1 ? { ...columns, origin_region: null } : columns;
}

/**
 * Aldi no tiene campo de origen: lo declara en una línea «Origen: …» de la descripción.
 * Las menciones dentro de una frase («proteínas de origen vegetal») no cuentan.
 */
export function aldiOriginText(description) {
  const match = String(description ?? '').match(/^[ \t]*(?:pa[ií]s de )?origen[ \t]*:(.+)$/im);
  return match?.[1].trim() || null;
}

/** Sin línea «Origen:», el sello «Origen nacional» o «Carne nacional» de Aldi indica España. */
export function aldiOriginColumns(origin, assets) {
  const national = !origin && Array.isArray(assets)
    && assets.some((asset) => /01_(A_Origen|B_Carne)_nacional/.test(asset?.url ?? ''));
  return national ? { origin_countries: ['ES'], origin_region: null } : originColumns(origin);
}

// Carrefour: bodegas, denominaciones y localidades que solo aparecen en su catálogo. Se miran
// cuando las tablas comunes no reconocen nada, para no cambiar el resultado de otros súpers.
const CARREFOUR_EXTRAS = [
  [/^(724|espanol)$/, 'ES', null],
  [/^cze$/, 'CZ', null],
  [/^it$/, 'IT', null],
  [/(^| )ribera (de )?duero( |$)/, 'ES', 'Castilla y León'],
  [/(^| )d o toro( |$)/, 'ES', 'Castilla y León'],
  [/(^| )bierzo( |$)/, 'ES', 'Castilla y León'],
  [/^vino tierra de castilla$/, 'ES', 'Castilla-La Mancha'],
  [/(^| )(brandy|vinagre) de jerez( |$)/, 'ES', 'Andalucía'],
  [/(^| )san lucar de barrameda( |$)/, 'ES', 'Andalucía'],
  [/^(el )?puerto de santa maria$|^11403$/, 'ES', 'Cádiz'],
  [/^jabugo$/, 'ES', 'Huelva'],
  [/(^| )estepa( |$)/, 'ES', 'Sevilla'],
  [/(^| )sierra magina( |$)/, 'ES', 'Jaén'],
  [/(^| )d o ribeiro( |$)/, 'ES', 'Galicia'],
  [/(^| )les garrigues( |$)/, 'ES', 'Cataluña'],
  [/(^| )salchichon de vic( |$)/, 'ES', 'Barcelona'],
  [/(^| )chinchon( |$)/, 'ES', 'Madrid'],
  [/(^| )pacharan navarro( |$)/, 'ES', 'Navarra'],
  [/^(valbuena de duero|medina del campo)$|^pedrosa del rey( |$)/, 'ES', 'Valladolid'],
  [/^san vicente de la sonsierra$/, 'ES', 'La Rioja'],
  [/^do ribera$/, 'ES', null],
  [/^(champagne|reims|epernay)$|^igp sud ouest$/, 'FR', null],
  [/^treviso$|(^| )(di modena|di bologna)( |$)/, 'IT', null],
  [/^londres$/, 'GB', null],
  [/^riga$/, 'LV', null],
  [/^wolfenbuttel$/, 'DE', null],
];

/** Carrefour: texto «País de origen / Procedencia» de la ficha, con sus variantes propias. */
export function carrefourOriginColumns(text) {
  const clean = cleanOriginText(text)
    // La zona de pesca no es un país ni un lugar («FAO 27 … Golfo de Vizcaya»).
    .replace(/\b(zona de captura|FAO)\b.*$/i, '')
    .replace(/\bcastila( y)? le[oó]n\b/i, 'Castilla y León')
    .replace(/\bterual\b/i, 'Teruel');
  // Guadalajara de México, no la provincia.
  if (/\bjalisco\b/i.test(clean)) return { origin_countries: ['MX'], origin_region: null };
  const columns = originColumns(clean);
  if (columns.origin_countries) return columns;
  const value = normalizeOriginText(clean);
  const extra = CARREFOUR_EXTRAS.find(([re]) => re.test(value));
  return extra ? { origin_countries: [extra[1]], origin_region: extra[2] } : columns;
}

// Textos de Sorli (fruta y verdura) que las tablas comunes no reconocen.
const SORLI_EXTRAS = [
  [/^eapana$/, 'ES', null], // errata de «España»
  [/^rep dominicana$/, 'DO', null],
  [/^viladecans$/, 'ES', 'Barcelona'],
  [/^chipiona$/, 'ES', 'Cádiz'],
];

export function sorliOriginColumns(text) {
  const clean = cleanOriginText(text);
  const columns = originColumns(clean);
  if (columns.origin_countries) return columns;
  const value = normalizeOriginText(clean);
  const extra = SORLI_EXTRAS.find(([re]) => re.test(value));
  return extra ? { origin_countries: [extra[1]], origin_region: extra[2] } : columns;
}
