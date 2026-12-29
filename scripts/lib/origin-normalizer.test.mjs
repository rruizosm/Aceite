import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeOrigin, originColumns, bonareaOriginColumns, cleanOriginText, COUNTRY_ALIASES, PLACES , aldiOriginText, aldiOriginColumns, carrefourOriginColumns } from './origin-normalizer.mjs';

const n = (text) => normalizeOrigin(text);

test('un país explícito, con variantes de formato y prefijos', () => {
  for (const text of ['España', 'ESPAÑA', 'españa', 'Producto de España', 'Origen: España',
    'Origen España', 'Elaborado en España', 'España.', 'Origen de la leche: España.']) {
    assert.deepEqual(n(text), { countries: ['ES'], region: null }, text);
  }
  assert.deepEqual(n('Estados Unidos (los)'), { countries: ['US'], region: null });
  assert.deepEqual(n('Países Bajos (los)'), { countries: ['NL'], region: null });
  assert.deepEqual(n('Holanda'), { countries: ['NL'], region: null });
  assert.deepEqual(n('EEUU'), { countries: ['US'], region: null });
  assert.deepEqual(n('Viet Nam'), { countries: ['VN'], region: null });
  assert.deepEqual(n('Rusia, (la) Federación de'), { countries: ['RU'], region: null });
  assert.deepEqual(n('Origen: nacional.'), { countries: ['ES'], region: null });
});

test('varios países se devuelven todos y en orden', () => {
  assert.deepEqual(n('Namibia y Sudáfrica').countries, ['NA', 'ZA']);
  assert.deepEqual(n('Producto originario de China o Perú').countries, ['CN', 'PE']);
  assert.deepEqual(n('España, Perú y México').countries, ['ES', 'PE', 'MX']);
  assert.deepEqual(n('Portugal, Holanda e Polonia').countries, ['PT', 'NL', 'PL']);
  assert.deepEqual(n('Costa Rica - Elaborado en España').countries, ['CR', 'ES']);
  assert.deepEqual(n('Origen: Ceylan e Indonesia.').countries, ['LK', 'ID']);
  assert.deepEqual(n('España (junio - marzo) y Sudáfrica (abril-mayo). Las fechas pueden variar').countries, ['ES', 'ZA']);
  // Sin duplicados cuando el texto se repite en dos idiomas.
  assert.deepEqual(n('Alubia. Origen: Argentina / Feijo, Origem: Argentina').countries, ['AR']);
});

test('«India» no se confunde con «Indonesia» y «Costa Rica» gana a «Costa»', () => {
  assert.deepEqual(n('Indonesia').countries, ['ID']);
  assert.deepEqual(n('India').countries, ['IN']);
  assert.deepEqual(n('Costa Rica').countries, ['CR']);
});

test('lugares españoles dan país y región', () => {
  assert.deepEqual(n('Valencia, España.'), { countries: ['ES'], region: 'Valencia' });
  assert.deepEqual(n('Navarra, España.'), { countries: ['ES'], region: 'Navarra' });
  assert.deepEqual(n('Carral, A Coruña, España'), { countries: ['ES'], region: 'A Coruña' });
  assert.deepEqual(n('Villanueva de la Jara (Cuenca) ESPAÑA'), { countries: ['ES'], region: 'Cuenca' });
  assert.deepEqual(n('Castilla La Mancha (España)'), { countries: ['ES'], region: 'Castilla-La Mancha' });
  assert.deepEqual(n('Origen Mallorca'), { countries: ['ES'], region: 'Mallorca' });
  assert.deepEqual(n('Puente de Génave, Sierra de Segura. Jaén.'), { countries: ['ES'], region: 'Jaén' });
  assert.deepEqual(n('SEVILLLA'), { countries: ['ES'], region: 'Sevilla' });
  assert.deepEqual(n('Ribes de Freser'), { countries: ['ES'], region: 'Girona' });
});

test('un lugar español sin país explícito infiere España (decisión documentada)', () => {
  assert.deepEqual(n('Córdoba'), { countries: ['ES'], region: 'Córdoba' });
  assert.deepEqual(n('Aragón'), { countries: ['ES'], region: 'Aragón' });
});

test('denominaciones de origen españolas dan España y su comunidad', () => {
  assert.deepEqual(n('D.O. Campo de Borja'), { countries: ['ES'], region: 'Aragón' });
  assert.deepEqual(n('DO Calificada Rioja'), { countries: ['ES'], region: 'La Rioja' });
  assert.deepEqual(n('D.O.P. VALDEPEÑAS'), { countries: ['ES'], region: 'Castilla-La Mancha' });
  assert.deepEqual(n('D.O. Rías Baixas'), { countries: ['ES'], region: 'Galicia' });
  // Abarca varias comunidades: país sí, región no.
  assert.deepEqual(n('D.O. Cava'), { countries: ['ES'], region: null });
});

test('regiones de otros países solo con localidades de la tabla curada', () => {
  assert.deepEqual(n('Nunspeet (Holanda)'), { countries: ['NL'], region: 'Nunspeet' });
  assert.deepEqual(n('Isla de la Reunión, Francia'), { countries: ['FR'], region: 'La Reunión' });
  assert.deepEqual(n('Reino Unido (Escocia)'), { countries: ['GB'], region: 'Escocia' });
  assert.deepEqual(n('Chemnitz'), { countries: ['DE'], region: 'Chemnitz' });
});

test('dos regiones del mismo nivel dejan la región sin decidir', () => {
  const r = n('Manantial Font Vella Sigüenza (Sigüenza - Guadalajara), Manantial Font Vella Sacalm (Sant Hilari Sacalm - Girona)');
  assert.deepEqual(r, { countries: ['ES'], region: null });
});

test('lo que no es un lugar no produce país ni región', () => {
  for (const text of ['EU', 'Fabricado en la UE', 'Origen: Fuera de la UE.',
    'Mezcla de mieles originarias y no originarias de la UE', 'Varietal', 'No', 'xx', '-',
    'Manantial Penyagolosa', 'Fuente de Cuevas', 'Jamón Serrano',
    'FAO 21-27 / 34 / 41-47 / 51-57 / 81-87', 'Zona de Pesca: Atlantico sudeste/ Atlantico Centro-Este',
    'R.E.CLM 96/CR', '', null, undefined]) {
    assert.deepEqual(n(text), { countries: [], region: null }, String(text));
  }
});

test('la dirección del fabricante no es el origen', () => {
  assert.deepEqual(n('PRODUCIDO POR: CIEMME LIQUORI SPA VIA GREGORCIC, 28 GORIZIA ITALIA'),
    { countries: [], region: null });
});

test('originColumns devuelve null cuando no hay dato', () => {
  assert.deepEqual(originColumns('Italia'), { origin_countries: ['IT'], origin_region: null });
  assert.deepEqual(originColumns('EU'), { origin_countries: null, origin_region: null });
  assert.deepEqual(originColumns(null), { origin_countries: null, origin_region: null });
});

test('las tablas no repiten alias ni mezclan países', () => {
  const seen = new Map();
  for (const [code, ...aliases] of COUNTRY_ALIASES) {
    assert.match(code, /^[A-Z]{2}$/);
    for (const alias of aliases) {
      assert.equal(seen.has(alias), false, `alias repetido: ${alias}`);
      seen.set(alias, code);
    }
  }
  for (const place of PLACES) {
    for (const alias of place.aliases) {
      // Un alias de lugar no puede ser también un país.
      assert.equal(COUNTRY_ALIASES.some(([, ...a]) => a.includes(alias)), false, `lugar y país: ${alias}`);
    }
  }
});

test('textos en catalán de Ametller Origen: países, comarcas y denominaciones', () => {
  const cases = {
    ESPANYA: [['ES'], null], FRANÇA: [['FR'], null], 'PAÏSOS BAIXOS': [['NL'], null],
    "ESTATS UNITS D'AMÈRICA": [['US'], null], XINA: [['CN'], null], 'SUD-ÀFRICA': [['ZA'], null],
    'REPÚBLICA CENTREAFRICANA': [['CF'], null], CATALUNYA: [['ES'], 'Cataluña'],
    'ALT PENEDÈS': [['ES'], 'Alt Penedès'], 'DO PENEDÈS': [['ES'], 'Cataluña'],
    SELVA: [['ES'], 'La Selva'], SARAGOSSA: [['ES'], 'Zaragoza'], 'DOC RIOJA': [['ES'], 'La Rioja'],
    CONCA: [['ES'], 'Cuenca'], 'DO CONCA DE BARBERÀ': [['ES'], 'Cataluña'],
    EUROPA: [[], null], 'OCEÀ ATLÀNTIC': [[], null], 'MAR MEDITERRANI': [[], null],
  };
  for (const [text, [countries, region]] of Object.entries(cases)) {
    assert.deepEqual(normalizeOrigin(text), { countries, region }, text);
  }
});

test('«conca» solo es Cuenca cuando es todo el texto', () => {
  assert.deepEqual(normalizeOrigin("Conca de l'Ebre"), { countries: [], region: null });
});

test('variantes en inglés y países vistos en Alcampo y bonÀrea', () => {
  const cases = {
    France: ['FR'], Germany: ['DE'], 'United Kingdom': ['GB'], 'Rep. Checa': ['CZ'], Phillipines: ['PH'],
    Jamaica: ['JM'], Georgia: ['GE'], Nigeria: ['NG'], 'Reunión': ['RE'], Groenlandia: ['GL'], Madagascar: ['MG'],
    'Unión Europea y fuera de la UE': [], 'Atlántico Noreste FAO 27': [], ROMA: [],
  };
  for (const [text, countries] of Object.entries(cases)) {
    assert.deepEqual(normalizeOrigin(text).countries, countries, text);
  }
});

test('bonÀrea: el «España» final no cuenta si el origen ya nombra un país extranjero', () => {
  const countries = (text) => bonareaOriginColumns(text).origin_countries;
  assert.deepEqual(countries('EE.UU. España'), ['US']);
  assert.deepEqual(countries('Francia. España'), ['FR']);
  assert.deepEqual(countries('Paises Bajos. España'), ['NL']);
  assert.deepEqual(countries('Ecuador. España'), ['EC']);
  assert.deepEqual(countries('Italia. Italia'), ['IT']);
  assert.deepEqual(countries('NO Aplica. España'), ['ES']);
  assert.deepEqual(countries('País de origen del café: BRASIL. Tostado y envasado en ESPAÑA.'), ['BR']);
  assert.equal(bonareaOriginColumns('Galicia o Francia').origin_region, null);
  assert.deepEqual(countries('11403. España'), ['ES']);
  assert.deepEqual(bonareaOriginColumns('Castilla y León. España'),
    { origin_countries: ['ES'], origin_region: 'Castilla y León' });
  assert.deepEqual(bonareaOriginColumns('D.O Somontano. España'),
    { origin_countries: ['ES'], origin_region: 'Aragón' });
  assert.deepEqual(bonareaOriginColumns(null), { origin_countries: null, origin_region: null });
});

test('los restos de HTML no forman parte del texto de origen', () => {
  assert.equal(cleanOriginText('Producto de España <div id='), 'Producto de España');
  assert.equal(cleanOriginText('l <div id='), 'l');
  assert.deepEqual(bonareaOriginColumns('España <div id=').origin_countries, ['ES']);
});

test('Aldi: solo la línea «Origen:» de la descripción', () => {
  assert.equal(aldiOriginText('Patatas\nOrigen: Francia\nCategoría: I'), 'Francia');
  assert.equal(aldiOriginText('País de origen: España.\r\nMás texto'), 'España.');
  assert.equal(aldiOriginText('Leche de origen: España en la receta'), null);
  assert.equal(aldiOriginText(null), null);
});

test('Aldi: el sello nacional da España solo si no hay línea «Origen:»', () => {
  const seal = [{ type: 'certificate', url: 'https://x/01_B_Carne_nacional.png' }];
  assert.deepEqual(aldiOriginColumns(null, seal), { origin_countries: ['ES'], origin_region: null });
  assert.deepEqual(aldiOriginColumns('Francia', seal).origin_countries, ['FR']);
  assert.equal(aldiOriginColumns(null, [{ url: 'https://x/07_Sin_gluten.png' }]).origin_countries, null);
});

test('Carrefour: variantes propias, zonas de pesca y homónimos', () => {
  const c = (text) => {
    const { origin_countries: countries, origin_region: region } = carrefourOriginColumns(text);
    return [countries?.join(',') ?? null, region];
  };
  assert.deepEqual(c('724'), ['ES', null]);
  assert.deepEqual(c('CZE'), ['CZ', null]);
  assert.deepEqual(c('D.O.Ribera de Duero-PRODUCTO DE ESP'), ['ES', 'Castilla y León']);
  assert.deepEqual(c('Pedrosa del Rey (D.O. TORO)'), ['ES', 'Castilla y León']);
  assert.deepEqual(c('Castila Leon'), ['ES', 'Castilla y León']);
  assert.deepEqual(c('Guadalajara, Jalisco'), ['MX', null]);
  assert.deepEqual(c('BURKINA FASO, PERÚ'), ['BF,PE', null]);
  assert.deepEqual(c('Zona de captura: FAO 27 - Atlántico (Golfo de Vizcaya)'), [null, null]);
  assert.deepEqual(c('Reims'), ['FR', null]);
  assert.deepEqual(c('Varietal'), [null, null]);
  assert.deepEqual(c('Origen de la carne: UE'), [null, null]);
  assert.deepEqual(c('Región de Murcia - ESPAÑA'), ['ES', 'Murcia']);
});
