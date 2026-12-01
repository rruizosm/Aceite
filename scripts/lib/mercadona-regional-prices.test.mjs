import assert from 'node:assert/strict';
import test from 'node:test';
import { differsFromBase, priceSnapshot, provinceWarehouses, regionalPrices } from './mercadona-regional-prices.mjs';

const unit = (price, extra = {}) => priceSnapshot({
  unit_price: String(price), reference_price: String(price), reference_format: 'L', unit_size: 1, ...extra,
});
const piece = (price, size, perKg) => priceSnapshot({
  unit_price: String(price), reference_price: String(perKg), reference_format: 'kg', unit_size: size, approx_size: true,
});

test('una pieza de otro peso al mismo precio por kilo no es otro precio', () => {
  assert.equal(differsFromBase(piece(5.63, 2.56, 2.2), piece(7.5, 3.41, 2.2)), false);
  assert.equal(differsFromBase(piece(5.63, 2.56, 2.2), piece(8.53, 3.41, 2.5)), true);
});

test('en tamaño fijo cuenta el precio de venta', () => {
  assert.equal(differsFromBase(unit(4.18), unit(4.92)), true);
  assert.equal(differsFromBase(unit(1.14), unit(1.14)), false);
});

test('el almacén de referencia manda en su provincia', () => {
  const map = provinceWarehouses(new Map([['mad1', new Set(['28'])], ['mad3', new Set(['28'])]]), 'mad1');
  assert.equal(map.get('28'), 'mad1');
});

test('solo guarda las provincias que difieren; null si ninguna', () => {
  const byProvince = new Map([['28', 'mad1'], ['08', 'bcn1'], ['46', 'vlc1'], ['35', 'sin-producto']]);
  const snapshots = new Map([['mad1', unit(4.18)], ['bcn1', unit(4.92)], ['vlc1', unit(4.18)]]);
  assert.deepEqual(Object.keys(regionalPrices(snapshots, 'mad1', byProvince)), ['08']);
  snapshots.set('bcn1', unit(4.18));
  assert.equal(regionalPrices(snapshots, 'mad1', byProvince), null);
});
