import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDirectory, buildDirectory, buildStoreHours, parseDataJs } from './mercadona-stores.mjs';

const SYNCED = '2026-11-27T18:00:00.000Z';
const store = (over = {}) => ({
  p: 'ES', id: 283185313710, dr: 'AV DA MAHIA, 75', cp: '15864', lc: 'Ames', pv: 'A CORUÑA',
  lt: 42.86052389, lg: -8.65038752, tf: '981883877', pk: 'S', lpc: 'N', fap: '19/04/2007',
  in: '0900#0900#C#0900#0900#0900#0900',
  fi: '2130#2130#C#2130#2130#2130#2130',
  fs: '29/11/26-C#06/12/26-C#07/12/26-FM#08/12/26-C',
  ...over,
});
const file = (stores, date = '27-11-2026') => `var dataJson=${JSON.stringify({ fechaCreacion: date, tiendasFull: stores })}\n`;

test('la posición 0 es la fecha del fichero, no un lunes', () => {
  const { rows, issues } = buildStoreHours(store(), '2026-11-27', SYNCED);
  assert.deepEqual(issues, []);
  const byDate = Object.fromEntries(rows.map((row) => [row.date, row]));
  assert.equal(byDate['2026-11-27'].opens, '09:00');
  assert.equal(byDate['2026-11-27'].closes, '21:30');
  assert.deepEqual([byDate['2026-11-29'].status, byDate['2026-11-29'].special_code], ['closed', 'C']);
  assert.equal(byDate['2026-12-03'].status, 'open');
});

test('las fechas especiales fuera de la semana se guardan sin horario', () => {
  const { rows } = buildStoreHours(store(), '2026-11-27', SYNCED);
  assert.equal(rows.length, 10);
  assert.deepEqual(
    rows.slice(-3).map((row) => [row.date, row.status, row.opens, row.special_code]),
    [['2026-12-06', 'closed', null, 'C'], ['2026-12-07', 'open', null, 'FM'], ['2026-12-08', 'closed', null, 'C']],
  );
});

test('reforma, códigos desconocidos y contradicciones', () => {
  const { rows, issues } = buildStoreHours(
    store({ in: 'CR#XX#0900#0900#0900#0900#0900', fi: 'CR#XX#2130#2130#2130#2130#2130', fs: '29/11/26-C#09/12/26-ZZ' }),
    '2026-11-27', SYNCED,
  );
  assert.equal(rows[0].status, 'renovation');
  assert.equal(rows.some((row) => row.date === '2026-11-28'), false);
  assert.equal(rows.find((row) => row.date === '2026-11-29').status, 'open');
  assert.equal(issues.length, 3);
});

test('filtra Portugal y rechaza tiendas incompletas o duplicadas', () => {
  const result = buildDirectory(
    file([store(), store(), store({ id: 2, cp: '' }), store({ id: 3, p: 'PT' })]),
    { syncedAt: SYNCED },
  );
  assert.equal(result.stores.length, 1);
  assert.equal(result.rejected, 2);
  assert.equal(result.stores[0].external_id, '283185313710');
  assert.equal(result.stores[0].opened_on, '2007-04-19');
  assert.equal(result.stores[0].has_ready_meals, false);
});

test('los guardarraíles frenan ficheros cortos, antiguos o menguados', () => {
  const directory = buildDirectory(file([store()]), { syncedAt: SYNCED });
  const options = { today: '2026-11-27', minStores: 1 };
  assert.doesNotThrow(() => assertDirectory(directory, options));
  assert.throws(() => assertDirectory(directory, { ...options, minStores: 2 }), /minimo 2/);
  assert.throws(() => assertDirectory(directory, { ...options, previousCount: 2 }), /publicadas/);
  assert.throws(() => assertDirectory(directory, { ...options, today: '2026-11-30' }), /antiguo/);
  assert.throws(() => assertDirectory(directory, { ...options, previousSourceDate: '2026-11-28' }), /anterior/);
});

test('un fichero sin el formato esperado falla', () => {
  assert.throws(() => parseDataJs('<html></html>'), /sin objeto/);
  assert.throws(() => parseDataJs('var dataJson={"tiendasFull":[]}'), /formato/);
});
