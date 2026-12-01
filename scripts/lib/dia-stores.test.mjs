import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDirectory, buildDirectory, cleanAddress, cleanCity, closure, incompleteWeek, mergeWeek, parseList,
  parseListUrl, parseRanges, weekRetries,
} from './dia-stores.mjs';

const TODAY = '2026-11-27';
const SYNCED = '2026-11-27T19:00:00.000Z';
const row = (over = {}) => ({ idTienda: 1003751, codigoTienda: 5220, tipoTienda: 0, posicionX: '43.163', posicionY: '-2.775', ...over });
const week = Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [d, '09:00 - 21:00']));
const detail = (over = {}) => ({
  direccionPostal: 'CL. SABINO ARANA 35', codigoPostal: '48140', localidad: 'Igorre', telefono: 696000000,
  horariosTienda: week, festivosTienda: ['2026-11-02', '2026-11-29', '2026-12-08', '2026-12-25'],
  horariosAperturaFestivo: ['', '09:00 - 15:00', '', ''],
  toolTipsPerecederos: ['Venta de carne'], servicioDomicilio: 1, toolTipServicioDomicilio: 'Servicio a domicilio', ...over,
});
const build = (...entries) => buildDirectory(entries, { today: TODAY, syncedAt: SYNCED });
const dayOf = (directory, date) => directory.hours.find((h) => h.date === date);

test('lista: dirección versionada y solo tiendas Dia', () => {
  const html = '<input id="gz" type="hidden" value="https://www.dia.es/clubdia/ES/tiendas.v2787.json.gz"/>';
  assert.equal(parseListUrl(html), 'https://www.dia.es/clubdia/ES/tiendas.v2787.json.gz');
  assert.throws(() => parseListUrl('<html></html>'));
  assert.equal(parseList([row(), row({ tipoTienda: 1 })]).length, 1);
});

test('localidades con artículo detrás o cortadas y direcciones sin número', () => {
  assert.equal(cleanCity('Nucia (la)'), 'La Nucia');
  assert.equal(cleanCity('Puerto de Santa María (El'), 'El Puerto de Santa María');
  assert.equal(cleanCity('Fonsagrada (A)'), 'A Fonsagrada');
  assert.equal(cleanCity("Ametlla de Mar (L')"), "L'Ametlla de Mar");
  assert.equal(cleanCity('Elche/Elx'), 'Elche/Elx');
  assert.equal(cleanAddress('AV.  CORUÑA 0'), 'AV. CORUÑA S/N');
  assert.equal(cleanAddress('CR. SIERRA SN'), 'CR. SIERRA S/N');
  assert.equal(cleanAddress('AV. REY DE ESPAÑA 10'), 'AV. REY DE ESPAÑA 10');
});

test('tramos: continuo, partido, medianoche y texto desconocido', () => {
  assert.deepEqual(parseRanges('09:00 - 21:00'), { opens: '09:00', closes: '21:00', opens_2: null, closes_2: null });
  assert.equal(parseRanges('09:30 - 14:10 | 17:30 - 21:00').opens_2, '17:30');
  assert.equal(parseRanges('09:00 - 00:00').closes, '24:00');
  assert.equal(parseRanges('Cerrado'), null);
});

test('ficha: datos de la tienda', () => {
  const [store] = build({ row: row(), detail: detail() }).stores;
  assert.deepEqual(
    [store.external_id, store.province, store.phone, store.status, store.has_parking],
    ['5220', 'BIZKAIA', '696000000', 'open', null],
  );
  assert.deepEqual(store.services, ['entrega_a_domicilio', 'venta_de_carne']);
});

test('horarios: semanal, domingo cerrado y excepciones, sin fechas pasadas', () => {
  const directory = build({ row: row(), detail: detail() });
  assert.equal(directory.horizon, '2026-12-25');
  assert.equal(directory.hours[0].date, TODAY);
  assert.equal(dayOf(directory, '2026-11-02'), undefined);
  assert.deepEqual([dayOf(directory, TODAY).opens, dayOf(directory, TODAY).special_code], ['09:00', null]);
  assert.deepEqual([dayOf(directory, '2026-11-29').closes, dayOf(directory, '2026-11-29').special_code], ['15:00', 'FA']);
  assert.deepEqual([dayOf(directory, '2026-12-13').status, dayOf(directory, '2026-12-13').special_code], ['closed', null]);
  assert.deepEqual([dayOf(directory, '2026-12-08').status, dayOf(directory, '2026-12-08').special_code], ['closed', 'C']);
});

test('horarios: un laborable sin dato o ilegible queda sin fila', () => {
  const directory = build({ row: row(), detail: detail({ horariosTienda: { ...week, 5: 'consultar', 6: undefined } }) });
  assert.equal(dayOf(directory, '2026-11-27'), undefined);
  assert.equal(dayOf(directory, '2026-11-28'), undefined);
  assert.ok(directory.issues.includes('5220 horario:consultar'));
});

test('semana incompleta: se detecta y se completa con otra lectura', () => {
  const partial = detail({ horariosTienda: { 1: week[1], 2: week[2] } });
  assert.equal(incompleteWeek(partial), true);
  assert.equal(incompleteWeek(mergeWeek(partial, detail())), false);
  assert.equal(incompleteWeek(mergeWeek(partial, {})), true);
  assert.equal(weekRetries(partial), 15);
  assert.equal(weekRetries(detail()), 0);
  const sundays = ['2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'];
  const everySunday = detail({ festivosTienda: sundays, horariosAperturaFestivo: sundays.map(() => week[1]) });
  assert.equal(weekRetries(everySunday), 3);
  assert.equal(weekRetries({ ...everySunday, horariosTienda: { ...week, 7: week[1] } }), 0);
});

test('localidad cortada o vacía y festivo nacional no citado', () => {
  assert.equal(cleanCity('San Sebastián de los Reye'), 'San Sebastián de los Reyes');
  assert.equal(build({ row: row(), detail: detail({ localidad: '', codigoPostal: '48960' }) }).stores[0].city, 'Galdakao');
  const directory = build({ row: row(), detail: detail({ festivosTienda: ['2026-12-25'], horariosAperturaFestivo: [''] }) });
  assert.equal(dayOf(directory, '2026-12-08'), undefined);
  assert.equal(dayOf(directory, '2026-12-06').status, 'closed');
  assert.equal(dayOf(directory, '2026-12-25').status, 'closed');
});

test('cierres: relleno de fin de año, reapertura real y aviso futuro', () => {
  const open = { fechaApertura: '31/12/2027', inicioCierreTemp: '21 de octubre', finCierreTemp: '31 de diciembre' };
  assert.deepEqual(closure(open, TODAY), { status: 'temp_closed', from: '2026-10-21', to: null });
  const dated = { fechaApertura: '02/12/2026', inicioCierreTemp: '10 de septiembre', finCierreTemp: '2 de diciembre' };
  assert.deepEqual(closure(dated, TODAY), { status: 'temp_closed', from: '2026-09-10', to: '2026-12-02' });
  assert.equal(closure({ ...open, inicioCierreTemp: '12 de diciembre' }, TODAY).from, '2025-12-12');
  const notice = { inicioCierreTemp: '30 de noviembre', finCierreTemp: '3 de enero' };
  assert.deepEqual(closure(notice, TODAY), { status: 'to_be_temp_closed', from: '2026-11-30', to: '2027-01-03' });
  const directory = build({ row: row(), detail: detail(dated) });
  assert.deepEqual([dayOf(directory, '2026-12-01').status, dayOf(directory, '2026-12-01').special_code], ['closed', 'TEMPORARY_CLOSING']);
  assert.equal(dayOf(directory, '2026-12-02').status, 'open');
});

test('fichas sin leer o rechazadas, y guardarraíles', () => {
  const good = build({ row: row(), detail: detail() });
  assert.doesNotThrow(() => assertDirectory(good, { minStores: 1, previousCount: 1 }));
  assert.throws(() => assertDirectory(good, { minStores: 2 }), /minimo 2/);
  assert.throws(() => assertDirectory(good, { minStores: 1, previousCount: 3 }), /frente a 3/);
  const failed = build({ row: row(), detail: detail() }, { row: row({ codigoTienda: 9 }), detail: null });
  assert.deepEqual(failed.failed, ['9']);
  assert.throws(() => assertDirectory(failed, { minStores: 1 }), /sin leer/);
  assert.equal(build({ row: row({ posicionX: '0' }), detail: detail() }).rejected, 1);
  const stale = build({ row: row(), detail: detail({ festivosTienda: ['2026-11-01'], horariosAperturaFestivo: [''] }) });
  assert.throws(() => assertDirectory(stale, { minStores: 1 }), /agotado/);
});
