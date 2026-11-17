import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function apiFor(rows, tableName = 'lidl_store_products', otherTables = {}) {
  const calls = [];
  const supabase = { from: (table) => {
    assert.ok(table === tableName || Object.hasOwn(otherTables, table), table);
    calls.push(['from', table]);
    let result = table === tableName ? rows : otherTables[table];
    const get = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);
    const builder = {
      select: (columns) => { calls.push(['select', columns]); return builder; },
      eq: (column, value) => { result = result.filter(row => get(row, column) === value); return builder; },
      neq: (column, value) => { result = result.filter(row => get(row, column) !== value); return builder; },
      not: (column, operator, value) => {
        if (operator === 'in') { const excluded = JSON.parse(`[${value.slice(1, -1)}]`); result = result.filter(row => !excluded.includes(get(row, column))); }
        else if (operator === 'ov') { const excluded = value.slice(1, -1).split(','); result = result.filter(row => !(get(row, column) ?? []).some(id => excluded.includes(id))); }
        else result = result.filter(row => get(row, column) !== value);
        return builder;
      },
      or: (filter) => { calls.push(['or', filter]); result = result.filter(row => !row.regions?.length || row.regions.includes('Cataluña')); return builder; },
      overlaps: (column, values) => { result = result.filter(row => get(row, column).some(value => values.includes(value))); return builder; },
      in: (column, values) => { result = result.filter(row => values.includes(get(row, column))); return builder; },
      returns: () => builder,
      ilike: (column, value) => { result = result.filter(row => get(row, column).includes(value.slice(1, -1))); return builder; },
      order: () => builder,
      range: (start, end) => { result = result.slice(start, end + 1); return builder; },
      abortSignal: (signal) => { calls.push(['signal', signal]); return builder; },
      then: (resolve) => Promise.resolve({ data: result, error: null }).then(resolve),
    };
    return builder;
  } };
  const deps = {
    '../lib/supabase': { supabase },
    '../lib/pantryLayout': { isPantryImageUrl: (url) => typeof url === 'string' && url.startsWith('https://') },
    '../constants/regions': { REGION_ALL: 'ES', REGION_MERCADONA_NAME: { CT: 'Cataluña' } },
    './catalog': { resolveBmLocationId: async () => 'bilbao' },
  };
  const module = { exports: {} };
  const source = readFileSync(new URL('../../src/api/pantry.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  new Function('require', 'module', 'exports', code)(name => { assert.ok(name in deps, name); return deps[name]; }, module, module.exports);
  return { ...module.exports, calls };
}
const row = (id, extras = {}) => ({ store_id: 'ES3572', published: true, product_id: id,
  category_ids: ['milk'], category_name: 'Lácteos', unit_price: 1,
  master: { id, display_name: 'Leche Lidl', display_name_norm: 'leche lidl', published: true,
    thumbnail: 'https://static-product-catalog.lidlplus.com/images/productdata/milk.jpg',
    illustration_url: 'https://example.com/lidl.webp' }, ...extras });

test('Lidl paginates all products within the selected store and category', async () => {
  const rows = [
    ...Array.from({ length: 45 }, (_, i) => row(`no-art-${i}`, { master: { ...row(`no-art-${i}`).master, illustration_url: null } })),
    row('wrong-store', { store_id: 'ES1000' }), row('retired', { published: false }),
    row('retired-master', { master: { ...row('').master, published: false } }),
    row('bread', { category_ids: ['bread'] }),
    ...Array.from({ length: 31 }, (_, i) => row(`${i}_ES`)),
  ];
  const api = apiFor(rows);
  const signal = new AbortController().signal;
  const options = { store: 'lidl', lidlStoreId: 'ES3572', categoryIds: ['milk'] };
  const first = await api.searchPantryProducts('léche %', 'ca', 0, signal, options);
  assert.equal(first.products.length, 30);
  assert.equal(first.products[0].id, 'no-art-0');
  assert.equal(first.products[0].shelfEligible, false);
  assert.equal(first.products[0].store, 'lidl');
  assert.equal(first.products[0].categoryName, 'Lácteos');
  assert.equal(first.products[0].imageUrl, row('').master.thumbnail);
  assert.equal(first.products[0].illustrationUrl, row('').master.thumbnail);
  assert.equal(first.products[0].priceLabel, '');
  assert.equal(first.products[0].unitPrice, null);
  assert.equal(first.products[0].pricePerUnitLabel, null);
  assert.equal(first.hasMore, true);
  assert.deepEqual(api.calls.find(call => call[0] === 'signal'), ['signal', signal]);
  const second = await api.searchPantryProducts('', 'es', 30, undefined, options);
  assert.equal(second.products[0].id, 'no-art-30');
  assert.equal(second.hasMore, true);
  assert.equal((await api.searchPantryProducts('tomate', 'es', 0, undefined, options)).products.length, 0);
});

test('Lidl requires an explicit local store and never silently uses a reference store', async () => {
  const api = apiFor([row('milk')]);
  assert.deepEqual(await api.searchPantryProducts('', 'es', 0, undefined, { store: 'lidl' }), { products: [], hasMore: false });
  assert.equal(api.calls.length, 0);
});

test('confirmation resolves only selected Lidl products from the active store', async () => {
  const api = apiFor([row('unselected'), row('selected'), row('selected', { store_id: 'ES1000' })]);
  const { products } = await api.searchPantryProducts('', 'es', 0, undefined, {
    store: 'lidl', lidlStoreId: 'ES3572', productIds: ['selected'],
  });
  assert.deepEqual(products.map(({ id }) => id), ['selected']);
  assert.equal(products[0].illustrationUrl, row('selected').master.illustration_url);
  assert.equal(products[0].shelfEligible, true);
});

test('gluten filter applies before pagination to the selected store and search', async () => {
  const items = Array.from({ length: 35 }, (_, i) => row(String(i), {
    master: { ...row(String(i)).master, gluten_free_label: i % 2 === 0 },
  }));
  const api = apiFor(items);
  const options = { store: 'lidl', lidlStoreId: 'ES3572', categoryIds: ['milk'], glutenOnly: true };
  const result = await api.searchPantryProducts('leche', 'es', 0, undefined, options);
  assert.equal(result.products.length, 18);
  assert.equal(result.hasMore, false);
  assert.ok(result.products.every((product) => Number(product.id) % 2 === 0));
  const all = await api.searchPantryProducts('leche', 'es', 0, undefined, { ...options, glutenOnly: false });
  assert.equal(all.products.length, 30);
  assert.equal(all.hasMore, true);
});

test('Carrefour includes every category and original-only photos, retaining availability and region filters', async () => {
  const product = (id, extra = {}) => ({ id, published: true, available: true, category_name: 'Lácteos', category_ids: ['milk'],
    display_name: 'Leche Carrefour', display_name_norm: 'leche carrefour', thumbnail: 'https://example.com/original.jpg',
    illustration_url: 'https://example.com/cutout.png', ...extra });
  const api = apiFor([
    ...Array.from({ length: 35 }, (_, i) => product(`excluded-${i}`, { category_ids: ['milk', 'cat20037'] })),
    product('paper', { category_name: 'Papelería' }), product('shoes', { category_ids: ['cat20038'] }),
    product('not-published', { published: false }), product('not-available', { available: false }),
    product('no-image', { illustration_url: null }), product('empty-image', { illustration_url: '' }),
    product('madrid', { regions: ['Madrid'] }), product('other-category', { category_ids: ['bread'] }),
    ...Array.from({ length: 31 }, (_, i) => product(String(i), { regions: i % 2 ? ['Cataluña'] : null })),
  ], 'carrefour_products');
  const options = { store: 'carrefour', region: 'CT', categoryIds: ['milk'] };
  const first = await api.searchPantryProducts('léche %', 'ca', 0, undefined, options);
  assert.equal(first.products.length, 30);
  assert.equal(first.products[0].store, 'carrefour');
  assert.equal(first.products[0].name, 'Leche Carrefour');
  assert.equal(first.products[0].imageUrl, 'https://example.com/original.jpg');
  assert.equal(first.products[0].illustrationUrl, 'https://example.com/cutout.png');
  assert.equal(first.hasMore, true);
  assert.equal((await api.searchPantryProducts('', 'es', 30, undefined, options)).products[0].id, 'excluded-30');
  assert.ok(api.calls.some(call => call[0] === 'or' && call[1].includes('Cataluña')));
  assert.ok(api.PANTRY_STORES.includes('carrefour'));

});


test('Mercadona reads actual contents rather than the container type in search results', async () => {
  const api = apiFor([{ id: '123', display_name: 'Carne picada', display_name_norm: 'carne picada',
    packaging: 'Bandeja', size_instructions: { unit_size: .5, size_format: 'kg' }, published: true,
    thumbnail: 'https://example.com/meat.jpg', illustration_url: 'https://example.com/meat.png' }], 'mercadona_products');
  const result = await api.searchPantryProducts('carne', 'es');
  assert.equal(result.products[0].metaLabel, '500 g');
  assert.ok(api.calls.some(call => call[0] === 'select' && call[1] === '*'));
  assert.equal(api.pantryPackageContents('mercadona', { packaging: 'Botella', size_instructions: { unit_size: 1, size_format: 'L' } }), '1 L');
  assert.equal(api.pantryPackageContents('mercadona', { packaging: 'Botella', size_instructions: { unit_size: .25, size_format: 'L' } }), '250 ml');
  assert.equal(api.pantryPackageContents('mercadona', { packaging: 'Bandeja' }), null);
  for (const value of [0, -1, 'bad', null]) assert.equal(api.pantryPackageContents('mercadona', { size_instructions: { unit_size: value, size_format: 'kg' } }), null);
  assert.equal(api.pantryPackageContents('lidl', { packaging: 'Bandeja' }), null);
  assert.equal(api.pantryPackageContents('lidl', { packaging: '500 g' }), '500 g');
});

test('Ametller searches bilingual illustrated stock and string categories without regional columns', async () => {
  const fruit = { id: '1', display_name: 'Granada', display_name_ca: 'Magrana',
    display_name_norm: 'granada', display_name_ca_norm: 'magrana', published: true, available: true,
    category_ids: ['fruta'], category_name: 'Fruta', thumbnail: 'https://example.com/original.jpg',
    illustration_url: 'https://example.com/cutout.png' };
  const api = apiFor([fruit, { ...fruit, id: '2', illustration_url: null },
    { ...fruit, id: '3', available: false }, { ...fruit, id: '4', category_ids: ['otra'] }], 'ametller_products');
  const result = await api.searchPantryProducts('magrana', 'ca', 0, undefined,
    { store: 'ametller', region: 'CT', categoryIds: ['fruta'] });
  assert.deepEqual(result.products.map(product => [product.id, product.store, product.name]), [['1', 'ametller', 'Magrana'], ['2', 'ametller', 'Magrana']]);
  assert.equal(result.products[0].illustrationUrl, fruit.illustration_url);
  assert.equal(result.products[0].imageUrl, fruit.thumbnail);
  assert.equal(result.hasMore, false);
  assert.ok(!api.calls.some(call => call[0] === 'or'));
});


test('shared pantry browsing includes products without illustrations and keeps their original photos', async () => {
  for (const store of ['mercadona', 'aldi', 'gadis', 'ahorramas', 'carrefour']) {
    const rows = [{ id: '123', display_name: 'Leche', display_name_norm: 'leche', published: true,
      available: true, thumbnail: 'https://example.com/original.jpg', illustration_url: null },
    { id: '124', display_name: 'Leche con ilustración', display_name_norm: 'leche con ilustracion', published: true,
      available: true, thumbnail: 'https://example.com/original.jpg', illustration_url: 'https://example.com/art.png' }];
    const api = apiFor(rows, `${store}_products`);
    const page = await api.searchPantryProducts('', 'es', 0, undefined, { store });
    assert.equal(page.products.length, 2);
    assert.equal(page.products[0].shelfEligible, false);
    assert.equal(page.products[0].illustrationUrl, rows[0].thumbnail);
    assert.equal(page.products[1].shelfEligible, true);
    assert.equal(page.products[1].illustrationUrl, rows[1].illustration_url);
  }
});

test('BM browsing reads artwork from the master for the selected location page', async () => {
  const thumbnail = 'https://example.com/photo.jpg';
  const illustration_url = 'https://example.com/art.png';
  const rows = [
    { id: 'plain', published: true, available: true, location_id: 'bilbao', thumbnail },
    { id: 'art', published: true, available: true, location_id: 'bilbao', thumbnail: null },
    { id: 'other', published: true, available: true, location_id: 'other', thumbnail },
  ];
  const api = apiFor(rows, 'bm_product_locations', { bm_products: [{ id: 'art', illustration_url }] });
  const result = await api.searchPantryProducts('', 'es', 0, undefined, { store: 'bm', postalCode: '48001' });
  assert.deepEqual(result.products.map(({ id, shelfEligible, illustrationUrl }) => [id, shelfEligible, illustrationUrl]), [
    ['plain', false, thumbnail], ['art', true, illustration_url],
  ]);
  assert.deepEqual(api.calls.filter(([op]) => op === 'from'), [['from', 'bm_product_locations'], ['from', 'bm_products']]);
});
