import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays, assertDirectory, buildDirectory, cleanAddress, isSpain, parseCalendar, parseGeocode, parseSchedule, sameCity,
} from './bonarea-stores.mjs';

const TODAY = '2026-11-28';
const SYNCED = '2026-11-28T07:00:00.000Z';
const WEEK = 'De LUNES a SABADO (09:00 a 21:00)<BR>El DOMINGO de (10:00 a 14:00)';

const item = (over = {}) => ({
  id: '42301', type: 'SUPER', tipology: 'SUPER', nearOpenText: '',
  address: { street: 'CL SANTS 226', city: 'BARCELONA', province: 'BARCELONA' },
  coordenades: { latitude: 41.3755, longitude: 2.1297 }, ...over,
});
const detail = (over = {}) => ({
  nearOpenText: '', address: { street: 'CL SANTS 226', phone: '937000000' }, horari: WEEK,
  url: 'https://www.bonarea.com/tienda/42301', closest: [{ id: 'BOX*1005' }, { id: 'DIPOSIT*1' }, { id: 'BENZINERA*G033' }], ...over,
});
const place = { postal_code: '08028', city: 'Barcelona', province: 'Barcelona' };
const cell = (day, kind) => `<td align="right" class="${kind}" >${day}</td>`;
const table = (title, cells) => `<table class="table-calendar" border="0"><tr><td class="h6" colspan="7" align="center" >${title}</td></tr><tr><th>lu</th></tr><tr><td align="right"></td>${cells}</tr></table>`;
const html = table('Noviembre 2026', cell(27, 'passat') + cell(28, 'obert') + cell(29, 'obert') + cell(30, 'obert'))
  + table('Diciembre 2026', cell(8, 'obert') + cell(25, 'tancat') + cell(31, 'obert'));
const calendar = parseCalendar(html);
const entry = (over = {}) => ({ item: item(), detail: detail(), calendar, place, ...over });
const build = (...entries) => buildDirectory(entries, { today: TODAY, syncedAt: SYNCED });
const dayOf = (directory, date) => directory.hours.find((h) => h.date === date);

test('horario: semanal, excepción posterior, partido y texto desconocido', () => {
  assert.equal(parseSchedule(WEEK)[7].opens, '10:00');
  const friday = parseSchedule('De LUNES a SABADO (09:00 a 21:00)<BR>El VIERNES de (08:30 a 21:00)');
  assert.deepEqual([friday[4].opens, friday[5].opens, friday[7]], ['09:00', '08:30', undefined]);
  const split = parseSchedule('De MARTES a VIERNES (09:00 a 14:00 / 17:00 a 20:30)');
  assert.deepEqual([split[1], split[2].opens_2, split[2].closes_2], [undefined, '17:00', '20:30']);
  assert.equal(parseSchedule('Todos los días'), null);
  assert.equal(parseSchedule(''), null);
});

test('calendario: meses, días pasados fuera y clase desconocida', () => {
  assert.equal(calendar.has('2026-11-27'), false);
  assert.deepEqual([calendar.get(TODAY), calendar.get('2026-12-25')], ['open', 'closed']);
  assert.equal(parseCalendar(table('Noviembre 2026', cell(28, 'reforma'))), null);
  assert.equal(parseCalendar('<div></div>').size, 0);
});

test('ficha: datos de la tienda', () => {
  const [store] = build(entry()).stores;
  assert.deepEqual(
    [store.external_id, store.name, store.format, store.postal_code, store.phone, store.status, store.published, store.has_parking],
    ['42301', 'bonÀrea Barcelona', 'super', '08028', '937000000', 'open', true, null],
  );
  assert.deepEqual(store.services, ['bonarea_box', 'gasolinera']);
  assert.equal(store.hours_text.weekdays, 'De LUNES a SABADO (09:00 a 21:00); El DOMINGO de (10:00 a 14:00)');
});

test('horarios: calendario con las horas del semanal y festivos', () => {
  const directory = build(entry());
  assert.deepEqual([dayOf(directory, '2026-11-29').opens, dayOf(directory, '2026-11-29').special_code], ['10:00', null]);
  assert.deepEqual([dayOf(directory, '2026-12-08').opens, dayOf(directory, '2026-12-08').special_code], ['09:00', 'FA']);
  assert.deepEqual([dayOf(directory, '2026-12-25').status, dayOf(directory, '2026-12-25').special_code], ['closed', 'C']);
  assert.equal(directory.horizon, '2026-12-31');
});

test('abierto en un día que el semanal no cubre: por confirmar', () => {
  const directory = build(entry({ detail: detail({ horari: 'De LUNES a SABADO (09:00 a 21:00)' }) }));
  const sunday = dayOf(directory, '2026-11-29');
  assert.deepEqual([sunday.status, sunday.opens, sunday.special_code], ['open', null, null]);
});

test('próxima apertura sin publicar ni horario; sin calendario, sin filas', () => {
  const upcoming = build(entry({ item: item({ nearOpenText: 'Próxima apertura' }), detail: detail({ horari: null, url: null }) }));
  assert.deepEqual([upcoming.stores[0].published, upcoming.stores[0].status, upcoming.hours.length], [false, 'new_opening', 0]);
  const empty = build(entry({ detail: detail({ horari: '' }), calendar: new Map() }));
  assert.deepEqual([empty.stores[0].published, empty.hours.length, empty.unreadable.length], [true, 0, 0]);
});

test('rechazos y fallos: provincia que no cuadra, sin ubicación y ficha sin leer', () => {
  const directory = build(
    entry({ place: { ...place, postal_code: '25001' } }),
    entry({ item: item({ id: '42302' }), place: null }),
    { item: item({ id: '42303' }), detail: null },
  );
  assert.deepEqual([directory.stores.length, directory.rejected, directory.failed], [0, 2, ['42303']]);
});

test('textos: dirección, geocodificador, municipio y Andorra', () => {
  assert.equal(cleanAddress('CL  MARINADA SN '), 'CL MARINADA S/N');
  assert.equal(cleanAddress('PZ AJUNTAMENT 7 00'), 'PZ AJUNTAMENT 7 S/N');
  assert.equal(parseGeocode({ postalCode: '08904', muni: 'L"Hospitalet de Llobregat', province: 'Barcelona' }).city, "L'Hospitalet de Llobregat");
  assert.equal(parseGeocode(null), null);
  assert.equal(sameCity("HOSPITALET DE LLOBREGAT, L'", "L'Hospitalet de Llobregat"), true);
  assert.equal(sameCity('CASETAS', 'Zaragoza'), false);
  assert.equal(isSpain(item({ address: { province: 'PRINCIPADO DE ANDORRA' } })), false);
});

test('guardarraíles', () => {
  const days = new Map(Array.from({ length: 60 }, (_, i) => [addDays(TODAY, i), 'open']));
  const good = build(entry({ calendar: days }));
  assert.doesNotThrow(() => assertDirectory(good, { minStores: 1, previousCount: 1 }));
  assert.throws(() => assertDirectory(good, { minStores: 2 }), /minimo/);
  assert.throws(() => assertDirectory(good, { minStores: 1, previousCount: 100 }), /publicadas/);
  const short = new Map([[TODAY, 'open']]);
  assert.throws(() => assertDirectory(build(entry({ calendar: short })), { minStores: 1 }), /corto/);
  assert.throws(() => assertDirectory(build(entry({ calendar: null })), { minStores: 1 }), /interpretar/);
  const noHours = build(entry({ calendar: days, detail: detail({ horari: '' }) }));
  assert.throws(() => assertDirectory(noHours, { minStores: 1 }), /con horas/);
});
