import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDirectory, buildDirectory, localTime, provinceFromPostalCode } from './lidl-directory.mjs';

const sourceDate = '2026-11-27';
const syncedAt = '2026-11-27T05:40:00.000Z';
const day = (date, ranges, reason = '') => ({
  date,
  reason,
  timeRanges: ranges.map(([from, to]) => ({ from: `${date}T${from}:00`, to: `${date}T${to}:00` })),
});

const rawStore = (overrides = {}) => ({
  objectNumber: 'ES05061',
  storeName: 'Interno-Granadilla',
  address: {
    streetName: 'Avda. de la Democracía,', streetNumber: 's/n', zip: '38611',
    city: 'Granadilla de Abona (Tenerife)', state: 'Canarias', latitude: 28.07283, longitude: -16.54942,
  },
  status: { name: 'open', from: null, to: null },
  marketingData: { infoIcons: [{ name: 'parking' }, { name: 'eCharger' }, { name: 'freeWiFi' }] },
  openingHours: {
    timeZone: 'Atlantic/Canary',
    items: [
      day('2026-11-26', [['08:30', '22:00']]),
      day('2026-11-27', [['08:30', '22:00']], 'REGULAR'),
      day('2026-11-28', [['16:00', '21:00'], ['09:00', '14:00']], 'SUNDAY_PERIOD'),
      day('2026-11-29', [], 'HOLIDAY'),
    ],
  },
  ...overrides,
});

const build = (stores) => buildDirectory(stores, { sourceDate, syncedAt });

test('normaliza dirección, municipio, provincia y servicios', () => {
  const [store] = build([rawStore()]).stores;
  assert.equal(store.external_id, 'ES5061');
  assert.equal(store.address, 'Avda. de la Democracía, s/n');
  assert.equal(store.city, 'Granadilla de Abona');
  assert.equal(store.province, 'SANTA CRUZ DE TENERIFE');
  assert.equal(store.has_parking, true);
  assert.deepEqual(store.services, ['e_charger', 'free_wi_fi', 'parking']);
  assert.equal(store.phone, null);
  assert.equal('name' in store, false);
});

test('sin iconos no afirma que falte aparcamiento; sin número queda la calle', () => {
  const raw = rawStore({ marketingData: {} });
  raw.address.streetNumber = null;
  const [store] = build([raw]).stores;
  assert.equal(store.has_parking, null);
  assert.equal(store.services, null);
  assert.equal(store.address, 'Avda. de la Democracía');
});

test('horarios: descarta pasado, ordena el horario partido y marca cierres', () => {
  const { hours, issues } = build([rawStore()]);
  assert.deepEqual(issues, []);
  assert.deepEqual(hours.map((row) => [row.date, row.status, row.opens, row.closes, row.opens_2, row.closes_2, row.special_code]), [
    ['2026-11-27', 'open', '08:30', '22:00', null, null, null],
    ['2026-11-28', 'open', '09:00', '14:00', '16:00', '21:00', 'SUNDAY_PERIOD'],
    ['2026-11-29', 'closed', null, null, null, null, 'HOLIDAY'],
  ]);
});

test('cierre temporal conserva fechas del estado', () => {
  const [store] = build([rawStore({ status: { name: 'temp_closed', from: '2026-10-05', to: '2027-02-18T00:00:00Z' } })]).stores;
  assert.deepEqual([store.status, store.status_from, store.status_to, store.published], ['temp_closed', '2026-10-05', '2027-02-18', true]);
});

test('horas con zona se convierten a la de la tienda', () => {
  assert.equal(localTime('2026-11-27T09:00:00', 'Europe/Madrid'), '09:00');
  assert.equal(localTime('2026-11-27T09:00:00+01:00', 'Europe/Madrid'), '09:00');
  assert.equal(localTime('2026-11-27T08:00:00Z', 'Europe/Madrid'), '09:00');
  assert.equal(localTime('2026-11-27T24:00:00', 'Europe/Madrid'), '23:59');
  assert.equal(localTime('09:00', 'Europe/Madrid'), null);
});

test('provincias por código postal', () => {
  assert.equal(provinceFromPostalCode('01001'), 'ARABA/ÁLAVA');
  assert.equal(provinceFromPostalCode('28013'), 'MADRID');
  assert.equal(provinceFromPostalCode('52001'), 'MELILLA');
  assert.equal(provinceFromPostalCode('53001'), null);
});

test('guardarraíles: respuesta sin horarios o incompleta', () => {
  const directory = build([rawStore()]);
  assert.doesNotThrow(() => assertDirectory(directory, { minStores: 1 }));
  assert.throws(() => assertDirectory(directory, { minStores: 700 }), /solo 1 tiendas/);
  assert.throws(() => assertDirectory(directory, { minStores: 1, previousCount: 10 }), /frente a 10/);
  assert.throws(() => assertDirectory(build([rawStore({ openingHours: undefined })]), { minStores: 1 }), /con horario del 2026-11-27/);
});

test('un tramo ilegible se anota y bloquea la escritura; un motivo nuevo no', () => {
  const broken = rawStore();
  broken.openingHours.items[1].timeRanges = [{ from: 'x', to: 'y' }];
  assert.throws(() => assertDirectory(build([broken]), { minStores: 1 }), /sin interpretar/);
  const odd = rawStore();
  odd.openingHours.items[1].reason = 'NUEVO';
  const directory = build([odd]);
  assert.equal(directory.hours[0].special_code, null);
  assert.match(directory.issues[0], /motivo:NUEVO/);
  assert.doesNotThrow(() => assertDirectory(directory, { minStores: 1 }));
});
