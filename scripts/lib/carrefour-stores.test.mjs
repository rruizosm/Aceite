import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDirectory, buildStoreHours, externalIds, matchCalendar, parseCalendar, parseCustomerPhone,
  parseHolidayHours, parseWeekdayHours,
} from './carrefour-stores.mjs';

const SYNCED = '2026-11-27T18:00:00.000Z';
const TODAY = '2026-11-27';
const marker = (over = {}) => {
  const attrs = {
    name: 'Carrefour Badalona', lat: '41.456', lng: '2.228', category: 'Hipermercado',
    address: 'Avenida Comunidad Europea, s/n', address2: '', city: 'Badalona', state: 'Barcelona',
    postal: '08917 ', phone: '615308764', web: 'https://www.carrefour.es/tiendas-carrefour/hipermercados/carrefour/badalona.aspx',
    hours1: 'de 09:00 a 21:00', hours2: 'de 10:00 a 20:00 (de 09:00 a 14:00 si es medio día)',
    features: 'Aparcamiento,Wifi gratis', codsa: '0021', codat: '0021', tcm: 'tcm:5-3870', ...over,
  };
  return `<marker ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`;
};
const SUNDAYS = { d1: 'C', d8: 'C', d15: 'C', d22: 'C', d29: 'AF' };
const DECEMBER = { d6: 'AF', d8: 'M', d13: 'C', d20: 'AF', d25: 'C', d27: 'AF' };
const row = (over = {}) => ({ tipo: 'Carrefour', sap: '0021', atica: '0021', idtridion: 'tcm:5-3870', nombre: 'BADALONA', ...over });
const calendar = (november = [row(SUNDAYS)], december = [row(DECEMBER)]) => JSON.stringify({
  meses: [{ numeromes: '11', diastienda: november }, { numeromes: '12', diastienda: december }],
});

test('lunes a sábado: tramo único, sábado distinto, partido y textos dudosos', () => {
  assert.deepEqual(parseWeekdayHours('de 09:00 a 22:00').week[1], { opens: '09:00', closes: '22:00' });
  assert.deepEqual(parseWeekdayHours('24 H').week[6], { opens: '00:00', closes: '24:00' });
  assert.equal(parseWeekdayHours('de 08:00 a 00:00').week[2].closes, '24:00');
  const saturday = parseWeekdayHours('de 06:00 a 22:00, sábados de 08:00 a 15:00').week;
  assert.deepEqual([saturday[5].closes, saturday[6].closes], ['22:00', '15:00']);
  const friday = parseWeekdayHours('de 08:30 a 21:30, viernes de 08:30 a 22:00 y sábados de 09:00 a 22:00').week;
  assert.deepEqual([friday[4].closes, friday[5].closes, friday[6].opens], ['21:30', '22:00', '09:00']);
  const split = parseWeekdayHours('de 09:00 a 14:00 y de 17:00 a 20:00, sábados de 09:00 a 14:00').week;
  assert.deepEqual(split[1], { opens: '09:00', closes: '14:00', opens_2: '17:00', closes_2: '20:00' });
  assert.deepEqual([split[6].closes, split[6].opens_2], ['14:00', undefined]);
  assert.equal(parseWeekdayHours('de 09:00 a 22:00, los martes cierra antes').week[1], null);
  assert.equal(parseWeekdayHours('Lunes y martes cerrado. Miércoles de 10:00 a 15:00').closed, true);
  assert.deepEqual(parseWeekdayHours('Próxima Apertura 11/12/2026').opening, { date: '2026-12-11' });
});

test('domingos y festivos: apertura completa, medio día y casos sin dato', () => {
  const parsed = parseHolidayHours('de 10:00 a 20:00 (de de 09:00 a 14:00 si abre medio día)');
  assert.deepEqual([parsed.sunday.closes, parsed.half.closes], ['20:00', '14:00']);
  assert.equal(parseHolidayHours('no abre (de 09:00 a 14:00 si es medio día)').holiday, null);
  assert.equal(parseHolidayHours('de 10:00 a 22:00 (si abre medio día, de 09:00 a 14:00)').half.opens, '09:00');
  const both = parseHolidayHours('domingos de 10:00 a 23:00, festivos de 10:00 a 22:00 (de 09:00 a 14:00 si es medio día)');
  assert.deepEqual([both.sunday.closes, both.holiday.closes], ['23:00', '22:00']);
  assert.equal(parseHolidayHours('de 09:00 a 22:00 (de 09:00 a 164:00 si abre medio día)').half, null);
});

test('filas por fecha: calendario, laborables y domingos', () => {
  const months = parseCalendar(calendar(), TODAY);
  const matched = new Map([['2026-11', row(SUNDAYS)], ['2026-12', row(DECEMBER)]]);
  const { rows, issues } = buildStoreHours({
    externalId: '0021', hoursText: { weekdays: 'de 09:00 a 21:00', holidays: 'de 10:00 a 20:00 (de 09:00 a 14:00 si es medio día)' },
    calendar: months, matched, today: TODAY, syncedAt: SYNCED,
  });
  assert.deepEqual(issues, []);
  const byDate = Object.fromEntries(rows.map((r) => [r.date, [r.status, r.opens, r.closes, r.special_code]]));
  assert.deepEqual(byDate['2026-11-27'], ['open', '09:00', '21:00', null]);
  assert.deepEqual(byDate['2026-11-29'], ['open', '10:00', '20:00', 'FA']);
  assert.deepEqual(byDate['2026-12-08'], ['open', '09:00', '14:00', 'FM']);
  assert.deepEqual(byDate['2026-12-13'], ['closed', null, null, 'C']);
  assert.equal(rows.at(-1).date, '2026-12-31');
  assert.equal(rows.every((r) => 'opens_2' in r && (r.status === 'open' || r.opens === null)), true);
});

test('sin calendario no se inventan domingos ni festivos', () => {
  const months = parseCalendar(calendar(), TODAY);
  const { rows } = buildStoreHours({
    externalId: 'x', hoursText: { weekdays: 'de 09:00 a 21:00', holidays: 'de 10:00 a 20:00' },
    calendar: months, matched: new Map(), today: '2026-12-01', syncedAt: SYNCED,
  });
  const dates = new Set(rows.map((r) => r.date));
  for (const date of ['2026-12-06', '2026-12-08', '2026-12-25']) assert.equal(dates.has(date), false, date);
  assert.equal(dates.has('2026-12-09'), true);
});

test('un calendario de otro año o de un mes pasado se descarta', () => {
  assert.equal(parseCalendar(calendar(), '2027-11-27').size, 0);
  assert.deepEqual([...parseCalendar(calendar(), '2026-12-01').keys()], ['2026-12']);
});

test('cruce: un solo código exige nombre parecido y no repite fila', () => {
  const store = { id: 'a', format: 'express', name: 'Carrefour Express Puente de Sanabria', codsa: '5446', codat: '6372', tcm: null };
  const express = (over) => ({ tipo: 'Carrefour Express', d6: 'AF', ...over });
  const puente = express({ sap: '5445', atica: '6372', nombre: 'El Puente de Sanabria II (Zamora)' });
  const puebla = express({ sap: '5446', atica: '6371', nombre: 'Puebla de Sanabria II (Zamora)', d6: 'C' });
  assert.equal(matchCalendar([store], [puebla, puente]).get('a'), puente);
  const other = express({ sap: '5446', atica: '1', nombre: 'Gran Via (Bilbao)' });
  assert.equal(matchCalendar([store], [other]).size, 0);
  assert.equal(matchCalendar([store], [{ ...puente, tipo: 'Carrefour Market' }]).size, 0);
});

test('identificador, teléfono de la ficha y directorio completo', () => {
  assert.deepEqual(externalIds([
    { codat: '1', web: 'https://x/a.aspx' }, { codat: '2', web: 'https://x/b.aspx' },
    { codat: '2', web: 'https://x/c.aspx' }, { codat: 'undefined', web: 'https://x/d.aspx' },
  ]), ['1', 'web:b', 'web:c', 'web:d']);
  const html = '<p class="contactoTit">Teléfono Atención al Cliente: </p>\n\n <p>934 847 145</p><p>615308764</p>';
  assert.equal(parseCustomerPhone(html), '934847145');
  const xml = `<markers>${marker()}${marker({ category: 'Agencia de Viajes', codat: '' })}${marker({ category: 'Hipermercado Outlet', codat: '9' })}${marker({ postal: 'AD500', codat: '8' })}</markers>`;
  const directory = buildDirectory(xml, calendar(), { today: TODAY, syncedAt: SYNCED });
  assert.equal(directory.stores.length, 1);
  const [store] = directory.stores;
  assert.deepEqual(
    [store.external_id, store.postal_code, store.province, store.format, store.has_parking, store.has_ready_meals],
    ['0021', '08917', 'BARCELONA', 'hipermercado', true, null],
  );
  assert.deepEqual([store.services, store.status], [['aparcamiento', 'wifi_gratis'], 'open']);
  const upcoming = buildDirectory(marker({ hours1: 'Próxima Apertura 11/12/2026' }), calendar(), { today: TODAY, syncedAt: SYNCED });
  assert.deepEqual([upcoming.stores[0].status, upcoming.stores[0].status_from], ['new_opening', '2026-12-11']);
  assert.deepEqual(directory.coverage, { '2026-11': 1, '2026-12': 1 });
  const short = buildDirectory(marker({ postal: '8917' }), calendar(), { today: TODAY, syncedAt: SYNCED });
  assert.equal(short.stores[0].postal_code, '08917');
});
