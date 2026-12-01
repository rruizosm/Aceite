import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDirectory, buildDirectory, cityName, closure, parseMap, parsePage, parsePhone, parseRanges, parseSpecial,
  splitAddress,
} from './consum-stores.mjs';

const TODAY = '2026-11-28';
const SYNCED = '2026-11-28T19:00:00.000Z';
const WEEK = ['Sábado', 'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes']
  .map((day) => `${day}: ${day === 'Domingo' ? 'Cerrado' : '09:00-21:30'}`);
const entry = (over = {}) => ({
  id: '782116', url: 'https://www.consum.es/supermercados/alaquas/', name: 'ALAQUÀS', latitude: 39.456282,
  longitude: -0.462027, phone: '96 150 38 54', services: ['Parking', 'Transporte', 'Panadería'], ...over,
});
const page = (over = {}) => ({
  address: 'Antonia Mª Oviedo, 12, 46970, ALAQUÀS, VALENCIA', locality: 'ALAQUÀS', format: 'consum', notice: '',
  week: WEEK, special: 'Abierto: 27/12/2026: 09:00-14:30 Cerrado: 08/12/2026 25/12/2026', ...over,
});
const build = (...items) => buildDirectory(items, { today: TODAY, syncedAt: SYNCED });
const one = (over, entryOver) => build({ entry: entry(entryOver), page: page(over), postal: null });
const dayOf = (directory, date) => directory.hours.find((h) => h.date === date);

test('mapa: ID, coordenadas, teléfono y servicios', () => {
  const description = '<a href="https://www.consum.es/supermercados/alaquas/">A</a><a href="tel:96 150 38 54">x</a>'
    + '<div class="supermarket-services"> <img alt="Parking" src="p.svg"> <img alt="Bodega" src="b.svg"> </div>';
  const [store] = parseMap([{ settings: { geofield_google_map: { m: { data: { features: [{
    geometry: { coordinates: [-0.46, 39.45] }, properties: { entity_id: '7', tooltip: 'L&#039;ELIANA', description },
  }] } } } } }]);
  assert.deepEqual(
    [store.id, store.name, store.latitude, store.phone, store.services],
    ['7', "L'ELIANA", 39.45, '96 150 38 54', ['Parking', 'Bodega']],
  );
  assert.throws(() => parseMap([]));
});

test('ficha: dirección, aviso, semana y horario especial', () => {
  const html = `<article class="node node--type-centro"><img alt="Charter" src="c.jpg">
    <div class="div-direccion"> C. Murgis, 42 </div>
    <div class="div-status"><p class="temporarily_closed" style="color:red;">Cerrado temporalmente desde el 23/11/2026 hasta el 01/12/2026.</p></div>
    <div id="horarios_centro" class="div-horario"><p class='day'>Sábado: 09:00-21:30</p></br><b>Horario especial:</b></br> Cerrado: </br> 25/12/2026 </div>
    <div class="div-global-servicios">
    <script type="application/ld+json">{"@graph":[{"@type":"Store","address":{"addressLocality":"El Ejido"}}]}</script>`;
  assert.deepEqual(parsePage(html), {
    address: 'C. Murgis, 42', locality: 'El Ejido', format: 'charter',
    notice: 'Cerrado temporalmente desde el 23/11/2026 hasta el 01/12/2026.',
    week: ['Sábado: 09:00-21:30'], special: 'Cerrado: 25/12/2026',
  });
  assert.equal(parsePage('<html>404</html>'), null);
});

test('dirección: con código postal, sin él y con el cero perdido', () => {
  assert.deepEqual(splitAddress('Sant Antoni, 26, 46614, FAVARA, VALENCIA'), { street: 'Sant Antoni, 26', postalCode: '46614', city: 'FAVARA' });
  assert.deepEqual(splitAddress('Av. Blasco Ibáñez, 19, 46970 Alaquàs, Valencia, España').city, 'Alaquàs');
  assert.equal(splitAddress("Calle Juventud, 79, 8904, L'Hospitalet de Llobregat, Barcelona").postalCode, '08904');
  assert.deepEqual(splitAddress('Passeig del Canal, 30'), { street: 'Passeig del Canal, 30', postalCode: null, city: null });
  assert.equal(splitAddress('Ctra. Nacional, 1200').postalCode, null);
});

test('localidades y teléfonos', () => {
  assert.equal(cityName('ALCORA (L\')'), "L'Alcora");
  assert.equal(cityName('SAN VICENTE DEL RASPEIG/SANT VICENT DEL RASPEIG'), 'San Vicente del Raspeig/Sant Vicent del Raspeig');
  assert.equal(cityName('ELCHE/ELX'), 'Elche/Elx');
  assert.equal(cityName('RIBA-ROJA DE TÚRIA'), 'Riba-Roja de Túria');
  assert.equal(cityName("Muro d'Alcoi"), "Muro d'Alcoi");
  assert.equal(parsePhone('96 150 38 54'), '961503854');
  assert.equal(parsePhone('608 07 00 52'), null);
  assert.equal(parsePhone('93 02 52 08'), null);
});

test('tramos y horario especial', () => {
  assert.equal(parseRanges('08:30-14:00 y 17:30-21:00').opens_2, '17:30');
  assert.equal(parseRanges('00:00-23:59').closes, '24:00');
  assert.equal(parseRanges('9:00-21:00').opens, '09:00');
  assert.equal(parseRanges('Consultar'), null);
  assert.equal(parseSpecial('Cerrado: 25/12/2026 Obras').bad.length, 1);
  assert.equal(parseSpecial('Abierto: 08/12/2026 Cerrado: 25/12/2026').dates.get('2026-12-08'), null);
});

test('tienda: datos publicados', () => {
  const [store] = one().stores;
  assert.deepEqual(
    [store.external_id, store.format, store.address, store.city, store.province, store.phone, store.has_parking, store.status],
    ['782116', 'consum', 'Antonia Mª Oviedo, 12', 'Alaquàs', 'VALÈNCIA/VALENCIA', '961503854', true, 'open'],
  );
  assert.deepEqual(store.services, ['entrega_a_domicilio', 'panaderia']);
});

test('horarios: semana, fecha especial y festivo nacional no citado', () => {
  const directory = one();
  assert.equal(directory.horizon, '2026-12-27');
  assert.deepEqual([dayOf(directory, '2026-11-30').opens, dayOf(directory, '2026-11-30').special_code], ['09:00', null]);
  assert.deepEqual([dayOf(directory, '2026-11-29').status, dayOf(directory, '2026-11-29').special_code], ['closed', null]);
  assert.deepEqual([dayOf(directory, '2026-12-08').status, dayOf(directory, '2026-12-08').special_code], ['closed', 'C']);
  assert.deepEqual([dayOf(directory, '2026-12-27').closes, dayOf(directory, '2026-12-27').special_code], ['14:30', 'FA']);
  const plain = build(
    { entry: entry(), page: page(), postal: null },
    { entry: entry({ id: '2' }), page: page({ special: '' }), postal: null },
  );
  assert.equal(plain.hours.find((h) => h.external_id === '2' && h.date === '2026-12-08'), undefined);
  assert.equal(plain.hours.find((h) => h.external_id === '2' && h.date === '2026-12-07').status, 'open');
});

test('cierre temporal: manda sobre la semana y las fechas especiales', () => {
  const notice = 'Cerrado temporalmente desde el 16/11/2026 hasta el 08/12/2026.';
  const directory = one({ notice });
  assert.equal(directory.stores[0].status, 'temp_closed');
  assert.equal(dayOf(directory, '2026-12-08').special_code, 'TEMPORARY_CLOSING');
  assert.equal(dayOf(directory, '2026-12-09').status, 'open');
  assert.equal(closure('Cerrado temporalmente desde el 01/12/2026 hasta el 03/12/2026.', TODAY).status, 'to_be_temp_closed');
  assert.equal(closure('Cerrado temporalmente desde el 01/11/2026 hasta el 03/11/2026.', TODAY).status, 'open');
});

test('aviso o texto ilegible: no se inventan horarios', () => {
  const notice = one({ notice: 'Cerrado por obras.' });
  assert.deepEqual([notice.stores[0].status, notice.hours.length, notice.unreadable], ['temp_closed', 0, 1]);
  const week = one({ week: WEEK.map((line) => line.replace('Lunes: 09:00-21:30', 'Lunes: consultar')) });
  assert.equal(dayOf(week, '2026-11-30'), undefined);
  assert.ok(week.issues.includes('782116 semana:Lunes: consultar'));
});

test('código postal: el de fuera completa la ficha; sin él se conserva lo guardado', () => {
  const without = page({ address: 'Passeig del Canal, 30', locality: 'Amposta' });
  const found = build({ entry: entry({ latitude: 40.71, longitude: 0.58 }), page: without, postal: { postalCode: '43870' } });
  assert.deepEqual([found.stores[0].postal_code, found.stores[0].province], ['43870', 'TARRAGONA']);
  const missing = build({ entry: entry(), page: without, postal: null });
  assert.deepEqual([missing.stores.length, missing.failed], [0, ['782116']]);
});

test('comprobaciones: bloquean lecturas incompletas y calendario agotado', () => {
  const directory = one();
  assert.doesNotThrow(() => assertDirectory(directory, { minStores: 1 }));
  assert.throws(() => assertDirectory(directory, { minStores: 2 }));
  assert.throws(() => assertDirectory(directory, { minStores: 1, previousCount: 5 }));
  assert.throws(() => assertDirectory({ ...directory, horizon: '2026-11-01' }, { minStores: 1 }));
  assert.throws(() => assertDirectory({ ...directory, failed: ['9'] }, { minStores: 1 }));
});
