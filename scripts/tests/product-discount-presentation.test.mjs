import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');
function load(path, require) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, require });
  return module.exports;
}
const adapters = load('lib/productAdapters.ts', () => ({}));
const base = { id: '1', displayName: 'Producto', unitPrice: 26.94, promoPrice: 24.25,
  promoBasePrice: 26.94, pricePerUnit: null, categoryName: 'Alimentación' };

for (const promoName of ['Precio rebajado', 'Preu rebaixat']) {
  test(`Bonpreu carries effective and previous prices immediately: ${promoName}`, () => {
    const product = adapters.bonpreuToUI({ ...base, promoName });
    assert.equal(product.unitPrice, 24.25);
    assert.equal(product.priceLabel, '24,25 €');
    assert.equal(product.promotionPreviousPrice, 26.94);
    assert.equal(product.offerTag, promoName);
  });
}
test('Bonpreu never treats second-unit offers or invalid reductions as immediate discounts', () => {
  for (const overrides of [{ promoName: '2ª unidad -50%' },
    { promoName: 'Precio rebajado', promoBasePrice: 24.25 },
    { promoName: 'Precio rebajado', promoBasePrice: null }]) {
    const product = adapters.bonpreuToUI({ ...base, ...overrides });
    assert.equal(product.unitPrice, base.unitPrice);
    assert.equal(product.promotionPreviousPrice, null);
  }
});

test('Bonpreu offer browsing projects promotion fields and returns the reduced price', async () => {
  let columns;
  const row = { id: '1', display_name: 'Producto', unit_price: 26.94,
    promo_price: 24.25, promo_base_price: 26.94, promo_name: 'Precio rebajado' };
  const query = new Proxy({}, { get: (_, key) => key === 'then'
    ? (resolve) => resolve({ data: [row], error: null })
    : (...args) => { if (key === 'select') columns = args[0]; return query; } });
  const catalog = load('api/catalog.ts', (path) => {
    if (path === '../lib/supabase') return { supabase: { from: () => query } };
    if (path === '../lib/productAdapters') return adapters;
    if (path === '../i18n') return { getLanguage: () => 'es' };
    return {};
  });
  const page = await catalog.fetchBonpreuOffers(null);
  for (const name of ['promo_price', 'promo_base_price', 'promo_name', 'promo_name_ca']) {
    assert.ok(columns.split(',').map((column) => column.trim()).includes(name));
  }
  assert.equal(page.items[0].prevPrice, 26.94);
  assert.equal(page.items[0].product.unitPrice, 24.25);
});

test('the first detail price render includes the cached weekly change, without awaiting an effect', () => {
  const element = (type, props) => ({ type, props });
  const PriceLine = load('components/ProductPriceLine.tsx', (path) => {
    if (path === 'react') return { useState: () => [null, () => {}], useEffect: () => {} };
    if (path === 'react/jsx-runtime') return { jsx: element, jsxs: element };
    if (path === 'react-native') return { View: 'View', Text: 'Text', StyleSheet: { create: (s) => s } };
    if (path.endsWith('/catalogRequestCache')) return { peekCatalogRequest: () => ({ previousPrice: 3, direction: 'down' }) };
    if (path.endsWith('/catalog')) return { productPriceChangeKey: () => 'scoped-key' };
    if (path.endsWith('/colors')) return { colors: {} };
    if (path.endsWith('/typography')) return { fonts: {} };
    if (path.endsWith('/ThemeContext')) return { useThemedStyles: (factory) => factory() };
    if (path.endsWith('/LanguageContext')) return { useTranslation: () => ({ t: (key) => key }) };
    if (path.endsWith('/ProfileContext')) return { useProfile: () => ({ profile: {} }) };
    throw new Error(path);
  }).default;
  const tree = JSON.stringify(PriceLine({ store: 'esclat', productId: '1', price: '2,00 €' }));
  assert.ok(tree.includes('3,00 €'));
  assert.ok(tree.includes('product.priceChange.down'));
});

test('both card modes share immediate reduction prices, without adding an empty percentage', () => {
  const source = read('components/StoreProductList.tsx');
  assert.match(source, /const priceChange = item\.promotionPreviousPrice != null/);
  assert.match(source, /priceChange=\{priceChange \?/);
  assert.match(source, /!compactSelection && priceChange \?/);
  assert.match(source, /priceChange\.pctLabel \? <Text/);
  const modal = read('components/StoreProductModal.tsx');
  assert.match(modal, /<ProductDetailPresentation [^>]*priceReady=\{priceReady\}/);
  assert.match(read('components/ProductDetailPresentation.tsx'), /if \(photoReady && nutritionReady && priceReady\) setRevealed\(true\)/);
});


test('offers across every retailer retain confirmed previous prices and reject non-discount promotion kinds', () => {
  const source = ts.createSourceFile('OffersScreen.tsx', read('screens/OffersScreen.tsx'),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let mapper;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'products') {
      mapper = node.initializer.arguments[0].getText(source);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(mapper);
  const output = ts.transpileModule(`const run = ${mapper}; result = run();`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stores = ['esclat', 'carrefour', 'bonarea', 'consum', 'dia', 'sorli', 'eroski',
    'caprabo', 'condis', 'ametller', 'aldi', 'lidl', 'gadis', 'froiz', 'ahorramas',
    'hiperdino', 'alcampo', 'plusfresc', 'bm', 'eljamon'];
  const items = stores.map((store) => ({ product: { store, unitPrice: 2 }, prevPrice: 3 }));
  items.push({ product: { store: 'carrefour', unitPrice: 2 }, prevPrice: 3, promotionKinds: ['second_unit'] });
  items.push({ product: { store: 'bonarea', unitPrice: 2 }, prevPrice: null });
  const context = { items, result: null, euro: String, t: () => '' };
  vm.runInNewContext(output, context);
  for (const product of context.result.slice(0, stores.length)) assert.equal(product.promotionPreviousPrice, 3);
  assert.equal(context.result.at(-2).promotionPreviousPrice, null);
  assert.equal(context.result.at(-1).promotionPreviousPrice, null);
});
