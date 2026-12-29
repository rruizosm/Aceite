import assert from 'node:assert/strict';
import test from 'node:test';
import {
  additiveCodes, htmlText, parseMercadonaDetail, parseOffProduct, pickDetailPending, pickOffPending, supplierNames,
} from './mercadona-details.mjs';

// Ficha real de /api/products/29006/ (bicarbonato Hacendado), recortada.
const bicarbonato = {
  id: '29006',
  ean: '8480000290069',
  display_name: 'Bicarbonato de sódio Hacendado',
  origin: 'España',
  details: {
    brand: 'Hacendado',
    origin: 'España',
    suppliers: [{ name: 'JESÚS NAVARRO, S.A.' }, { name: 'Jesús Navarro, S.A.' }],
    legal_name: 'Bicarbonato de sodio',
    usage_instructions: 'USOS TRADICIONALES: Gasificante en repostería: dosis según receta a utilizar.',
    storage_instructions: 'Conservar en lugar fresco y seco',
  },
  nutrition_information: { allergens: ' <strong>x99</strong>.', ingredients: '<p>Bicarbonato de sodio (E-500ii).' },
};

test('ficha de Mercadona → columnas', () => {
  assert.deepEqual(parseMercadonaDetail(bicarbonato), {
    ean: '8480000290069',
    ingredients: 'Bicarbonato de sodio (E-500ii).',
    allergens: null,
    origin: 'España',
    origin_countries: ['ES'],
    origin_region: null,
    manufacturer: 'Jesús Navarro, S.A.',
    legal_name: 'Bicarbonato de sodio',
    storage_instructions: 'Conservar en lugar fresco y seco',
    usage_instructions: 'USOS TRADICIONALES: Gasificante en repostería: dosis según receta a utilizar.',
  });
});

test('alérgenos reales se conservan; códigos internos no', () => {
  const d = { nutrition_information: { allergens: 'Contiene <strong>leche</strong> y <strong>huevo</strong>.' } };
  assert.equal(parseMercadonaDetail(d).allergens, 'Contiene leche y huevo.');
  for (const junk of ['x99', ' <strong>x99</strong>.', '', null, '-']) {
    assert.equal(parseMercadonaDetail({ nutrition_information: { allergens: junk } }).allergens, null, String(junk));
  }
});

test('ficha vacía no rompe y el EAN inválido sale null', () => {
  const r = parseMercadonaDetail({ ean: '123' });
  assert.equal(r.ean, null);
  assert.equal(r.ingredients, null);
  assert.equal(r.manufacturer, null);
});

test('htmlText decodifica entidades y une párrafos', () => {
  assert.equal(htmlText('<p>Az&uacute;car</p><p>Sal &amp; agua&#46;</p>'), 'Az&uacute;car Sal & agua.');
  assert.equal(htmlText('  '), null);
});

test('proveedores distintos se mantienen', () => {
  assert.equal(supplierNames([{ name: 'Acme Foods, S.L.' }, { name: 'Beta, S.A.' }, { name: 'ACME FOODS, S.L.' }]), 'Acme Foods, S.L., Beta, S.A.');
});

test('Open Food Facts encontrado', () => {
  const r = parseOffProduct({
    status: 1,
    product: {
      nutriscore_grade: 'b', nova_group: 4, additives_tags: ['en:e500ii', 'en:e330', 'en:bogus'],
      nutriments: { 'energy-kcal_100g': 452, 'fat_100g': '21,5', 'salt_100g': 0.48, 'sugars_100g': -1 },
    },
  });
  assert.deepEqual(r, {
    off_status: 'found',
    off_nutriscore: 'B',
    off_nova: 4,
    off_additives: ['E500ii', 'E330'],
    off_nutriments: { energy_kcal: 452, fat: 21.5, salt: 0.48 },
  });
});

test('Open Food Facts: no aplicable, vacío y no encontrado', () => {
  const na = parseOffProduct({ status: 1, product: { nutriscore_grade: 'not-applicable', nova_group: 1, nutriments: {} } });
  assert.equal(na.off_status, 'found');
  assert.equal(na.off_nutriscore, null);
  assert.equal(na.off_nova, 1);
  assert.equal(na.off_nutriments, null);
  assert.equal(parseOffProduct({ status: 0 }).off_status, 'not_found');
  assert.equal(parseOffProduct(null).off_status, 'not_found');
});

test('additiveCodes ignora lo que no es E-xxx', () => {
  assert.deepEqual(additiveCodes(['en:e150d', 'fr:E471', 'en:sugar', 7, null]), ['E150d', 'E471']);
});

test('pendientes de ficha: sin EAN, sin ficha y luego las viejas', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const state = new Map([
    ['a', { ean: '1', details_synced_at: '2026-12-01T00:00:00Z' }], // fresca: fuera
    ['b', { ean: null }],
    ['c', { ean: '1', details_synced_at: null }],
    ['d', { ean: '1', details_synced_at: '2026-01-01T00:00:00Z' }],
    ['e', { ean: '1', details_synced_at: '2025-06-01T00:00:00Z' }],
  ]);
  assert.deepEqual(pickDetailPending(rows, state, { now }).map((r) => r.id), ['b', 'c', 'e', 'd']);
});

test('pendientes de OFF: solo con EAN, nunca consultados primero', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const state = new Map([
    ['a', { ean: '1', off_synced_at: '2026-12-01T00:00:00Z' }],
    ['b', { ean: null }],
    ['c', { ean: '1', off_synced_at: '2026-10-01T00:00:00Z' }],
    ['d', { ean: '1' }],
  ]);
  assert.deepEqual(pickOffPending(rows, state, { now }).map((r) => r.id), ['d', 'c']);
});
