import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/lib/repeatPurchase.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { filterRepeatedPurchase } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('una compra mixta omite Lidl solo para la persona sin Plus', () => {
  const items = [{ storeKey: 'lidl', productName: 'Lidl' }, { storeKey: 'mercadona', productName: 'Otro' }];
  assert.deepEqual(filterRepeatedPurchase(items, false), { items: [items[1]], skippedLidl: 1 });
  assert.deepEqual(filterRepeatedPurchase(items, true), { items, skippedLidl: 0 });
  assert.equal(items.length, 2);
});

test('una compra solo de Lidl no carga nada sin Plus', () => {
  assert.deepEqual(filterRepeatedPurchase([{ storeKey: 'lidl' }], false), { items: [], skippedLidl: 1 });
  assert.deepEqual(filterRepeatedPurchase([], false), { items: [], skippedLidl: 0 });
});
