import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

const milk = { id: 'same', store: 'mercadona', name: 'Leche', illustrationUrl: 'https://example.com/milk.png',
  imageUrl: 'https://example.com/milk.jpg', metaLabel: '1 L' };
const stored = ({ imageUrl, ...product }) => ({ ...product, originalImageUrl: imageUrl });
const other = { ...milk, store: 'lidl' };
const carrefour = { ...milk, store: 'carrefour', id: '520664611', name: 'Caldo Carrefour' };
const nodes = (tree) => Array.isArray(tree) ? tree.flatMap(nodes) : !tree || typeof tree !== 'object' ? [] : [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)];
const find = (tree, type) => nodes(tree).find(node => node.type === type);
const categoryNavigation = { exports: {} };
const categoryRouteCode = ts.transpileModule(readFileSync(new URL('../../src/navigation/openCatalogCategory.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
new Function('require', 'module', 'exports', categoryRouteCode)(
  () => ({ getMeta: () => ({ emoji: '🛒', color: '#101010' }) }), categoryNavigation, categoryNavigation.exports,
);

function harness(props = {}) {
  const states = [], effects = [], memos = [], refs = [];
  let cursor = 0, effectCursor = 0, memoCursor = 0, refCursor = 0;
  const confirmed = [];
  const navigated = [], lookups = [];
  let accepts = false;
  const react = {
    useCallback: fn => fn,
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useMemo(fn, deps) {
      const index = memoCursor++;
      if (!memos[index] || deps.some((value, i) => value !== memos[index].deps[i])) memos[index] = { deps, value: fn() };
      return memos[index].value;
    },
    useRef(value) { return refs[refCursor++] ??= { current: value }; },
    useEffect(fn, deps) {
      const index = effectCursor++;
      if (!effects[index] || deps.some((value, i) => value !== effects[index].deps[i])) {
        effects[index]?.cleanup?.();
        effects[index] = { deps, cleanup: fn() };
      }
    },
  };
  const storeKeys = ['mercadona', 'lidl', 'bonarea', 'carrefour'];
  const profile = { lidlStoreId: 'store' };
  const navigation = { navigate: (...args) => navigated.push(args) };
  const deps = {
    'react/jsx-runtime': { jsx, jsxs }, react,
    '@react-navigation/native': { useIsFocused: () => true, useNavigation: () => navigation },
    'react-native': { BackHandler: { addEventListener: () => ({ remove() {} }) }, Modal: 'Modal', View: 'View', Text: 'Text', Pressable: 'Pressable', FlatList: 'FlatList',
      KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'ios' }, Keyboard: { dismiss() {} },
      StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 393, fontScale: 1 }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 34 }) },
    '../api/pantry': { PANTRY_STORES: storeKeys, PANTRY_SEARCH_PAGE_SIZE: 30,
      searchPantryProducts: async (_q, _l, _o, _s, options) => {
        if (options.productIds) lookups.push(options);
        const product = options.store === 'carrefour' ? carrefour : options.store === 'lidl' ? other : milk;
        return { products: [product], hasMore: false };
      } },
    '../api/catalog': { fetchCarrefourCategoryTree: async () => [
      { id: 'food', name: 'Alimentación', children: [{ id: 'milk', name: 'Lácteos' }] },
      { id: 'home', name: 'Hogar', children: [{ id: 'cat20037', name: 'Bazar' }, { id: 'clean', name: 'Limpieza' }] },
      { id: 'other', name: 'Otros', children: [{ id: 'cat260001', name: 'Papelería' }, { id: 'cat20038', name: 'Calzado' }] },
    ] },
    '../constants/stores': { CATALOG_STORE_KEYS: storeKeys, CATALOG_STORES: storeKeys.map(key => ({ key })),
      storesWithLidlSecond: value => value },
    '../constants/regions': { storeInRegion: () => true },
    '../constants/limits': { catalogStoreRequiresPlus: () => false },
    '../lib/pantryLayout': { isPantryImageUrl: url => url?.startsWith('https://') },
    '../navigation/openCatalogCategory': categoryNavigation.exports,
    './StoreProductList': { __esModule: true, default: 'StoreProductList', ProductSelectionContext: { Provider: 'ProductSelectionProvider' } },
    './CatalogCategoryRow': { CatalogCategoryRow: 'CatalogCategoryRow' },
    '../constants/glutenFilterStores': { GLUTEN_FILTER_STORES: new Set(['mercadona', 'lidl', 'bonarea', 'carrefour']) },
    '../constants/colors': { colors: {} }, '../constants/typography': { fonts: {} },
    '../context/LanguageContext': { useTranslation: () => ({ t: key => key, lang: 'es' }) },
    '../context/ProfileContext': { useProfile: () => ({ profile }) },
    '../context/CatalogStoreContext': { useCatalogStore: () => ({ favoriteStore: null }) },
    '../context/ThemeContext': { useThemedStyles: () => ({}) },
    '../hooks/usePantryAddMeasurements': { usePantryAddMeasurements: products => ({ ready: props.measureReady !== false, bounds: new Map(products.map(p => [p.illustrationUrl, { left: .225, top: 0, right: .775, bottom: 1 }])), urls: [], onBounds() {} }) },
    '../hooks/useHeaderTopPadding': { useHeaderTopPadding: () => 52 },
    '../hooks/useTabBarBottomPadding': { useTabBarBottomPadding: () => 90 },
    '../lib/sort': { sortByName: value => value },
    './GlassSurface': { default: 'GlassSurface', glassAvailable: false },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/PantryProductPicker.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => deps[name] ?? name.split('/').at(-1), module, module.exports);
  return {
    render() {
      cursor = 0; effectCursor = 0; memoCursor = 0; refCursor = 0;
      const shell = module.exports.default({ ...props, onConfirm: products => { confirmed.push(products); return accepts; }, onClose() {} });
      const root = find(shell, 'CatalogBrowserStack').props.renderHome();
      return [shell, root.type(root.props)];
    },
    confirmed, navigated, lookups, accept() { accepts = true; },
    dispose() { effects.forEach(effect => effect.cleanup?.()); },
  };
}

test('Carrefour is enabled in the shared selector and replaces the active store', async () => {
  const h = harness();
  try {
    const dropdown = find(h.render(), 'StoreDropdown');
    assert.deepEqual(dropdown.props.stores.map(store => store.key), ['mercadona', 'lidl', 'bonarea', 'carrefour']);
    dropdown.props.onChange('carrefour');
    h.render(); await new Promise(resolve => setTimeout(resolve, 15));
    const tree = h.render();
    assert.equal(find(tree, 'StoreProductList').props.products?.[0]?.store ?? find(tree, 'StoreProductList').props.items?.[0]?.store, 'carrefour');
  } finally { h.dispose(); }
});

test('picker keeps selections across search/store/view changes, toggles them and confirms only on demand', async () => {
  const h = harness();
  try {
    h.render(); await new Promise(resolve => setTimeout(resolve, 15));
    let tree = h.render();
    find(tree, 'StoreProductList').props.selection.onSelect(milk);
    tree = h.render();
    assert.deepEqual([...find(tree, 'StoreProductList').props.selection.selectedKeys], ['mercadona:same']);
    assert.equal(h.confirmed.length, 0);
    find(tree, 'CatalogSearchField').props.onChange('leche');
    find(tree, 'StoreDropdown').props.onChange('lidl');
    tree = h.render(); await new Promise(resolve => setTimeout(resolve, 280));
    tree = h.render();
    find(tree, 'StoreProductList').props.onViewModeChange('grid');
    find(tree, 'StoreProductList').props.selection.onSelect(other);
    tree = h.render();
    assert.equal(find(tree, 'StoreProductList').props.selection.selectedKeys.size, 2);
    const confirm = () => nodes(h.render()).find(node => node.props?.testID === 'pantry-confirm-products');
    confirm().props.onPress();
    await new Promise(setImmediate);
    assert.deepEqual(h.confirmed[0], [stored(milk), stored(other)]);
    assert.equal(find(h.render(), 'StoreProductList').props.selection.selectedKeys.size, 2);
    assert.ok(nodes(h.render()).some(node => node.props?.accessibilityRole === 'alert'));
    find(h.render(), 'StoreProductList').props.selection.onSelect(other);
    h.accept(); confirm().props.onPress();
    await new Promise(setImmediate);
    assert.deepEqual(h.confirmed[1], [stored(milk)]);
  } finally { h.dispose(); }
});


test('picker queues selections directly without a shelf review', async () => {
  const h = harness();
  try {
    h.render(); await new Promise(resolve => setTimeout(resolve, 15));
    find(h.render(), 'StoreProductList').props.selection.onSelect(milk);
    assert.equal(nodes(h.render()).some(node => node.props?.testID === 'pantry-locate-products'), false);
    assert.equal(find(h.render(), 'PantryPlacementReview'), undefined);
    nodes(h.render()).find(node => node.props?.testID === 'pantry-confirm-products').props.onPress();
    await new Promise(setImmediate);
    assert.deepEqual(h.confirmed, [[stored(milk)]]);
  } finally { h.dispose(); }
});

test('opening a category uses catalog navigation and its products share the pantry selection', async () => {
  const h = harness({ section: 'fridge' });
  try {
    let tree = h.render();
    find(tree, 'StoreDropdown').props.onChange('carrefour');
    find(tree, 'CatalogTabSelector').props.onChange('categorias');
    h.render(); await new Promise(setImmediate);
    tree = h.render();
    const list = find(tree, 'FlatList');
    const row = list.props.renderItem({ item: list.props.data[0] });
    row.props.category.onOpen();
    assert.deepEqual(h.navigated, [['SubCategory', {
      categoryName: 'Alimentación', categoryId: undefined, emoji: '🛒', color: '#101010',
      retailer: 'carrefour', subcategories: [{ id: 'milk', name: 'Lácteos' }],
    }]]);

    const { illustrationUrl: _art, ...catalogProduct } = carrefour;
    find(tree, 'ProductSelectionProvider').props.value.onSelect(catalogProduct);
    tree = h.render();
    assert.deepEqual([...find(tree, 'ProductSelectionProvider').props.value.selectedKeys], ['carrefour:520664611']);
    assert.equal(h.confirmed.length, 0);
    h.accept();
    nodes(tree).find(node => node.props?.testID === 'pantry-confirm-products').props.onPress();
    await new Promise(setImmediate);
    assert.deepEqual(h.lookups.map(({ store, productIds }) => [store, productIds]), [['carrefour', ['520664611']]]);
    assert.deepEqual(h.confirmed, [[stored(carrefour)]]);
  } finally { h.dispose(); }
});

test('each product offers only signed shelves and an optional empty choice, including when no signs exist', () => {
  for (const labels of [{}, { 0: { name: 'Desayuno', emoji: '🥣' }, 2: { name: 'Conservas', emoji: null } }]) {
    const h = reviewHarness(labels);
    const byId = id => nodes(h.row()).find(node => node.props?.testID === id);
    byId('pantry-choose-shelf-mercadona:same').props.onPress();
    let choices = nodes(h.row()).filter(node => node.props?.accessibilityRole === 'radio');
    assert.equal(choices.length, Object.keys(labels).length + 1);
    assert.ok(!byId('pantry-shelf-mercadona:same-1'));
    assert.equal(byId('pantry-shelf-none-mercadona:same').props.accessibilityState.checked, true);
    if (labels[2]) {
      byId('pantry-shelf-mercadona:same-2').props.onPress();
      assert.equal(h.choices.get('mercadona:same'), 2);
      assert.equal(byId('pantry-choose-shelf-mercadona:same').props.accessibilityState.expanded, false);
      byId('pantry-choose-shelf-mercadona:same').props.onPress();
      assert.equal(byId('pantry-shelf-mercadona:same-2').props.accessibilityState.checked, true);
      byId('pantry-shelf-none-mercadona:same').props.onPress();
      assert.equal(h.choices.size, 0);
    }
  }
});

test('confirmation queues unmeasured photos immediately', async () => {
  const h = harness({ measureReady: false });
  try {
    h.render(); await new Promise(resolve => setTimeout(resolve, 15));
    find(h.render(), 'StoreProductList').props.selection.onSelect(milk);
    const button = nodes(h.render()).find(node => node.props?.testID === 'pantry-confirm-products');
    assert.notEqual(button.props.disabled, true);
    button.props.onPress();
    await new Promise(setImmediate);
    assert.equal(h.confirmed.length, 1);
  } finally { h.dispose(); }
});

function reviewHarness(labels) {
  let expanded = null;
  const choices = new Map();
  const deps = {
    'react/jsx-runtime': { jsx, jsxs }, react: { useState: () => [expanded, value => { expanded = value; }] },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', FlatList: 'FlatList', StyleSheet: { create: value => value } },
    '../constants/colors': { colors: {} }, '../constants/typography': { fonts: {} },
    '../context/LanguageContext': { useTranslation: () => ({ t: key => key }) },
    '../context/ThemeContext': { useThemedStyles: () => ({}) },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/PantryPlacementReview.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => deps[name] ?? name.split('/').at(-1), module, module.exports);
  return {
    row() {
      const tree = module.exports.default({ products: [milk], shelfLabels: labels, shelfChoices: choices,
        onChooseShelf: (key, shelf) => shelf === null ? choices.delete(key) : choices.set(key, shelf), onBack() {}, onClose() {} });
      return find(tree, 'FlatList').props.renderItem({ item: milk });
    }, choices,
  };
}
