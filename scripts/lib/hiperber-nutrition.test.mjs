import test from 'node:test';
import assert from 'node:assert/strict';
import { selectHiperberNutrition, collectHiperberNutrition, applyHiperberNutrition } from './hiperber-nutrition.mjs';
const entry = (name, value, measurementUnit = 'g') => ({ name, valueStr: String(value), measurementUnit });
export const completePayload = { nutrilabel: { productInformation: {
  nutritionalValues: [{ values: [entry('Energía', 21, 'kcal'), entry('Energía', 88, 'kJ'), entry('Grasas', 0.5),
    entry('Ácidos grasos saturados', 0.1), entry('Hidratos de carbono', 3.2), entry('Azúcares', 3.1), entry('Proteínas', 1), entry('Sal', 0.45)] }],
  ingredientsInformation: [{ ingredientsList: 'Tomate, sal' }], allergensInformation: [{ allergens: [] }],
} } };
const payload = () => structuredClone(completePayload);
const now = '2026-12-05T12:00:00Z';
const record = (ean, body = payload()) => ({ ean, httpStatus: 200, checkedAt: now, payload: body });

test('solo publica tablas completas: mantiene ceros, no inventa referencia ni ausencia de alérgenos', () => {
  const body = payload();
  body.nutrilabel.productInformation.nutritionalValues[0].values.forEach(value => { value.servingSize = '100'; });
  const selected = selectHiperberNutrition(body);
  assert.equal(selected.accepted, true);
  assert.match(selected.fields.nutrition, /Sal: 0.45 g/);
  assert.doesNotMatch(selected.fields.nutrition, /Por 100 g/);
  assert.equal(selected.fields.allergens, null);
});

test('rechaza alternativas ambiguas, energía incoherente, unidades incorrectas y preparaciones incompletas', () => {
  const ambiguous = payload(); ambiguous.nutrilabel.productInformation.nutritionalValues[0].values.push(entry('Grasas', 2));
  const badEnergy = payload(); badEnergy.nutrilabel.productInformation.nutritionalValues[0].values[1].valueStr = '800';
  const badUnit = payload(); badUnit.nutrilabel.productInformation.nutritionalValues[0].values[2].measurementUnit = 'mg';
  const incomplete = payload(); incomplete.nutrilabel.productInformation.nutritionalValues[0].values.pop();
  const mixed = payload(); mixed.nutrilabel.productInformation.nutritionalValues.push({ values: [entry('Sal', 1)] });
  for (const body of [ambiguous, badEnergy, badUnit, incomplete, mixed]) {
    const selected = selectHiperberNutrition(body);
    assert.equal(selected.accepted, false);
    assert.deepEqual(selected.fields, { nutrition: null, ingredients: null, allergens: null, conservation: null });
  }
});

test('cada EAN se solicita una vez y las variantes conservan precios de su centro', async () => {
  const products = [{ ean: '123', location_id: '16D', unit_price: 1 }, { ean: '123', location_id: '46D', unit_price: 2 }, { ean: '456' }];
  const calls = [];
  const records = await collectHiperberNutrition(products, { now: () => now, log: () => {}, request: async url => {
    calls.push(url); return url.endsWith('123.json') ? { status: 200, payload: payload() } : { status: 404, payload: null };
  } });
  const counts = applyHiperberNutrition(products, records, { now: Date.parse(now) });
  assert.equal(calls.length, 2); assert.equal(counts.accepted, 1); assert.equal(counts.missing, 1); assert.equal(counts.variantsWithNutrition, 2);
  assert.equal(products[0].nutrition, products[1].nutrition);
  assert.deepEqual(products.slice(0, 2).map(row => row.unit_price), [1, 2]);
  assert.equal(products[2].nutrition, null);
});

test('un fallo del CDN aborta el censo, nunca se convierte en ausencia de datos', async () => {
  await assert.rejects(collectHiperberNutrition([{ ean: '123' }], { request: async () => { throw new Error('HTTP 429'); } }), /429/);
});

test('recalcula la política y limpia datos previos cuando la ficha pasa a ser inválida o desaparece', () => {
  const invalid = payload(); invalid.nutrilabel.productInformation.nutritionalValues[0].values.pop();
  const rows = ['123', '456', null].map(ean => ({ ean, nutrition: 'Dato antiguo', ingredients: 'Antiguo' }));
  applyHiperberNutrition(rows, [record('123', invalid), { ean: '456', httpStatus: 404, checkedAt: now }], { now: Date.parse(now) });
  assert(rows.every(row => row.nutrition === null && row.ingredients === null));
});

test('no aplica cambios si falta un EAN o hay respuestas caducadas, duplicadas o fallidas', () => {
  for (const records of [[], [record('123'), record('123')], [record('123'), { ...record('456'), httpStatus: 503 }],
    [record('123'), { ...record('456'), checkedAt: '2026-12-01T00:00:00Z' }]]) {
    const rows = [{ ean: '123', nutrition: 'Previo' }, { ean: '456', nutrition: 'Previo' }];
    assert.throws(() => applyHiperberNutrition(rows, records, { now: Date.parse(now) }));
    assert(rows.every(row => row.nutrition === 'Previo'));
  }
});
