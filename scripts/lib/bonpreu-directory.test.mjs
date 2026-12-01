import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDirectory, buildDirectory, municipality, parseLocator, parseRanges, unknownSections,
} from './bonpreu-directory.mjs';

const sourceDate = '2026-11-27';
const syncedAt = '2026-11-27T05:50:00.000Z';

const rawStore = (overrides = {}) => ({
  codi: 1001, ensenya: 'ESCLAT', descripcio: 'HI 1001 Vilafranca P (Av Bcn)',
  direccio: 'Ctra. Barcelona, 115-117', codiPostal: '08720', poblacio: 'Vilafranca del Penedès',
  latitud: 41.34804, longitud: 1.710321, telefon: '937 099 430', parking: 1,
  seccions: 'Taulell de carn, fruita i verdura, Fruita i verdura, Electrolinera',
  page: '/esclat-vilafranca-del-pened%C3%A8s', ...overrides,
});

const item = (date, value) => `<div class='horariItem'><div class='horari2'>${date}</div><div class='horari1'>Dia</div><div class='horari3'>${value}</div></div>`;
const html = (regular, special) => `<ul class="horarisNormal">${regular.map((d) => item(...d)).join('')}</ul>`
  + `<h2>Horaris excepcionals</h2><ul>${special.map((d) => item(...d)).join('')}</ul>`;

const page = html(
  [['26/11/2026', '09:00-21:00'], ['27/11/2026', '09:00-21:00'], ['28/11/2026', '09:00-21:00'], ['29/11/2026', 'Tancat']],
  [['29/11/2026', 'Tancat'], ['08/12/2026', '09:00-14:30']],
);

const build = (list, pages) => buildDirectory(list, pages, { sourceDate, syncedAt });

test('lee el listado incrustado', () => {
  const list = parseLocator('<script>\r\n    var establimentsJson = [{"codi":1,"descripcio":"a];b"}];\r\n</script>');
  assert.equal(list[0].descripcio, 'a];b');
  assert.throws(() => parseLocator('<html></html>'), /establimentsJson/);
});

test('normaliza nombre, municipio, teléfono y secciones', () => {
  const [store] = build([rawStore()], new Map()).stores;
  assert.equal(store.chain, 'esclat');
  assert.equal(store.external_id, '1001');
  assert.equal(store.name, 'Esclat Vilafranca del Penedès');
  assert.equal(store.province, 'BARCELONA');
  assert.equal(store.phone, '937099430');
  assert.equal(store.has_parking, true);
  assert.deepEqual(store.services, ['carniceria', 'e_charger', 'fruta_y_verdura']);
  assert.equal(store.store_url, 'https://www.bonpreuesclat.cat/ca/esclat-vilafranca-del-pened%C3%A8s');
  assert.equal(municipality("Seu d'Urgell, la"), "La Seu d'Urgell");
  assert.equal(municipality('Vendrell, el'), 'El Vendrell');
  assert.equal(municipality('La Garriga'), 'La Garriga');
});

test('solo supermercados; sin coordenadas se rechaza', () => {
  const list = [
    rawStore(), rawStore({ codi: 4001, ensenya: 'ESCLATOIL' }), rawStore({ codi: 503, ensenya: 'MINIMERCAT' }),
    rawStore({ codi: 2, ensenya: 'BONPREU', latitud: 0, longitud: 0 }),
  ];
  const result = build(list, new Map());
  assert.equal(result.stores.length, 1);
  assert.equal(result.rejected, 1);
});

test('horarios: descarta la víspera y marca domingos y festivos', () => {
  const { hours, issues, read } = build([rawStore()], new Map([['1001', page]]));
  assert.deepEqual(issues, []);
  assert.deepEqual(read, ['1001']);
  assert.deepEqual(hours.map((r) => [r.date, r.status, r.opens, r.closes, r.special_code]), [
    ['2026-11-27', 'open', '09:00', '21:00', null],
    ['2026-11-28', 'open', '09:00', '21:00', null],
    ['2026-11-29', 'closed', null, null, 'SUNDAY_SPECIFIC_DAY'],
    ['2026-12-08', 'open', '09:00', '14:30', 'HOLIDAY'],
  ]);
});

test('ficha sin horario no es una incidencia; un valor desconocido sí', () => {
  assert.deepEqual(build([rawStore()], new Map([['1001', '<h2>Horaris</h2>']])).issues, []);
  const odd = build([rawStore()], new Map([['1001', html([['27/11/2026', 'Obres']], [])]]));
  assert.equal(odd.hours.length, 0);
  assert.equal(odd.issues.length, 1);
});

test('tramos', () => {
  assert.deepEqual(parseRanges('Tancat'), []);
  assert.deepEqual(parseRanges('16:00-21:00 i 9:00-14:00'), [
    { opens: '09:00', closes: '14:00' }, { opens: '16:00', closes: '21:00' },
  ]);
  assert.equal(parseRanges('21:00-09:00'), null);
  assert.equal(parseRanges('09:00-21:00 (només caixa)'), null);
  assert.equal(parseRanges('-'), null);
});

test('avisa de secciones nuevas', () => {
  assert.deepEqual(unknownSections([rawStore({ seccions: 'Sushi, Floristeria' })]), ['floristeria']);
});

test('no escribe con pocas tiendas, caída brusca u horarios ausentes', () => {
  const list = [rawStore(), rawStore({ codi: 1002 })];
  const full = build(list, new Map([['1001', page], ['1002', page]]));
  assert.doesNotThrow(() => assertDirectory(full, { minStores: 2 }));
  assert.throws(() => assertDirectory(full, { minStores: 3 }), /minimo 3/);
  assert.throws(() => assertDirectory(full, { minStores: 2, previousCount: 10 }), /publicadas/);
  assert.throws(() => assertDirectory(build(list, new Map([['1001', page]])), { minStores: 2 }), /sin interpretar/);
  assert.throws(() => assertDirectory(build(list, new Map([['1001', page], ['1002', '']])), { minStores: 2 }), /con horario/);
});
