import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertDirectory, buildDirectory, buildStoreHours, easter, isHoliday, normalizeStore, parseCoordinates, parseWeek,
} from './sorli-stores.mjs';

const cities = new Map([[1, 'Barcelona']]);
const item = (over = {}, acf = {}) => ({
  title: { rendered: 'DIAGONAL' },
  link: 'https://www.sorli.com/ca/stores/diagonal/',
  storetype: [4],
  ciutat: [1],
  ...over,
  acf: {
    id_sorli: '120', cp: '08037 ', direccio: 'Av. Diagonal, 1', coordenades: '41.397426, 2.183027', telefon: '935 610 322',
    horaris: 'Dilluns a dissabte 9:00 a 21:00<br />\r\n', serveis: ['carn', 'park'], servei_domicili: 'Gratuït', ...acf,
  },
});
const options = { today: '2026-11-30', syncedAt: '2026-11-30T05:00:00Z', days: 28 };
const day = (opens, closes, opens2 = null, closes2 = null) => ({ opens, closes, opens_2: opens2, closes_2: closes2 });

test('horario continuo y domingo', () => {
  const week = parseWeek('De dilluns a dissabte de 8:30 a 21:00<br />\r\nDiumenge: 10:00h a 14:30h<br />\r\n<br />');
  assert.equal(week.size, 7);
  assert.deepEqual(week.get(1), day('08:30', '21:00'));
  assert.deepEqual(week.get(7), day('10:00', '14:30'));
});

test('horario partido, con guion y erratas publicadas', () => {
  const week = parseWeek('Dilluns-Dijous 9:00 a 14:00 i 17:00 a 21:00<br />Divendes 9:00 a 21:00 <br />Dissabte 8:30 a 14.30h i 17:00 21:00');
  assert.deepEqual(week.get(4), day('09:00', '14:00', '17:00', '21:00'));
  assert.deepEqual(week.get(5), day('09:00', '21:00'));
  assert.deepEqual(week.get(6), day('08:30', '14:30', '17:00', '21:00'));
  assert.equal(week.has(7), false);
  assert.deepEqual(parseWeek('Dilluns a divendres 9:00h a 14:00h i de 17:00h a 21:00h').get(3), day('09:00', '14:00', '17:00', '21:00'));
});

test('ignora la panaderia', () => {
  const week = parseWeek('Botiga: Dilluns a Dissabte de 9:00 a 21:00<br />\r\nFleca: Dilluns a Dissabte de 8:00 a 21:00');
  assert.deepEqual(week.get(2), day('09:00', '21:00'));
});

test('un texto no reconocido deja la tienda sin horario', () => {
  for (const text of ['', 'Tancat per obres', 'Dilluns a dissabte 9:00 a 21:00<br />Agost tancat',
    'Dilluns 21:00 a 9:00', 'Dilluns a dimarts 9:00 a 21:00<br />Dimarts 9:00 a 14:00', 'Dissabte a dilluns 9:00 a 21:00']) {
    assert.equal(parseWeek(text), null, text);
  }
});

test('festivos de Cataluña', () => {
  assert.equal(easter(2026), '2026-04-05');
  assert.equal(easter(2027), '2027-03-28');
  for (const date of ['2026-04-03', '2026-04-06', '2026-06-24', '2026-09-11', '2026-12-08', '2026-12-26']) assert.ok(isHoliday(date), date);
  assert.equal(isHoliday('2026-12-07'), false);
});

test('fechas: festivos y domingos de diciembre sin fila, otros domingos cerrados', () => {
  const week = parseWeek('Dilluns a dissabte 9:00 a 21:00');
  const rows = buildStoreHours({ externalId: '1', week, ...options, today: '2026-11-28', days: 12 });
  const byDate = new Map(rows.map((r) => [r.date, r]));
  assert.equal(byDate.get('2026-11-29').status, 'closed');
  assert.equal(byDate.get('2026-11-30').opens, '09:00');
  assert.equal(byDate.has('2026-12-06'), false);
  assert.equal(byDate.has('2026-12-08'), false);
  assert.equal(byDate.get('2026-12-09').status, 'open');
  assert.equal(rows.length, 10);
});

test('coordenadas: formato y limites', () => {
  assert.deepEqual(parseCoordinates('41.50192,2.36153'), { latitude: 41.50192, longitude: 2.36153 });
  assert.equal(parseCoordinates(''), null);
  assert.equal(parseCoordinates('2.36153, 41.50192'), null);
});

test('ficha normalizada', () => {
  const { store } = normalizeStore(item(), cities, options.today, options.syncedAt);
  assert.equal(store.external_id, '120');
  assert.equal(store.postal_code, '08037');
  assert.equal(store.province, 'BARCELONA');
  assert.equal(store.phone, '935610322');
  assert.equal(store.has_parking, true);
  assert.deepEqual(store.services, ['carniceria', 'entrega_a_domicilio']);
  assert.equal(store.published, true);
  assert.equal(normalizeStore(item({}, { serveis: [] }), cities, options.today).store.has_parking, null);
});

test('las correcciones de ubicacion solo valen mientras la ficha no cambie', () => {
  const napols = { id_sorli: '173', direccio: 'Carrer Nàpols, 107', coordenades: '41.394998,2.179732' };
  const normalize = (over) => normalizeStore(item({}, { ...napols, ...over }), cities, options.today);
  assert.equal(normalize().fixed, true);
  assert.equal(normalize().store.latitude, 41.455521);
  assert.equal(normalize({ coordenades: '41.4515, 2.2081' }).store.latitude, 41.4515);
  assert.equal(normalize({ direccio: 'Carrer Nou, 1' }).store.latitude, 41.394998);
  assert.equal(normalize({ id_sorli: '343', direccio: 'Avinguda Puig de Rimila, 14-20', coordenades: '' }).fixed, true);
  assert.equal(normalize({ id_sorli: '343', direccio: 'Carrer Nou, 1', coordenades: '' }).reason, 'coordenadas');
});

test('directorio: solo supermercados, sin coordenadas aparte', () => {
  const directory = buildDirectory([
    item(),
    item({ storetype: [6] }, { id_sorli: '205' }),
    item({}, { id_sorli: '121', coordenades: '' }),
    item({}, { id_sorli: '122', horaris: 'Consultar' }),
    item({}, { id_sorli: '120' }),
  ], cities, options);
  assert.equal(directory.total, 4);
  assert.deepEqual(directory.stores.map((s) => s.external_id), ['120', '122']);
  assert.equal(directory.unlocated.length, 1);
  assert.equal(directory.unparsed.length, 1);
  assert.equal(directory.rejected, 1);
  assert.ok(directory.hours.every((row) => row.external_id === '120'));
});

test('guardarrailes', () => {
  const stores = Array.from({ length: 95 }, () => ({ published: true }));
  const ok = { total: 104, stores, unlocated: Array(8), unparsed: [], rejected: 0 };
  assert.doesNotThrow(() => assertDirectory(ok, { previousCount: 95 }));
  assert.throws(() => assertDirectory({ ...ok, stores: stores.slice(0, 80) }), /minimo/);
  assert.throws(() => assertDirectory({ ...ok, unlocated: Array(20) }), /sin coordenadas/);
  assert.throws(() => assertDirectory({ ...ok, unparsed: Array(10) }), /ilegibles/);
  assert.throws(() => assertDirectory({ ...ok, rejected: 5 }), /rechazadas/);
  assert.throws(() => assertDirectory(ok, { previousCount: 104 }), /publicadas/);
});
