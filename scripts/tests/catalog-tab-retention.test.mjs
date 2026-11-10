import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { createMultiStorePager } from '../../src/lib/multiStorePager.ts';

const source = readFileSync(new URL('../../src/screens/CatalogScreen.tsx', import.meta.url), 'utf8');
// Run the screen's actual browse state/effect/pagination, with a deterministic
// transport and React hook lifecycle; unrelated auth/UI hooks are excluded.
const state = source.slice(source.indexOf('  const [browse, setBrowse]'), source.indexOf('  const [storeSearchExtra'));
const lifecycle = source.slice(source.indexOf('  const allBrowsePager ='), source.indexOf('  useEffect(() => { setCategories([])'));
const enabled = source.slice(source.indexOf('  const browseEnabled ='), source.indexOf('  const productSortField:'));
const body = ts.transpileModule(`${state}\n${enabled}\n${lifecycle}\nreturn { browse, browseCursor, browseLoading, browseMore, browseError, loadMoreBrowse };`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function harness(initialStore = 'dia') {
  const slots = [], dependencies = [], cleanups = [], effects = [], requests = [];
  const compare = (a, b) => a.unitPrice - b.unitPrice;
  const stores = ['dia', 'mercadona'];
  let cursor = 0;
  let context = { store: initialStore, tab: 'productos', lang: 'es', region: null,
    postalCode: null, lidlStoreId: null, browseOrder: 'priceAsc', identity: 1, glutenOnly: false };
  const react = {
    useState(value) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = value;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!dependencies[i] || deps.some((value, index) => value !== dependencies[i][index])) {
        dependencies[i] = deps;
        effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); });
      }
    },
  };
  const loadBrowsePage = (store, pageCursor, region, postalCode, lidlStoreId, signal, order) => new Promise((resolve, reject) => {
    requests.push({ store, pageCursor, region, postalCode, lidlStoreId, signal, order, resolve, reject });
  });
  const run = new Function('scope', `with (scope) { ${body} }`);
  function render(next = {}) {
    context = { ...context, ...next };
    cursor = 0;
    const result = run({ ...context, ...react, prodQuery: '', isProductPicker: false, accessibleStores: stores,
      activeBrowseKey: JSON.stringify(context, (key, value) => key === 'tab' ? undefined : value),
      GLUTEN_FILTER_STORES: new Set(['dia']), compareActiveProducts: compare,
      createMultiStorePager, loadBrowsePage, peekBrowsePage: () => undefined, AbortController });
    effects.splice(0).forEach(fn => fn());
    return result;
  }
  return { render, requests, async resolve(index, items, nextCursor = null) {
    requests[index].resolve({ items, nextCursor });
    await new Promise(resolve => setImmediate(resolve));
    return render();
  } };
}

const product = id => ({ id: String(id), store: 'dia', unitPrice: id });

test('Dia keeps every loaded page and cursor across Products → Categories → Products', async () => {
  const h = harness();
  h.render();
  let view = await h.resolve(0, [product(1), product(2)], { name: 2, id: '2' });
  view.loadMoreBrowse();
  view = await h.resolve(1, [product(3)], { name: 3, id: '3' });
  const items = view.browse;
  h.render({ tab: 'categorias' });
  view = h.render({ tab: 'productos' });
  assert.equal(view.browse, items);
  assert.deepEqual(view.browseCursor, { name: 3, id: '3' });
  assert.equal(view.browseLoading, false);
  assert.equal(h.requests.length, 2, 'no first-page request on tab changes');
});

test('tab changes preserve an in-flight page; repeated end events start only one request', async () => {
  const h = harness();
  h.render();
  const view = await h.resolve(0, [product(1)], { name: 1, id: '1' });
  view.loadMoreBrowse();
  view.loadMoreBrowse();
  assert.equal(h.requests.length, 2);
  h.render({ tab: 'categorias' }).loadMoreBrowse();
  assert.equal(h.requests[1].signal.aborted, false);
  await h.resolve(1, [product(2)], { name: 2, id: '2' });
  assert.equal(h.render({ tab: 'productos' }).browse.length, 2);
  assert.equal(h.requests.length, 2);
});

test('all individual supermarkets retain their products on category visits', async () => {
  const stores = source.match(/case '[^']+': return renderProductsTab/g).map(s => s.split("'")[1]).filter(s => s !== 'all');
  assert.equal(stores.length, 21);
  for (const store of stores) {
    const h = harness(store);
    h.render();
    const original = await h.resolve(0, [product(1)]);
    h.render({ tab: 'categorias' });
    assert.equal(h.render({ tab: 'productos' }).browse, original.browse, store);
    assert.equal(h.requests.length, 1, store);
  }
});

test('store/location/language/order/account changes still invalidate the browse request', async () => {
  for (const change of [{ store: 'mercadona' }, { region: 'ES-CT' }, { postalCode: '08001' },
    { lang: 'ca' }, { lidlStoreId: 'other' }, { browseOrder: 'priceDesc' }, { identity: 2 }]) {
    const h = harness();
    h.render();
    const old = h.requests[0];
    h.render(change);
    assert.equal(old.signal.aborted, true);
    assert.equal(h.requests.length, 2);
    await h.resolve(0, [product(99)]);
    assert.equal(h.render().browse.length, 0, 'late data from the old context is discarded');
    const view = await h.resolve(1, [product(1)]);
    assert.deepEqual(view.browse.map(p => p.id), ['1']);
  }
});

test('Todos retains its multi-store pager and buffered results across tab changes', async () => {
  const h = harness('all');
  h.render();
  await new Promise(resolve => setImmediate(resolve));
  const requests = [...h.requests];
  for (let i = 0; i < requests.length; i++) await h.resolve(i, [product(i)]);
  await new Promise(resolve => setImmediate(resolve));
  const original = h.render();
  h.render({ tab: 'categorias' });
  const returned = h.render({ tab: 'productos' });
  assert.equal(returned.browse, original.browse);
  assert.equal(returned.browse.length, 2);
  assert.equal(h.requests.length, 2);
});

test('the product pane is always mounted, with hidden content excluded from touch/accessibility', () => {
  const pane = source.slice(source.indexOf('      <View style={[{ position:'), source.indexOf('      {/* Chrome de cristal: al FINAL'));
  assert.match(pane, /tab !== 'productos' && \{ opacity: 0 \}/);
  assert.match(pane, /pointerEvents=\{tab === 'productos' \? 'auto' : 'none'\}/);
  assert.match(pane, /accessibilityElementsHidden=\{tab !== 'productos'\}/);
  assert.match(pane, /<React.Fragment key=\{store\}>\{renderCurrentProducts\(\)\}<\/React.Fragment>/);
  assert.doesNotMatch(source, /tab === 'productos' && renderProductsTab/);
});
