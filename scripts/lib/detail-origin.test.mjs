import assert from 'node:assert/strict';
import test from 'node:test';
import {
  condisOriginText, fillDetailOrigins, froizOriginText, lidlOriginText, plusfrescOriginText,
} from './detail-origin.mjs';

const NOW = new Date('2026-12-23T10:00:00Z');
const rows = () => [
  { id: 'fruta', fresh: true }, { id: 'nuevo', fresh: false },
  { id: 'reciente', fresh: false }, { id: 'viejo', fresh: false }, { id: 'drogueria', fresh: false, skip: true },
];
const stored = new Map([
  ['fruta', { origin: 'ESPAÑA', origin_checked_at: '2026-12-22T00:00:00Z' }],
  ['reciente', { origin: 'Italia', origin_checked_at: '2026-12-10T00:00:00Z' }],
  ['viejo', { origin: 'Perú', origin_checked_at: '2026-10-01T00:00:00Z' }],
  ['drogueria', { origin: 'POLONIA', origin_checked_at: '2026-01-01T00:00:00Z' }],
]);
const options = (readOrigin, extra = {}) => ({
  stored, readOrigin, now: NOW, ttlDays: 30, minReadsForGuard: 2,
  isTarget: (row) => !row.skip, isFrequent: (row) => row.fresh, ...extra,
});

test('relee lo frecuente, lo nunca comprobado y lo caducado; conserva el resto', async () => {
  const read = [];
  const list = rows();
  const stats = await fillDetailOrigins(list, options(async (row) => { read.push(row.id); return row.id === 'fruta' ? 'Marruecos' : null; }));
  assert.deepEqual(read.sort(), ['fruta', 'nuevo', 'viejo']);
  assert.equal(stats.found, 1);
  const byId = Object.fromEntries(list.map((row) => [row.id, row]));
  assert.deepEqual(byId.fruta.origin_countries, ['MA']);
  assert.equal(byId.fruta.origin_checked_at, NOW.toISOString());
  assert.equal(byId.viejo.origin, null); // leída sin origen: se borra
  assert.deepEqual(byId.reciente.origin_countries, ['IT']); // al día: se conserva
  assert.deepEqual(byId.drogueria.origin_countries, ['PL']); // fuera de objetivo: se conserva
});

test('un fallo de lectura conserva lo guardado', async () => {
  const list = rows();
  await fillDetailOrigins(list, options(async (row) => { if (row.id === 'viejo') throw new Error('500'); return 'España'; }));
  const viejo = list.find((row) => row.id === 'viejo');
  assert.equal(viejo.origin, 'Perú');
  assert.equal(viejo.origin_checked_at, '2026-10-01T00:00:00Z');
});

test('si ninguna ficha leída trae origen no se borra nada', async () => {
  const list = rows();
  const stats = await fillDetailOrigins(list, options(async () => null));
  assert.equal(stats.guarded, true);
  assert.equal(list.find((row) => row.id === 'fruta').origin, 'ESPAÑA');
  assert.equal(list.find((row) => row.id === 'viejo').origin, 'Perú');
});

test('respeta el tope por ejecución, empezando por las nunca comprobadas', async () => {
  const read = [];
  const stats = await fillDetailOrigins(rows(), options(async (row) => { read.push(row.id); return 'España'; }, { max: 1, isFrequent: () => false }));
  assert.deepEqual(read, ['nuevo']);
  assert.equal(stats.due, 2);
});

test('textos de origen de cada súper', () => {
  assert.equal(froizOriginText({ details: { features: 'Variedad : Hass  \nOrigen : España / Chile \nCategoría : I' } }), 'España / Chile');
  assert.equal(froizOriginText({ details: { country_of_origin: 'ESPAÑA', place_of_origin: 'España' } }), 'ESPAÑA');
  assert.equal(froizOriginText({ details: { country_of_origin: 'ESPAÑA', place_of_origin: 'IGP Ternera Gallega' } }), 'ESPAÑA. IGP Ternera Gallega');
  assert.equal(froizOriginText({ details: { features: 'Variedad : Verde' } }), null);
  assert.equal(plusfrescOriginText({ filedetails: { descriptions: { Variedad: 'Hass', Origen: ' Marruecos ' } } }), 'Marruecos');
  assert.equal(plusfrescOriginText({ filedetails: { descriptions: { Calibre: '12/14' } } }), null);
  assert.equal(lidlOriginText({ countryOfOrigin: 'Brasil, Chile' }), 'Brasil, Chile');
  assert.equal(lidlOriginText({ countryOfOrigin: null }), null);
  assert.equal(condisOriginText({ in_bulk_info: { origin: 'ESPAÑA' } }), 'ESPAÑA');
  assert.equal(condisOriginText({ in_bulk_info: { origin: '' } }), null);
});

test('Bonpreu: solo la línea «Origen:» de la descripción adicional', async () => {
  const { bonpreuOriginText } = await import('./detail-origin.mjs');
  const field = (content) => ({ bopData: { fields: [{ title: 'furtherDescription', content }] } });
  assert.equal(bonpreuOriginText(field('<br />Patates per bullir.<br />Origen: França.<br />Calibre: 45 - 80.')), 'França');
  assert.equal(bonpreuOriginText(field("País d'origen: Itàlia")), 'Itàlia');
  assert.equal(bonpreuOriginText(field('Origen de la llet: Espanya.')), null);
  assert.equal(bonpreuOriginText(field("Vi Blanc Denominació d'Origen de l'Empordà.")), null);
  assert.equal(bonpreuOriginText({ bopData: { fields: [{ title: 'brand', content: 'Origen: X' }] } }), null);
});
