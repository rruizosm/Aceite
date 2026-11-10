import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { memo } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';

function find(node, type) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
  if (node.type === type) return node;
  return (Array.isArray(node.props?.children) ? node.props.children : [node.props?.children])
    .map(child => find(child, type)).find(Boolean);
}

function harness(os = 'ios', pager = null, inheritedSelection) {
  const slots = [], memos = [];
  const layoutDependencies = [], layoutCleanups = [], layoutEffects = [];
  let cursor = 0;
  const pendingCallbacks = [];
  const react = {
    memo, createContext: value => ({ value }),
    useContext: context => context === productList.ProductSelectionContext ? inheritedSelection : pager, useEffect() {},
    useLayoutEffect(fn, deps) {
      const i = cursor++;
      if (!layoutDependencies[i] || deps.some((value, j) => value !== layoutDependencies[i][j])) {
        layoutDependencies[i] = deps;
        layoutEffects.push(() => { layoutCleanups[i]?.(); layoutCleanups[i] = fn(); });
      }
    },
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) { const i = cursor++; if (!(i in slots)) slots[i] = value;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useMemo(fn, deps) { const i = cursor++;
      if (!memos[i] || deps.some((value, index) => value !== memos[i].deps[index])) memos[i] = { deps, value: fn() };
      return memos[i].value;
    },
    useCallback(fn, deps) { return this.useMemo(fn, deps); },
  };
  // React hook imports call functions without a receiver.
  react.useCallback = (fn, deps) => react.useMemo(() => fn, deps);
  const favorites = { products: [], toggleProductFavorite: async () => true };
  const profile = { isPremium: true, loading: false };
  const catalogStore = { glutenOnly: false, setGlutenOnly() {} };
  const cart = { activeCart: null, addToActiveCart() {} };
  const toast = { show() {} };
  const translation = { t: key => key };
  const deps = {
    react, 'react/jsx-runtime': { jsx, jsxs },
    'react-native': { Platform: { OS: os }, StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 393, height: 852 }),
      View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator' },
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector', Gesture: { Pan() {
      const gesture = {};
      for (const name of ['activeOffsetX', 'failOffsetX', 'failOffsetY', 'maxPointers', 'onStart', 'onUpdate', 'onFinalize', 'blocksExternalGesture']) {
        gesture[name] = value => { gesture[name] = value; return gesture; };
      }
      return gesture;
    } } },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' },
      cancelAnimation() {}, useAnimatedStyle: fn => fn,
      useSharedValue: initial => react.useMemo(() => {
        let value = initial;
        return { get: () => value, set: next => { value = next; } };
      }, []),
      withTiming: value => value,
    },
    'react-native-worklets': { scheduleOnRN: callback => pendingCallbacks.push(callback) },
    '../context/CartContext': { useCart: () => cart },
    '../context/ToastContext': { useToast: () => toast },
    '../context/FavoritesContext': { useFavorites: () => favorites },
    '../context/ProfileContext': { useProfile: () => profile },
    '../context/CatalogStoreContext': { useCatalogStore: () => catalogStore },
    '../context/LanguageContext': { useTranslation: () => translation },
    '../context/ThemeContext': { useThemedStyles: () => ({}) },
    '../hooks/useTabBarBottomPadding': { useTabBarBottomPadding: () => 0 },
    '../hooks/useTabBarScroll': { useTabBarScrollOffsetStyle: () => ({}) },
    '../constants/limits': { limitsApply: () => false },
    '../constants/stores': { CATALOG_STORES: [] },
    '../constants/colors': { colors: {} }, '../constants/typography': { fonts: {} },
    './bottom-tabs-pager/PagerNativeScroll': { PagerNativeFlatList: 'FlatList', PagerNativeRecyclingList: 'RecyclingList' },
  };
  const load = file => {
    const source = readFileSync(new URL(`../../src/components/${file}.tsx`, import.meta.url), 'utf8')
      + (file === 'StoreProductList' ? '\nexport { FavoriteSwipeable };' : '');
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(name => deps[name] ?? { __esModule: true, default: name.split('/').at(-1) }, module, module.exports);
    return module.exports;
  };
  const productList = load('StoreProductList');
  return { gridCard: load('ProductGridCard').default,
  flushCallbacks() { pendingCallbacks.splice(0).forEach(callback => callback()); },
  renderSwipe(item, onFavorite) {
    cursor = 0;
    const tree = productList.FavoriteSwipeable({ item, onFavorite, children: 'product' });
    layoutEffects.splice(0).forEach(fn => fn());
    return { gesture: tree.props.gesture,
      offset: () => find(tree, 'AnimatedView').props.style().transform[0].translateX };
  }, render(products, props = {}) {
    cursor = 0;
    const tree = productList.default({ products, keepOrder: true, waitForInitialImages: false, hideToolbar: true, ...props });
    return find(tree, 'FlatList') ?? find(tree, 'RecyclingList');
  } };
}

const first = { store: 'dia', id: '1', name: 'Milk', priceLabel: '1 €' };
const second = { ...first, id: '2', name: 'Bread' };

test('category product lists inherit the pantry selection in both layouts', () => {
  const selection = { selectedKeys: new Set(['dia:1']), canSelect: item => item.id === '1' };
  const h = harness('ios', null, selection);
  for (const viewMode of ['list', 'grid']) {
    const list = h.render([first, second], { viewMode });
    assert.deepEqual(list.props.data, [first]);
    const cell = list.props.renderItem({ item: first, index: 0 });
    assert.equal(cell.props.selection, selection);
    assert.equal(cell.props.active, true);
  }
});

test('appending a page preserves every prop of an existing memoized product cell', () => {
  for (const viewMode of ['list', 'grid']) {
    const h = harness();
    const initial = h.render([first], { viewMode }).props.renderItem({ item: first, index: 0 });
    const appended = h.render([first, second], { viewMode }).props.renderItem({ item: first, index: 0 });
    assert.equal(initial.type.$$typeof, Symbol.for('react.memo'));
    assert.equal(appended.type, initial.type);
    for (const key of Object.keys(initial.props)) assert.equal(appended.props[key], initial.props[key], key);
  }
});

test('changing one quantity preserves the other row and keeps its callback references', () => {
  const h = harness();
  const initialList = h.render([first, second]);
  const initial = initialList.props.renderItem({ item: second, index: 1 });
  const changed = initialList.props.renderItem({ item: first, index: 0 });
  changed.props.onIncrement(first);
  const updatedList = h.render([first, second]);
  assert.equal(updatedList.props.renderItem({ item: first, index: 0 }).props.qty, 1);
  const unaffected = updatedList.props.renderItem({ item: second, index: 1 });
  for (const key of Object.keys(initial.props)) assert.equal(unaffected.props[key], initial.props[key], key);
});

test('a retained inactive list neither scrolls nor asks for another page', () => {
  const h = harness();
  let loads = 0;
  const hidden = h.render([first], { active: false, onEndReached: () => loads++ });
  hidden.props.onEndReached();
  assert.equal(loads, 0);
  assert.equal(hidden.props.tabBarScroll, false);
  assert.equal(hidden.props.scrollEnabled, false);
  h.render([first], { active: true, onEndReached: () => loads++ }).props.onEndReached();
  assert.equal(loads, 1);
});

test('product lists recycle cells; grid keeps its existing native clipping policy', () => {
  for (const os of ['ios', 'android']) {
    const list = harness(os).render([first], { viewMode: 'list' });
    assert.equal(list.type, 'RecyclingList');
    assert.deepEqual(list.props.maintainVisibleContentPosition, { disabled: true });
    assert.equal(list.props.windowSize, undefined, 'no FlatList batching config on the recycler');
    assert.equal(list.props.drawDistance, 1704, 'keep a bounded runway for quick direction reversals');
    const grid = harness(os).render([first], { viewMode: 'grid' });
    assert.equal(grid.type, 'FlatList');
    assert.equal(grid.props.removeClippedSubviews, os === 'android');
  }
});

test('row content and grid image surfaces use plain views instead of native glass effects', () => {
  const h = harness();
  const cell = h.render([first]).props.renderItem({ item: first, index: 0 });
  const row = cell.type.type(cell.props);
  assert.ok(!find(row, 'GlassSurface'));
  assert.ok(find(row, 'View'));
  assert.ok(find(row, 'QuantityStepper'), 'quantity controls are preserved');
  const imageRow = cell.type.type({ ...cell.props, item: { ...first, imageUrl: 'https://www.dia.es/product_images/1/1.jpg' } });
  assert.equal(find(imageRow, 'ProductImage').props.thumbnail, true);
  const grid = h.gridCard({ width: 110, uri: 'https://example.com/image.jpg', name: first.name,
    price: first.priceLabel, offerTag: 'Offer', onPress() {} });
  assert.ok(!find(grid, 'GlassSurface'));
  assert.ok(find(grid, 'ProductImage'));
  assert.equal(find(grid, 'ProductImage').props.thumbnail, true);
});

test('the separator component retains its identity across pagination renders', () => {
  const h = harness();
  const before = h.render([first]);
  const after = h.render([first, second]);
  assert.equal(before.props.ItemSeparatorComponent, after.props.ItemSeparatorComponent);
});

test('only a completed right swipe toggles the favorite and the row always returns to rest', () => {
  const pager = {};
  const h = harness('android', pager);
  const favorites = [];
  const { gesture, offset } = h.renderSwipe(first, product => favorites.push(product));
  assert.equal(gesture.blocksExternalGesture, pager);
  assert.ok(gesture.activeOffsetX > 0 && gesture.failOffsetX < 0);
  assert.deepEqual(gesture.failOffsetY, [-12, 12]);
  for (const [distance, velocity, success, expectedFavorites] of [
    [30, 0, true, 0], [60, 0, false, 0], [60, 0, true, 1], [20, 650, true, 2],
  ]) {
    const event = { translationX: distance, velocityX: velocity };
    gesture.onStart();
    gesture.onUpdate(event);
    assert.equal(offset(), distance);
    gesture.onFinalize(event, success);
    assert.equal(offset(), 0);
    h.flushCallbacks();
    assert.equal(favorites.length, expectedFavorites);
  }
});

test('recycling resets a swipe and rejects a late favorite completion from the previous product', () => {
  const h = harness();
  const favorites = [];
  const onFavorite = product => favorites.push(product);
  const old = h.renderSwipe(first, onFavorite);
  const swipe = { translationX: 60, velocityX: 0 };
  old.gesture.onStart();
  old.gesture.onUpdate(swipe);
  assert.equal(h.renderSwipe(first, onFavorite).offset(), 60, 'ordinary rerenders preserve the drag');
  old.gesture.onFinalize(swipe, true);
  old.gesture.onStart();
  old.gesture.onUpdate(swipe);
  const replacement = { ...first, store: 'mercadona' };
  const reused = h.renderSwipe(replacement, onFavorite);
  assert.equal(reused.offset(), 0);
  reused.gesture.onFinalize(swipe, true);
  h.flushCallbacks();
  assert.deepEqual(favorites, []);
  reused.gesture.onStart();
  reused.gesture.onFinalize(swipe, true);
  h.flushCallbacks();
  assert.deepEqual(favorites, [replacement]);
});

test('recycling separates promotional and price-change rows without mixing store identities', () => {
  const list = harness().render([first]);
  const type = list.props.getItemType;
  assert.notEqual(type(first), type({ ...first, offerTag: 'CLUB Dia' }));
  assert.notEqual(type(first), type({ ...first, priceChange: {} }));
  assert.notEqual(type({ ...first, offerTag: 'CLUB Dia' }), type({ ...first, offerTag: 'CLUB Dia', priceChange: {} }));
  assert.notEqual(list.props.keyExtractor(first), list.props.keyExtractor({ ...first, store: 'mercadona' }));
});
