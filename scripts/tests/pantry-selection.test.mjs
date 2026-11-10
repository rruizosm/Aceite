import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

function load(path, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)((name) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const layout = load('../../src/lib/pantryLayout.ts');
const limits = load('../../src/constants/limits.ts');
const stores = load('../../src/constants/stores.ts', {
  'react-native': { Image: { resolveAssetSource: () => ({ uri: 'logo' }) } },
  'expo-image': { Image: {} },
  ...Object.fromEntries([...readFileSync(new URL('../../src/constants/stores.ts', import.meta.url), 'utf8')
    .matchAll(/require\('([^']+)'\)/g)].map((match, index) => [match[1], index + 1])),
});
const milk = { id: '10699', name: 'Leche', shelfEligible: true, illustrationUrl: 'https://example.com/milk.webp' };
const cartonGeometry = { visibleBounds: { left: .225, top: 0, right: .775, bottom: 1 }, boundsImageUrl: milk.illustrationUrl };
const measuredDefault = (index, shelfCount = 3) => layout.compactPantryRow(
  Array.from({ length: index % 5 + 1 }, () => ({ x: 0, y: 0, size: .28, visibleBounds: cartonGeometry.visibleBounds })),
  Math.floor(index / 5) % shelfCount, shelfCount).at(-1);
const item = { instanceId: 'milk-1', product: milk, ...cartonGeometry, ...measuredDefault(0) };

function harness(initialItems = [item], options = {}) {
  const state = [];
  let cursor = 0;
  let memoCursor = 0;
  let refCursor = 0;
  const refs = [];
  const memos = [];
  const stock = {
    pantry: { items: initialItems, shelfCount: options.shelfCount ?? 3, writes: 0 },
    fridge: { items: options.fridgeItems ?? [], shelfCount: options.shelfCount ?? 3, writes: 0 },
  };
  const actions = Object.fromEntries(Object.entries(stock).map(([section, store]) => [section, {
    removeShelf: (index) => {
      const next = layout.removePantryShelf(store, index);
      if (next === store) return;
      Object.assign(store, next);
      store.writes++;
    },
    setShelfLabel: (index, label) => {
      store.shelfLabels = layout.updatePantryShelfLabel(store, index, label).shelfLabels;
      store.writes++;
    },
    setImageBounds: (url, bounds) => {
      const next = layout.updatePantryImageBounds(store.items, url, bounds);
      if (next === store.items) return;
      store.items = layout.normalizePantryItems(next, store.shelfCount);
      store.writes++;
    },
    addShelf: () => { store.shelfCount++; store.items = layout.normalizePantryItems(store.items, store.shelfCount); store.writes++; },
    update: (fn) => {
      const changed = fn(store.items);
      if (changed === store.items) return;
      store.items = layout.normalizePantryItems(changed, store.shelfCount);
      store.writes++;
    },
  }]));
  const cartWrites = [];
  const productRequests = [];
  const nativeGesture = () => ({
    requireExternalGestureToFail(pager) { this.waitsFor = pager; return this; },
    blocksExternalGesture(pager) { this.blocks = pager; return this; },
  });
  const { PantryScreenContent, default: PantryScreen } = load('../../src/screens/PantryScreen.tsx', {
    'react/jsx-runtime': { jsx, jsxs },
    react: {
      memo: (fn) => fn, useContext: () => options.pager ?? null, useCallback: (fn) => fn,
      useEffect: fn => { options.effects?.push(fn); },
      useRef: (initial) => { const index = refCursor++; return refs[index] ??= { current: initial }; },
      useMemo: (fn, deps) => {
        const index = memoCursor++;
        if (!memos[index] || deps.some((dep, i) => !Object.is(dep, memos[index].deps[i]))) {
          memos[index] = { deps, value: fn() };
        }
        return memos[index].value;
      },
      useState: (initial) => {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
    },
    '@react-navigation/native': { useNavigation: () => ({ navigate() {} }) },
    '@expo/vector-icons/Ionicons': 'Icon',
    'expo-blur': { BlurTargetView: 'View' },
    'react-native': { Animated: { View: 'View', timing: () => ({ start: (done) => done?.({ finished: true }), stop() {} }), Value: class { interpolate() { return 0; } }, ValueXY: class { setValue(value) { this.point = value; } getTranslateTransform() { return [{ translateX: this.point?.x ?? 0 }, { translateY: this.point?.y ?? 0 }]; } } }, Alert: { alert: (...args) => options.alerts?.push(args) }, ActivityIndicator: 'ActivityIndicator', Keyboard: { dismiss() {} }, Platform: { OS: 'ios' },
      Pressable: 'Pressable', ScrollView: 'ScrollView', SectionList: 'SectionList', Image: 'Image', Text: 'Text', View: 'View',
      StyleSheet: { create: (styles) => styles }, useWindowDimensions: () => ({ fontScale: 1 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) },
    'react-native-gesture-handler': { Gesture: { Native: nativeGesture }, GestureDetector: 'GestureDetector' },
    '../components/bottom-tabs-pager/PagerGestureContext': { PagerGestureContext: {} },
    '../components/PantryProductPicker': props => jsx('PantryProductPicker', { ...props,
      onConfirm: (products, choices, bounds = new Map(products.map(product => [product.illustrationUrl, cartonGeometry.visibleBounds]))) => props.onConfirm(products, choices, bounds),
      onAddPurchase: (products, bounds = new Map(products.map(({ product }) => [product.illustrationUrl, cartonGeometry.visibleBounds]))) => props.onAddPurchase(products, bounds),
    }),
    '../components/PantryPendingProduct': 'PantryPendingProduct',
    '../../assets/stores/mercadona.png': 1,
    '../../assets/stores/lidl.png': 2,
    '../../assets/stores/bonarea.png': 3,
    '../components/PantryPendingPopover': props => jsx('PendingPopover', { ...props, accessibilityElementsHidden: !props.open }),
    '../components/PantryShelf': 'PantryShelf',
    '../components/PantryImageBoundsProbe': 'PantryImageBoundsProbe',
    '../lib/prefetchProductImages': { prefetchPantryImages: uris => {
      options.prefetches?.push(uris);
      return () => { options.cancelledPrefetches?.push(uris); };
    } },
    '../components/PantryProductFocus': 'PantryProductFocus',
    '../components/PantryNoteButton': 'PantryNoteButton',
    '../components/PantryExpiryAlarm': 'PantryExpiryAlarm',
    '../hooks/usePantryToday': { usePantryToday: () => '2026-10-27' },
    '../hooks/useReducedMotion': { useReducedMotion: () => true },
    '../components/StoreProductModal': 'StoreProductModal',
    '../components/PantryWoodBackground': 'PantryWoodBackground',
    '../components/PantryFridge': 'PantryFridge',
    '../components/PaywallModal': 'PaywallModal',
    '../constants/limits': limits,
    '../components/SlidingSegments': 'SlidingSegments',
    '../components/PantryCupboardIcon': 'PantryCupboardIcon',
    '../components/ProductImage': 'ProductImage',
    '../constants/colors': { colors: { white: '#fff', paper: '#fbf6ee' } },
    '../constants/typography': { fonts: {} },
    '../context/LanguageContext': { useTranslation: () => ({ t: (key) => key }) },
    '../api/catalog': { fetchLidlProduct: async (id, storeId) => {
      productRequests.push({ id, storeId });
      if (options.fetchError) throw new Error('offline');
      return { id, displayName: 'Leche Lidl', thumbnail: 'https://example.com/lidl.jpg', unitPrice: 1.5, categoryName: 'Lácteos' };
    }, fetchCarrefourProduct: async (id, region) => {
      productRequests.push({ id, region });
      if (options.fetchError) throw new Error('offline');
      return { id, displayName: 'Caldo Carrefour', thumbnail: 'https://example.com/carrefour.jpg', unitPrice: 1.95, categoryName: 'Sopas' };
    }, fetchProductMirror: async () => ({ wh: 'bcn1', categoryName: 'Lácteos' }) },
    '../api/mercadona': { fetchProduct: async (id, wh) => {
      productRequests.push({ id, wh });
      if (options.fetchError) throw new Error('offline');
      return { id, display_name: milk.name, thumbnail: 'https://example.com/photo.jpg',
        price_instructions: { unit_price: '1.25' }, categories: [{ name: 'Leche y huevos' }] };
    } },
    '../context/ProfileContext': { useProfile: () => ({ isPremium: options.isPremium ?? true, profile: { lidlStoreId: 'ES3572', region: 'CT' } }) },
    '../context/CartContext': { useCart: () => ({ hydrated: options.hydrated !== false, activeCart: options.noCart ? null : { groupId: options.groupId ?? 'home', groupName: 'Casa' },
      addToActiveCart: async (items) => {
        if (options.cartError) throw new Error('cart failure');
        cartWrites.push(...items);
      } }) },
    '../context/AuthContext': { useAuth: () => ({ session: { user: { id: options.userId ?? 'test-user' } } }) },
    '../context/ThemeContext': { useThemedStyles: (factory) => factory(), useTheme: () => ({ scheme: 'light' }) },
    '../context/FloatingNavigationContext': { usePendingNavigation: active => { options.navigationRequests?.push(active); return { style: {}, setOpen() {} }; } },
    '../hooks/useTabBarBottomPadding': { useTabBarBottomPadding: (designPadding) => designPadding + 84 },
    '../hooks/usePantryInventory': { usePantryInventory: (_userId, section = 'pantry') => {
      options.inventoryReads?.push(section);
      return ({ ...stock[section],
      ready: !options.unready?.includes(section), loadError: options.loadErrors?.includes(section),
      saveError: options.saveErrors?.includes(section), ...actions[section] }); } },
    '../lib/pantryLayout': layout,
    '../constants/stores': stores,
    '../lib/pantryExpiryNotifications': { syncPantryExpiryNotifications: async () => {} },
  });
  return { owner: () => PantryScreen(), render: () => { cursor = 0; memoCursor = 0; refCursor = 0; return PantryScreenContent({ userId: 'test-user', groupId: options.groupId ?? 'home' }); },
    saved: (section = 'pantry') => stock[section].items,
    writes: (section = 'pantry') => stock[section].writes,
    shelfCount: (section = 'pantry') => stock[section].shelfCount, cartWrites, productRequests };
}

function nodes(element, includeHidden = false) {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap((child) => nodes(child, includeHidden));
  if (!includeHidden && element.props?.accessibilityElementsHidden) return [];
  if (typeof element.type === 'function') return nodes(element.type(element.props), includeHidden);
  const children = element.type === 'SectionList' ? [element.props.ListHeaderComponent,
    element.props.sections.map((section) => [element.props.renderSectionHeader({ section }),
      section.data.slice(0, element.props.initialNumToRender).map((item, index) => element.props.renderItem({ item, index, section }))]),
    element.props.ListFooterComponent, !element.props.sections.length && element.props.ListEmptyComponent]
    : element.type === 'PantryFridge' ? element.props.footer : element.props?.children;
  return [element, ...nodes(children, includeHidden)];
}
const byId = (tree, id) => nodes(tree).find((node) => node.props.testID === id);
const byType = (tree, type) => nodes(tree).find((node) => node.type === type);
const selectorFor = (tree, key) => nodes(tree).find((node) => node.type === 'SlidingSegments'
  && node.props.segments.some((segment) => segment.key === key));

test('switching pantry views preserves stock and list actions target only the selected copy', () => {
  const second = { ...item, instanceId: 'milk-2', ...measuredDefault(1) };
  const h = harness([item, second]);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  const list = h.render();
  assert.equal(byType(list, 'PantryShelf'), undefined);
  assert.ok(byId(list, 'pantry-list-item-milk-1'));
  assert.ok(byId(list, 'pantry-list-item-milk-2'));
  assert.equal(h.writes(), 0);
  byId(list, 'pantry-list-item-milk-2').props.onPress();
  byType(h.render(), 'PantryProductFocus').props.onFinish();
  assert.deepEqual(h.saved(), [item]);
  selectorFor(h.render(), 'cupboard').props.onChange('cupboard');
  assert.deepEqual(byType(h.render(), 'PantryShelf').props.items, [item]);
  assert.equal(h.writes(), 1);
});

test('list rows use original photos without falling back to shelf illustrations in either section', () => {
  const originalImageUrl = 'https://example.com/original.jpg';
  const original = { ...item, product: { ...item.product, originalImageUrl } };
  for (const section of ['pantry', 'fridge']) {
    const h = harness([original], { fridgeItems: [original] });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    const row = byId(h.render(), `${section}-list-item-${original.instanceId}`);
    assert.equal(byType(row, 'ProductImage').props.uri, originalImageUrl);
    assert.equal(h.writes(section), 0);
  }
  const h = harness([item]);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  assert.equal(byType(byId(h.render(), `pantry-list-item-${item.instanceId}`), 'ProductImage').props.uri, '');
});

test('Despensa and Nevera have separate content without changing saved pantry products', () => {
  const h = harness([item]);
  const initial = h.render();
  assert.equal(byId(initial, 'pantry-view-title'), undefined);
  assert.ok(selectorFor(initial, 'cupboard'));
  assert.ok(nodes(byId(initial, 'pantry-header')).includes(selectorFor(initial, 'fridge')));
  assert.ok(nodes(byId(initial, 'pantry-header')).includes(selectorFor(initial, 'cupboard')));
  assert.ok(!nodes(byType(initial, 'ScrollView')).includes(selectorFor(initial, 'cupboard')));
  selectorFor(initial, 'fridge').props.onChange('fridge');
  const fridge = h.render();
  assert.ok(byId(fridge, 'pantry-fridge'));
  assert.equal(byType(fridge, 'PantryShelf'), undefined);
  assert.ok(selectorFor(fridge, 'cupboard'));
  assert.equal(selectorFor(fridge, 'cupboard').props.segments[0].accessibilityLabel, 'pantry.fridgeView');
  assert.equal(h.writes(), 0);
  selectorFor(fridge, 'fridge').props.onChange('pantry');
  assert.deepEqual(byType(h.render(), 'PantryShelf').props.items, [item]);
  assert.equal(h.writes(), 0);
});

test('pantry shows food and edit buttons at the lower right in both views', () => {
  const h = harness();
  const cupboard = h.render();
  const add = byId(cupboard, 'pantry-add-product');
  const edit = byId(cupboard, 'pantry-edit');
  assert.equal(add.props.accessibilityLabel, 'pantry.addProduct');
  assert.equal(edit.props.accessibilityLabel, 'pantry.editPantry');
  assert.equal(edit.props.disabled, false);
  assert.equal(typeof edit.props.onPress, 'function');
  assert.equal(add.props.style({ pressed: false })[0].width, 44);
  assert.equal(edit.props.style({ pressed: false })[0].width, 44);
  assert.equal(add.props.children.props.style[0].width, 34.32);
  assert.equal(edit.props.children.props.style[0].width, 34.32);
  assert.equal(add.props.children.props.children.props.size, 16.5);
  assert.equal(edit.props.children.props.children.props.size, 15.4);
  const actionRow = byId(cupboard, 'pantry-floating-actions');
  assert.ok(Math.abs(Object.assign({}, ...actionRow.props.style).bottom + (44 - 34.32) / 2 - 84 - 10) < 1e-9);
  assert.equal(byType(cupboard, 'PantryShelf').props.showAddSlots, false);
  selectorFor(cupboard, 'cupboard').props.onChange('list');
  assert.ok(byId(h.render(), 'pantry-add-product'));
  byId(h.render(), 'pantry-add-product').props.onPress();
  assert.equal(byId(h.render(), 'pantry-add-product'), undefined);
  byType(h.render(), 'PantryProductPicker').props.onClose();
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(byId(h.render(), 'pantry-edit'), undefined);
  assert.equal(byId(h.render(), 'pantry-add-product'), undefined);
  assert.ok(byId(h.render(), 'fridge-list'));
  assert.ok(byId(h.render(), 'fridge-add-product'));
  assert.ok(byId(h.render(), 'fridge-edit'));
});

test('pencil locks products, stale gesture callbacks and adding in cupboard and list until done', () => {
  const h = harness();
  const initial = h.render();
  const staleShelf = byType(initial, 'PantryShelf');
  const staleAdd = byId(initial, 'pantry-add-product');
  byId(initial, 'pantry-edit').props.onPress();
  const editing = h.render();
  assert.equal(byType(editing, 'PantryShelf').props.editingLabels, true);
  assert.equal(byId(editing, 'pantry-add-product').props.disabled, true);
  assert.equal(byId(editing, 'pantry-add-shelf').props.disabled, true);
  assert.equal(byId(editing, 'pantry-edit').props.accessibilityState.selected, true);
  staleShelf.props.onSelect(item.instanceId);
  staleShelf.props.onPlace(item.instanceId, layout.pantrySlotPlacement(3, 1));
  staleAdd.props.onPress();
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  const row = byId(h.render(), 'pantry-list-item-milk-1');
  assert.equal(row.props.disabled, true);
  row.props.onPress();
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  assert.equal(h.writes(), 0);
  assert.deepEqual(h.saved(), [item]);
  byId(h.render(), 'pantry-edit').props.onPress();
  byId(h.render(), 'pantry-list-item-milk-1').props.onPress();
  assert.ok(byType(h.render(), 'PantryProductFocus'));
});

test('shelf labels stay independent from products and appear in list locations', () => {
  const h = harness();
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  byId(h.render(), 'pantry-edit').props.onPress();
  const shelf = byType(h.render(), 'PantryShelf');
  assert.ok(shelf, 'starting from list opens the cupboard editor');
  shelf.props.onChangeShelfLabel(0, { name: 'Desayunos', emoji: '🥣' });
  assert.deepEqual(h.saved(), [item]);
  assert.equal(h.writes(), 1);
  byId(h.render(), 'pantry-edit').props.onPress();
  assert.deepEqual(byType(h.render(), 'PantryShelf').props.shelfLabels, { 0: { name: 'Desayunos', emoji: '🥣' } });
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  const listLabel = byId(h.render(), 'pantry-list-item-milk-1').props.accessibilityLabel;
  assert.match(listLabel, /pantry.oneUnit/);
  assert.doesNotMatch(listLabel, /Desayunos/, 'shelf labels do not replace the independent kitchen location');
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(h.writes('fridge'), 0);
  selectorFor(h.render(), 'fridge').props.onChange('pantry');
  assert.equal(byId(h.render(), 'pantry-add-product').props.disabled, false);
});

test('the button below the shelves adds successive usable shelves without moving existing items', () => {
  const h = harness();
  const initial = h.render();
  const order = nodes(byType(initial, 'ScrollView'));
  assert.ok(order.indexOf(byId(initial, 'pantry-add-shelf')) > order.indexOf(byType(initial, 'PantryShelf')));
  for (const shelfCount of [4, 5]) {
    byId(h.render(), 'pantry-add-shelf').props.onPress();
    const shelf = byType(h.render(), 'PantryShelf');
    assert.equal(shelf.props.shelfCount, shelfCount);
    assert.deepEqual(h.saved()[0], item);
    assert.equal(shelf.props.showAddSlots, false);
    assert.equal(shelf.props.onAddAt, undefined);
    byId(h.render(), 'pantry-add-product').props.onPress();
    byType(h.render(), 'PantryProductPicker').props.onConfirm([milk]);
    assert.equal(h.saved().at(-1).shelfIndex, 0);
  }
  assert.equal(h.saved().length, 3);
});

test('opening and closing focus keep shelf layout and saved positions unchanged', () => {
  const h = harness();
  const initial = h.render();
  const before = byType(initial, 'ScrollView');
  const shelf = byType(initial, 'PantryShelf');
  shelf.props.onSelect(item.instanceId);
  const selected = h.render();
  const after = byType(selected, 'ScrollView');
  assert.deepEqual(after.props.contentContainerStyle, before.props.contentContainerStyle);
  assert.deepEqual(nodes(after).map((node) => node.type), nodes(before).map((node) => node.type));
  assert.equal(byId(after, 'pantry-selection-tools'), undefined);
  assert.equal(byId(selected, 'pantry-selection-tools'), undefined);
  const focus = byType(selected, 'PantryProductFocus');
  assert.equal(focus.props.product, milk);
  assert.equal(byType(after, 'PantryProductFocus'), undefined);
  focus.props.onReady();
  assert.equal(byType(h.render(), 'PantryShelf').props.hiddenId, item.instanceId);
  assert.equal(h.writes(), 0);
  assert.deepEqual(h.saved(), [item]);
  focus.props.onClose();
  const finished = h.render();
  assert.equal(byType(finished, 'PantryProductFocus'), undefined);
  assert.equal(byType(finished, 'PantryShelf').props.hiddenId, null);
  assert.equal(h.writes(), 0);
  assert.deepEqual(byType(finished, 'ScrollView').props.contentContainerStyle, before.props.contentContainerStyle);
});

test('the pantry product information button opens its Mercadona detail without changing the pantry', () => {
  const h = harness();
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  assert.equal(typeof focus.props.onShowDetails, 'function');
  focus.props.onShowDetails();
  const opened = h.render();
  const detail = byType(opened, 'StoreProductModal');
  assert.equal(byType(byType(opened, 'PantryProductFocus').props.children, 'StoreProductModal'), detail,
    'catalog details must be presented from inside the active focus modal on iOS');
  assert.deepEqual(detail.props.target, { store: 'mercadona', id: milk.id });
  assert.deepEqual(h.saved(), [item]);
  assert.equal(h.writes(), 0);
  detail.props.onClose();
  assert.equal(byType(h.render(), 'StoreProductModal').props.target, null);
  assert.ok(byType(h.render(), 'PantryProductFocus'));
});

test('the focused product panel shows an accessible supermarket logo beside the name and an information control', () => {
  const source = readFileSync(new URL('../../src/components/PantryProductFocus.tsx', import.meta.url), 'utf8');
  assert.match(source, /styles\.nameRow[\s\S]*STORE_META\[product\.store \?\? 'mercadona'\]\.icon[\s\S]*accessibilityLabel=\{STORE_META\[product\.store \?\? 'mercadona'\]\.name\}/);
  assert.match(source, /styles\.nameRow[\s\S]*styles\.name[\s\S]*testID="pantry-focus-details"/);
  assert.match(source, /name="information-circle-outline"/);
});

test('adding a product preserves the existing scene and opens no selection toolbar', () => {
  const h = harness();
  const initial = h.render();
  const padding = byType(initial, 'ScrollView').props.contentContainerStyle;
  byId(initial, 'pantry-add-product').props.onPress();
  const picker = byType(h.render(), 'PantryProductPicker');
  picker.props.onConfirm([milk]);
  const added = h.render();
  assert.equal(h.saved().length, 2);
  assert.equal(h.saved()[1].shelfIndex, 0);
  assert.deepEqual(h.saved()[0], item);
  assert.deepEqual(byType(added, 'ScrollView').props.contentContainerStyle, padding);
  assert.equal(byId(added, 'pantry-remove'), undefined);
  assert.equal(byId(added, 'pantry-finish'), undefined);
  assert.equal(byType(added, 'PantryProductFocus'), undefined);
});

test('new catalog stock waits in the tray regardless of available shelf space', () => {
  for (const count of [0, 5, 10, 15]) {
    const existing = Array.from({ length: count }, (_, i) => ({ ...item, instanceId: `old-${i}`, ...measuredDefault(i) }));
    const h = harness(existing);
    byId(h.render(), 'pantry-add-product').props.onPress();
    assert.equal(byType(h.render(), 'PantryProductPicker').props.onConfirm([milk]), true);
    const saved = h.saved().find(entry => !existing.some(old => old.instanceId === entry.instanceId));
    assert.equal(saved.awaitingPlacement, true);
    assert.equal(saved.pendingPlacement, true);
    assert.deepEqual(byType(h.render(), 'PantryShelf').props.items, existing);
    assert.equal(byId(h.render(), 'pantry-unplaced').props.open, true);
  }
});

test('a full shelf does not block adding a batch to pending stock', () => {
  const full = Array.from({ length: 15 }, (_, i) => ({ ...item, instanceId: `old-${i}`, ...measuredDefault(i) }));
  const h = harness(full);
  byId(h.render(), 'pantry-add-product').props.onPress();
  assert.equal(byType(h.render(), 'PantryProductPicker').props.onConfirm([milk, milk]), true);
  assert.equal(h.saved().length, 17);
  assert.equal(h.saved().filter(entry => entry.awaitingPlacement).length, 2);
  assert.equal(byId(h.render(), 'pantry-no-space'), undefined);
});

test('adding a purchase preserves quantities and existing stock in one write', () => {
  const h = harness();
  byId(h.render(), 'pantry-add-product').props.onPress();
  const picker = byType(h.render(), 'PantryProductPicker');
  const lidl = { id: '123_ES', store: 'lidl', name: 'Leche Lidl', illustrationUrl: 'https://example.com/lidl.webp' };
  assert.equal(picker.props.onAddPurchase([{ product: milk, quantity: 3 }, { product: lidl, quantity: 2 }]), true);
  assert.deepEqual(h.saved()[0], item);
  assert.deepEqual(h.saved().slice(1).map(it => [it.product, it.quantity]), [[milk, 3], [lidl, 2]]);
  assert.equal(new Set(h.saved().map(it => it.instanceId)).size, 3);
  assert.equal(h.writes(), 1);
  assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  assert.deepEqual(h.saved('fridge'), []);
});

test('purchase imports preserve every quantity in the pending tray in one write', () => {
  const h = harness([item]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onAddPurchase([{ product: milk, quantity: 7 }]);
  assert.equal(h.writes(), 1);
  const pending = h.saved().find(entry => entry.awaitingPlacement);
  assert.equal(pending.quantity, 7);
  assert.deepEqual(byType(h.render(), 'PantryShelf').props.items, [item]);
  const tile = byId(h.render(), `pantry-pending-${pending.instanceId}`);
  assert.equal(tile.type, 'PantryPendingProduct');
  assert.equal(tile.props.disabled, false);
  assert.equal(typeof tile.props.onStart, 'function');
});

test('queued purchases remain pending after shelf deletion, new space and reload', () => {
  const h = harness([item]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onAddPurchase([{ product: milk, quantity: 4 }]);
  const pending = h.saved().find(entry => entry.awaitingPlacement);
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  byType(h.render(), 'PantryProductFocus').props.onFinish();
  byId(h.render(), 'pantry-add-shelf').props.onPress();
  assert.equal(byType(h.render(), 'PantryShelf').props.items.length, 0);
  const restored = layout.decodePantryLayout(layout.encodePantryLayout({ items: h.saved(), shelfCount: h.shelfCount() }));
  assert.equal(restored.items[0].awaitingPlacement, true);
  assert.equal(restored.items[0].instanceId, pending.instanceId);
  assert.equal(layout.arrangePantryItems(restored.items, restored.shelfCount).placed.length, 0);
});

test('empty purchases leave stock unchanged and allow closing the picker', () => {
  const h = harness();
  byId(h.render(), 'pantry-add-product').props.onPress();
  const picker = byType(h.render(), 'PantryProductPicker');
  assert.equal(picker.props.onAddPurchase([]), false);
  picker.props.onClose();
  h.render();
  assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  assert.deepEqual(h.saved(), [item]);
  assert.equal(h.writes(), 0);
});

test('finished removes only the selected instance, preserving other copies and placements', () => {
  const other = { ...item, ...measuredDefault(1), instanceId: 'milk-2' };
  const h = harness([item, other]);
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  byType(h.render(), 'PantryProductFocus').props.onFinish();
  assert.deepEqual(h.saved(), [{ ...other, ...measuredDefault(0) }]);
  assert.equal(h.writes(), 1);
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  assert.deepEqual(h.cartWrites, []);
});

test('cart action adds with warehouse, category and identifiers before finishing the selected pantry product', async () => {
  const h = harness();
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  await focus.props.onAddToCart();
  assert.deepEqual(h.productRequests, [{ id: milk.id, wh: 'bcn1' }]);
  assert.deepEqual(h.cartWrites, [{ storeKey: 'mercadona', productName: 'Leche', quantity: 1, unit: 'ud',
    categoryName: 'Leche y huevos', unitPrice: 1.25, imageUrl: 'https://example.com/photo.jpg',
    mercadonaProductId: milk.id, storeProductId: milk.id }]);
  assert.deepEqual(h.saved(), [item]);
  assert.equal(h.writes(), 0);
  focus.props.onFinish();
  assert.deepEqual(h.saved(), []);
  assert.equal(h.writes(), 1);
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
});

test('missing cart and network or cart errors preserve pantry stock and report failure', async () => {
  for (const options of [{ noCart: true }, { fetchError: true }, { cartError: true }]) {
    const h = harness([item], options);
    byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
    await assert.rejects(byType(h.render(), 'PantryProductFocus').props.onAddToCart,
      new RegExp(options.noCart ? 'product.noCartMsg' : 'product.addErrorSingle'));
    assert.deepEqual(h.saved(), [item]);
    assert.equal(h.writes(), 0);
    assert.deepEqual(h.cartWrites, []);
    if (options.noCart) assert.deepEqual(h.productRequests, []);
  }
});


test('view changes retain the cupboard subtree and geometry while hiding its touches and accessibility', () => {
  const h = harness();
  const initial = h.render();
  const cupboard = byId(initial, 'pantry-cupboard');
  const shelf = byType(initial, 'PantryShelf');
  const scroll = byType(initial, 'ScrollView');
  assert.equal(byType(initial, 'SectionList'), undefined, 'list stays lazy until visited');
  selectorFor(initial, 'cupboard').props.onChange('list');
  const list = h.render();
  const hidden = nodes(list, true).find((node) => node.props.testID === 'pantry-cupboard');
  const retainedShelf = nodes(hidden, true).find((node) => node.type === 'PantryShelf');
  assert.equal(hidden.key, cupboard.key);
  assert.equal(hidden.props.pointerEvents, 'none');
  assert.equal(hidden.props.accessibilityElementsHidden, true);
  assert.equal(hidden.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(retainedShelf.key, shelf.key);
  assert.equal(retainedShelf.props.items, shelf.props.items);
  assert.equal(nodes(hidden, true).find((node) => node.type === 'ScrollView').key, scroll.key);
  selectorFor(list, 'cupboard').props.onChange('cupboard');
  const returned = h.render();
  assert.equal(byType(returned, 'PantryShelf').props.items, shelf.props.items);
  assert.equal(byId(returned, 'pantry-cupboard').props.pointerEvents, 'auto');
  assert.equal(h.writes(), 0);
});

test('list includes both placed and pending stock immediately', () => {
  const h = harness([item]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onConfirm([milk, milk]);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  const list = byId(h.render(), 'pantry-list');
  assert.equal(list.props.sections.flatMap(section => section.data).length, 3);
  assert.equal(list.props.sections.flatMap(section => section.data).filter(entry => entry.awaitingPlacement).length, 2);
});

test('manual placement removes only the dropped instance from its own pending inventory', () => {
  for (const section of ['pantry', 'fridge']) {
    const h = harness([item]);
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-add-product`).props.onPress();
    byType(h.render(), 'PantryProductPicker').props.onConfirm([milk, milk]);
    const pending = h.saved(section).filter(entry => entry.awaitingPlacement);
    const shelfType = section === 'pantry' ? 'PantryShelf' : 'PantryFridge';
    byType(h.render(), shelfType).props.onPlace(pending[0].instanceId, { ...layout.pantrySlotPlacement(2, 1), manualPosition: true });
    const placed = h.saved(section).find(entry => entry.instanceId === pending[0].instanceId);
    assert.equal(placed.awaitingPlacement, undefined);
    assert.equal(placed.pendingPlacement, undefined);
    assert.equal(placed.shelfIndex, 1);
    assert.equal(h.saved(section).find(entry => entry.instanceId === pending[1].instanceId).awaitingPlacement, true);
    if (section === 'fridge') assert.deepEqual(h.saved(), [item]);
  }
});

test('late drag callbacks and identical instance IDs still target their original section', () => {
  const fridgeItem = { ...item, ...layout.pantrySlotPlacement(3, 1) };
  const h = harness([item], { fridgeItems: [fridgeItem] });
  const pantryMove = byType(h.render(), 'PantryShelf').props.onPlace;
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  pantryMove(item.instanceId, layout.pantrySlotPlacement(0, 2));
  assert.equal(h.saved()[0].shelfIndex, 2);
  assert.deepEqual(h.saved('fridge'), [fridgeItem]);
  byType(h.render(), 'PantryFridge').props.onSelect(item.instanceId);
  byType(h.render(), 'PantryProductFocus').props.onFinish();
  assert.deepEqual(h.saved('fridge'), []);
  assert.equal(h.saved().length, 1);
  assert.equal(h.saved()[0].shelfIndex, 2);
});

test('switching sections dismisses the picker and preserves both mounted inventories', () => {
  const fridgeItem = { ...item, instanceId: 'fridge-copy' };
  const h = harness([item], { fridgeItems: [fridgeItem] });
  byId(h.render(), 'pantry-add-product').props.onPress();
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  const hiddenCupboard = nodes(h.render(), true).find((node) => node.props.testID === 'pantry-cupboard');
  assert.deepEqual(nodes(hiddenCupboard, true).find((node) => node.type === 'PantryShelf').props.items, [item]);
  const scene = byType(h.render(), 'PantryFridge');
  selectorFor(h.render(), 'fridge').props.onChange('pantry');
  const hiddenFridge = nodes(h.render(), true).find((node) => node.props.testID === 'pantry-fridge');
  assert.equal(hiddenFridge.props.pointerEvents, 'none');
  assert.equal(hiddenFridge.props.accessibilityElementsHidden, true);
  assert.equal(nodes(hiddenFridge, true).find((node) => node.type === 'PantryFridge').props.items, scene.props.items);
  assert.equal(h.writes(), 0);
  assert.equal(h.writes('fridge'), 0);
});

test('a fridge load failure disables only its editor and uses its own error message', () => {
  const h = harness([item], { unready: ['fridge'], loadErrors: ['fridge'] });
  assert.equal(byType(h.render(), 'PantryShelf').props.canAdd, true);
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(byType(h.render(), 'PantryFridge').props.canAdd, false);
  assert.ok(nodes(h.render()).some((node) => Array.isArray(node.props.children)
    && node.props.children.includes('pantry.fridgeLoadError')));
  selectorFor(h.render(), 'fridge').props.onChange('pantry');
  assert.equal(byType(h.render(), 'PantryShelf').props.canAdd, true);
  assert.deepEqual(h.saved(), [item]);
});

test('adding from the fridge to the cart preserves both inventories and includes the category', async () => {
  const h = harness([item], { fridgeItems: [{ ...item, instanceId: 'cold-milk' }] });
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  byType(h.render(), 'PantryFridge').props.onSelect('cold-milk');
  await byType(h.render(), 'PantryProductFocus').props.onAddToCart();
  assert.equal(h.cartWrites[0].categoryName, 'Leche y huevos');
  assert.equal(h.saved().length, 1);
  assert.equal(h.saved('fridge').length, 1);
  assert.equal(h.writes(), 0);
  assert.equal(h.writes('fridge'), 0);
});

test('editing a selected copy preserves its neighbours, updates the list and survives reopening', () => {
  const neighbour = { ...item, instanceId: 'milk-2', ...measuredDefault(1) };
  const h = harness([item, neighbour], { fridgeItems: [item] });
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  assert.equal(focus.props.quantity, 1);
  assert.equal(focus.props.notes, '');
  focus.props.onEdit({ quantity: 4 });
  byType(h.render(), 'PantryProductFocus').props.onEdit({ notes: 'Reservar\npara el desayuno' });
  byType(h.render(), 'PantryProductFocus').props.onClose();
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const reopened = byType(h.render(), 'PantryProductFocus');
  assert.equal(reopened.props.quantity, 4);
  assert.equal(reopened.props.notes, 'Reservar\npara el desayuno');
  assert.deepEqual(h.saved()[1], neighbour);
  assert.deepEqual(h.saved('fridge'), [item]);
  reopened.props.onClose();
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  assert.match(byId(h.render(), `pantry-list-item-${item.instanceId}`).props.accessibilityLabel, /pantry.units/);
  assert.equal(h.writes('fridge'), 0);
});

test('kitchen location edits affect only the selected copy and preserve shelf placement, notes and quantity', () => {
  const edited = { ...item, quantity: 3, notes: 'Abierto' };
  const neighbour = { ...item, instanceId: 'milk-2', ...measuredDefault(5) };
  const h = harness([edited, neighbour]);
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  focus.props.onEdit({ kitchenLocation: 'Armario alto' });
  assert.equal(h.saved()[0].kitchenLocation, 'Armario alto');
  assert.equal(h.saved()[0].shelfIndex, edited.shelfIndex);
  assert.equal(h.saved()[0].quantity, 3);
  assert.equal(h.saved()[0].notes, 'Abierto');
  assert.deepEqual(h.saved()[1], neighbour);
  assert.equal(byType(h.render(), 'PantryProductFocus').props.kitchenLocation, 'Armario alto');
});

test('late detail edits remain bound to their inventory and clamp quantities and notes', () => {
  const h = harness([item], { fridgeItems: [item] });
  byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
  const editPantry = byType(h.render(), 'PantryProductFocus').props.onEdit;
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  editPantry({ quantity: 10000, notes: 'x'.repeat(900) });
  assert.equal(h.saved()[0].quantity, 999);
  assert.equal(h.saved()[0].notes.length, layout.PANTRY_MAX_NOTES_LENGTH);
  byType(h.render(), 'PantryFridge').props.onSelect(item.instanceId);
  byType(h.render(), 'PantryProductFocus').props.onEdit({ quantity: 0, notes: 'Frío' });
  assert.equal(h.saved('fridge')[0].quantity, 1);
  assert.equal(h.saved('fridge')[0].notes, 'Frío');
  assert.equal(h.saved()[0].quantity, 999);
});


test('a Lidl pantry copy opens Lidl details and replenishes Lidl with its category', async () => {
  const lidl = { ...item, product: { ...milk, store: 'lidl', id: '8806215264107_ES' } };
  const h = harness([lidl]);
  byType(h.render(), 'PantryShelf').props.onSelect(lidl.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  focus.props.onShowDetails();
  assert.deepEqual(byType(h.render(), 'StoreProductModal').props.target, { store: 'lidl', id: lidl.product.id });
  await focus.props.onAddToCart();
  assert.deepEqual(h.productRequests, [{ id: lidl.product.id, storeId: 'ES3572' }]);
  assert.equal(h.cartWrites[0].storeKey, 'lidl');
  assert.equal(h.cartWrites[0].storeProductId, lidl.product.id);
  assert.equal(h.cartWrites[0].categoryName, 'Lácteos');
  assert.equal(h.cartWrites[0].mercadonaProductId, undefined);
  assert.deepEqual(h.saved(), [lidl]);
});

test('Carrefour details and restocking keep store identity, region, current price and category', async () => {
  const carrefour = { ...item, product: { ...milk, store: 'carrefour', id: '520664611' } };
  const h = harness([carrefour]);
  byType(h.render(), 'PantryShelf').props.onSelect(carrefour.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  focus.props.onShowDetails();
  assert.deepEqual(byType(h.render(), 'StoreProductModal').props.target, { store: 'carrefour', id: '520664611' });
  await focus.props.onAddToCart();
  assert.deepEqual(h.productRequests, [{ id: '520664611', region: 'CT' }]);
  assert.equal(h.cartWrites[0].storeKey, 'carrefour');
  assert.equal(h.cartWrites[0].storeProductId, '520664611');
  assert.equal(h.cartWrites[0].categoryName, 'Sopas');
  assert.equal(h.cartWrites[0].unitPrice, 1.95);
  assert.equal(h.cartWrites[0].mercadonaProductId, undefined);
});


test('fridge inventories remain independent with a shared view even when inventories share an instance ID', () => {
  const cold = { ...item, product: { ...milk, name: 'Leche fría' }, quantity: 3, expiryDate: '2026-11-02' };
  const h = harness([item], { fridgeItems: [cold] });
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  let tree = h.render();
  assert.equal(byId(tree, 'pantry-list'), undefined);
  assert.deepEqual(byId(tree, 'fridge-list').props.sections.flatMap(section => section.data), [cold]);
  assert.equal(byId(tree, 'pantry-list-item-milk-1'), undefined);
  byId(tree, 'fridge-list-item-milk-1').props.onPress();
  const focus = byType(h.render(), 'PantryProductFocus');
  assert.equal(focus.props.section, 'fridge');
  focus.props.onEdit({ quantity: 4, notes: 'Solo nevera' });
  focus.props.onClose();
  assert.equal(h.saved('fridge')[0].quantity, 4);
  assert.deepEqual(h.saved(), [item]);
  selectorFor(h.render(), 'fridge').props.onChange('pantry');
  assert.equal(selectorFor(h.render(), 'cupboard').props.value, 'list');
  assert.deepEqual(byId(h.render(), 'pantry-list').props.sections.flatMap(section => section.data), [item]);
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(selectorFor(h.render(), 'cupboard').props.value, 'list');
  assert.equal(byId(h.render(), 'fridge-list').props.sections.flatMap(section => section.data)[0].notes, 'Solo nevera');
  byId(h.render(), 'fridge-list-item-milk-1').props.onPress();
  byType(h.render(), 'PantryProductFocus').props.onFinish();
  assert.deepEqual(h.saved('fridge'), []);
  assert.deepEqual(h.saved(), [item]);
  assert.equal(h.writes(), 0);
});

test('fridge label editing locks all product actions and saves labels only to the fridge', () => {
  const h = harness([item], { fridgeItems: [item] });
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  const stale = byType(h.render(), 'PantryFridge');
  const staleAdd = byId(h.render(), 'fridge-add-product');
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  byId(h.render(), 'fridge-edit').props.onPress();
  const editor = byType(h.render(), 'PantryFridge');
  assert.equal(editor.props.editingLabels, true);
  assert.equal(byId(h.render(), 'fridge-add-product').props.disabled, true);
  const label = { name: 'Lácteos', emoji: '🥛' };
  editor.props.onChangeShelfLabel(0, label);
  assert.deepEqual(byType(h.render(), 'PantryFridge').props.shelfLabels, { 0: label });
  stale.props.onSelect(item.instanceId);
  stale.props.onPlace(item.instanceId, layout.pantrySlotPlacement(3, 2));
  stale.props.onAddShelf();
  staleAdd.props.onPress();
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  assert.equal(h.shelfCount('fridge'), 3);
  assert.deepEqual(h.saved('fridge'), [item]);
  assert.equal(h.writes('fridge'), 1);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  assert.equal(byId(h.render(), 'fridge-list-item-milk-1').props.disabled, true);
  byId(h.render(), 'fridge-list-item-milk-1').props.onPress();
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  selectorFor(h.render(), 'fridge').props.onChange('pantry');
  byId(h.render(), 'pantry-edit').props.onPress();
  editor.props.onChangeShelfLabel(1, label);
  assert.equal(h.writes('fridge'), 1, 'late fridge label events cannot write while editing the pantry');
  assert.equal(h.writes(), 0);
  assert.deepEqual(h.saved(), [item]);
});

test('fridge purchases wait in their tray and keep the pantry untouched', () => {
  const h = harness([item]);
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  byId(h.render(), 'fridge-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onAddPurchase([{ product: milk, quantity: 9 }]);
  assert.equal(h.saved('fridge')[0].quantity, 9);
  assert.equal(h.saved('fridge')[0].awaitingPlacement, true);
  assert.equal(byType(h.render(), 'PantryFridge').props.items.length, 0);
  assert.deepEqual(h.saved(), [item]);
});

test('delete mode removes only the tapped instance and saves the correct inventory in cupboard and list', () => {
  const second = { ...item, instanceId: 'milk-2', ...measuredDefault(1) };
  const cold = { ...item, instanceId: 'cold-milk' };
  const h = harness([item, second], { fridgeItems: [cold] });
  byId(h.render(), 'pantry-delete-products').props.onPress();
  const shelf = byType(h.render(), 'PantryShelf');
  assert.equal(typeof shelf.props.onRemove, 'function');
  shelf.props.onRemove(second.instanceId);
  assert.deepEqual(h.saved(), [item]);
  assert.deepEqual(h.saved('fridge'), [cold]);
  assert.equal(h.writes(), 1);
  assert.equal(h.writes('fridge'), 0);
  assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  byId(h.render(), 'pantry-delete-item-milk-1').props.onPress({ stopPropagation() {} });
  assert.deepEqual(h.saved(), []);
  assert.equal(h.writes(), 2);
  assert.equal(byId(h.render(), 'pantry-delete-item-milk-1'), undefined);
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  assert.equal(byId(h.render(), 'fridge-delete-products').props.accessibilityState.selected, false);
  byId(h.render(), 'fridge-delete-products').props.onPress();
  byId(h.render(), `fridge-delete-item-${cold.instanceId}`).props.onPress({ stopPropagation() {} });
  assert.deepEqual(h.saved('fridge'), []);
  assert.equal(h.writes('fridge'), 1);
  assert.deepEqual(h.saved(), []);
});

test('image measurements reflow the active stock without enabling delete mode and remain section-bound', () => {
  const second = { ...item, instanceId: 'milk-2', ...measuredDefault(1) };
  const h = harness([item, second], { fridgeItems: [item] });
  const decoder = byType(h.render(), 'PantryImageBoundsProbe');
  assert.deepEqual(decoder.props.urls, [milk.illustrationUrl]);
  assert.equal(byId(h.render(), 'pantry-delete-products').props.accessibilityState.selected, false);
  decoder.props.onBounds(milk.illustrationUrl, { left: .02, top: .05, right: .98, bottom: .95 });
  const [first, next] = h.saved();
  assert.ok(next.x - lExtent(next).left >= first.x + lExtent(first).right + layout.PANTRY_PRODUCT_GAP - 1e-9);
  assert.equal(h.saved('fridge')[0], item);
  assert.equal(h.writes(), 1);
  assert.equal(h.writes('fridge'), 0);
  assert.equal(h.saved().every(i => i.size === item.size && i.boundsImageUrl === milk.illustrationUrl), true);
  assert.equal(byType(h.render(), 'PantryImageBoundsProbe').props.urls, decoder.props.urls,
    'metadata changes must not reload the image decoder');
  function lExtent(entry) { return layout.pantryHorizontalExtents(entry); }
});

test('inserting between packed products saves all displaced neighbours and keeps stock details', () => {
  const stock = Array.from({ length: 3 }, (_, i) => ({ ...item, instanceId: `copy-${i}`, ...measuredDefault(i),
    quantity: i + 2, notes: `Nota ${i}`, expiryDate: '2027-01-01' }));
  const h = harness(stock);
  const move = byType(h.render(), 'PantryShelf').props.onPlace;
  move('copy-2', { ...stock[2], x: 0 }, 'copy-0');
  const visual = [...h.saved()].sort((a, b) => a.x - b.x);
  assert.deepEqual(visual.map(i => i.instanceId), ['copy-2', 'copy-0', 'copy-1']);
  assert.equal(h.writes(), 1);
  assert.deepEqual(h.saved().map(i => [i.instanceId, i.quantity, i.notes, i.expiryDate]), stock.map(i => [i.instanceId, i.quantity, i.notes, i.expiryDate]));
  for (let i = 1; i < visual.length; i++) {
    const gap = visual[i].x - layout.pantryHorizontalExtents(visual[i]).left
      - (visual[i - 1].x + layout.pantryHorizontalExtents(visual[i - 1]).right);
    assert.ok(Math.abs(gap - layout.PANTRY_PRODUCT_GAP) < 1e-9);
  }
  const decoder = byType(h.render(), 'PantryImageBoundsProbe');
  decoder.props.onBounds(milk.illustrationUrl, { left: .1, top: .02, right: .9, bottom: .98 });
  // Reuse the callback from before the measurement: commit must use live bounds.
  move('copy-2', { ...stock[2], x: 1 }, null);
  assert.deepEqual([...h.saved()].sort((a, b) => a.x - b.x).map(i => i.instanceId), ['copy-0', 'copy-1', 'copy-2']);
  assert.equal(h.saved().every(i => i.visibleBounds.left === .1 && i.quantity >= 2), true);
});


test('catalog confirmation adds several retailers atomically and preserves existing stock', () => {
  for (const section of ['pantry', 'fridge']) {
    const h = harness();
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-add-product`).props.onPress();
    const picker = byType(h.render(), 'PantryProductPicker');
    const other = { ...milk, store: 'lidl', illustrationUrl: 'https://example.com/lidl.webp' };
    const before = [...h.saved(section)];
    assert.equal(picker.props.onConfirm([milk, other]), true);
    assert.equal(h.saved(section).length, before.length + 2);
    assert.deepEqual(h.saved(section).slice(0, before.length), before);
    assert.deepEqual(h.saved(section).slice(-2).map(entry => entry.product), [milk, other]);
    assert.equal(byType(h.render(), 'PantryProductPicker'), undefined);
  }
});

test('catalog selection no longer reserves shelves before adding', () => {
  const h = harness([]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  const picker = byType(h.render(), 'PantryProductPicker');
  assert.equal('shelfLabels' in picker.props, false);
  assert.equal(picker.props.onConfirm(Array(20).fill(milk)), true);
  assert.equal(h.saved().filter(entry => entry.awaitingPlacement).length, 20);
});









test('product shelf selection inherits the preceding sign and moves only its instance in both inventories', () => {
  for (const section of ['pantry', 'fridge']) {
    const original = { ...item, ...measuredDefault(5), quantity: 4, notes: 'Abierto', expiryDate: '2027-01-01', kitchenLocation: 'Cocina' };
    const h = harness([original], { fridgeItems: [original] });
    const labels = { 0: { name: 'Desayunos', emoji: '🥣' }, 2: { name: 'Conservas', emoji: '🥫' } };
    labelShelves(h, section, labels);
    const surfaceType = section === 'pantry' ? 'PantryShelf' : 'PantryFridge';
    byType(h.render(), surfaceType).props.onSelect(original.instanceId);
    let focus = byType(h.render(), 'PantryProductFocus');
    assert.equal(focus.props.selectedShelfGroup, 0, 'unsigned shelf 1 belongs to sign 0');
    assert.deepEqual(focus.props.shelfLabels, labels);
    const before = h.writes(section);
    assert.equal(focus.props.onChooseShelf(0), true);
    assert.equal(h.writes(section), before, 'choosing the current group preserves physical placement');
    assert.equal(focus.props.onChooseShelf(1), false, 'unsigned continuation is not a separate group');
    assert.equal(focus.props.onChooseShelf(2), true);
    const saved = h.saved(section)[0];
    assert.equal(saved.shelfIndex, 2);
    for (const key of ['quantity', 'notes', 'expiryDate', 'kitchenLocation', 'product', 'visibleBounds', 'boundsImageUrl']) {
      assert.deepEqual(saved[key], original[key], key);
    }
    focus = byType(h.render(), 'PantryProductFocus');
    assert.equal(focus.props.selectedShelfGroup, 2);
    assert.deepEqual(h.saved(section === 'pantry' ? 'fridge' : 'pantry'), [original]);
    focus.props.onClose();
    byType(h.render(), surfaceType).props.onSelect(original.instanceId);
    assert.equal(byType(h.render(), 'PantryProductFocus').props.selectedShelfGroup, 2);
  }
});

test('product shelf selection uses unsigned continuation but never crosses the next sign when full', () => {
  for (const section of ['pantry', 'fridge']) {
    const fullFirst = Array.from({ length: 5 }, (_, index) => ({ ...item, instanceId: `full-${index}`, ...measuredDefault(index) }));
    const moving = { ...item, instanceId: 'moving', ...measuredDefault(10) };
    const h = harness([...fullFirst, moving], { fridgeItems: [...fullFirst, moving] });
    labelShelves(h, section, { 0: { name: 'Desayunos', emoji: null }, 2: { name: 'Conservas', emoji: null } });
    const surfaceType = section === 'pantry' ? 'PantryShelf' : 'PantryFridge';
    byType(h.render(), surfaceType).props.onSelect(moving.instanceId);
    assert.equal(byType(h.render(), 'PantryProductFocus').props.onChooseShelf(0), true);
    assert.equal(h.saved(section).find(entry => entry.instanceId === 'moving').shelfIndex, 1);
    const blocked = harness([...fullFirst, moving], { fridgeItems: [...fullFirst, moving] });
    labelShelves(blocked, section, { 0: { name: 'Desayunos', emoji: null }, 1: { name: 'Otro', emoji: null } });
    byType(blocked.render(), surfaceType).props.onSelect(moving.instanceId);
    const snapshot = structuredClone(blocked.saved(section));
    const writes = blocked.writes(section);
    assert.equal(byType(blocked.render(), 'PantryProductFocus').props.onChooseShelf(0), false);
    assert.deepEqual(blocked.saved(section), snapshot);
    assert.equal(blocked.writes(section), writes);
  }
});



test('note buttons in both inventory lists are read-only and disappear in deletion mode', () => {
  const annotated = { ...item, notes: 'Abierto\nConsumir pronto' };
  const h = harness([annotated], { fridgeItems: [annotated] });
  for (const section of ['pantry', 'fridge']) {
    selectorFor(h.render(), section).props.onChange(section);
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    const note = byType(h.render(), 'PantryNoteButton');
    assert.equal(note.props.notes, annotated.notes);
    assert.equal(note.props.testID, `${section}-note-item-${annotated.instanceId}`);
    assert.equal(note.props.enabled, true);
    assert.equal(byType(h.render(), 'PantryProductFocus'), undefined);
    assert.equal(h.writes(section), 0);
    byId(h.render(), `${section}-delete-products`).props.onPress();
    assert.equal(byType(h.render(), 'PantryNoteButton'), undefined);
    assert.ok(byId(h.render(), `${section}-delete-item-${annotated.instanceId}`));
    byId(h.render(), `${section}-delete-products`).props.onPress();
    assert.ok(byType(h.render(), 'PantryNoteButton'));
    assert.deepEqual(h.saved(section), [annotated]);
    assert.equal(h.writes(section), 0);
  }
});

test('idle preparation mounts the fridge before selection and cancels speculative image work on cleanup', () => {
  const previousIdle = globalThis.requestIdleCallback;
  const previousCancel = globalThis.cancelIdleCallback;
  const tasks = new Map();
  let nextTask = 0;
  globalThis.requestIdleCallback = fn => { tasks.set(++nextTask, fn); return nextTask; };
  globalThis.cancelIdleCallback = id => tasks.delete(id);
  try {
    const effects = [], prefetches = [], cancelledPrefetches = [];
    const cold = { ...item, instanceId: 'cold', product: { ...milk, illustrationUrl: 'https://example.com/cold.webp' } };
    const h = harness([item], { fridgeItems: [cold], effects, prefetches, cancelledPrefetches });
    assert.equal(nodes(h.render(), true).some(node => node.props?.testID === 'pantry-fridge'), false);
    const cleanups = effects.splice(0).map(fn => fn());
    assert.deepEqual(prefetches, [[milk.illustrationUrl], [cold.product.illustrationUrl]]);
    assert.equal(tasks.size, 1);
    for (const fn of tasks.values()) fn();
    assert.ok(nodes(h.render(), true).some(node => node.props?.testID === 'pantry-fridge'));
    assert.equal(byId(h.render(), 'pantry-fridge'), undefined, 'prepared fridge stays hidden and unfocused');
    assert.equal(h.writes(), 0);
    assert.equal(h.writes('fridge'), 0);
    for (const cleanup of cleanups) cleanup?.();
    assert.equal(tasks.size, 0);
    assert.deepEqual(cancelledPrefetches, prefetches);
  } finally {
    globalThis.requestIdleCallback = previousIdle;
    globalThis.cancelIdleCallback = previousCancel;
  }
});

test('expiry warnings replace list notes in both inventories and opening preserves expiry and notes', () => {
  for (const section of ['pantry', 'fridge']) {
    const annotated = { ...item, notes: 'Conservar', expiryDate: '2026-10-30' };
    const h = harness([annotated], { fridgeItems: [annotated] });
    selectorFor(h.render(), section).props.onChange(section);
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    assert.ok(byId(h.render(), `${section}-expiry-alarm-${annotated.instanceId}`));
    assert.equal(byType(h.render(), 'PantryNoteButton'), undefined);
    byId(h.render(), `${section}-list-item-${annotated.instanceId}`).props.onPress();
    const focus = byType(h.render(), 'PantryProductFocus');
    assert.equal(focus.props.today, '2026-10-27');
    assert.equal(focus.props.expiryDate, annotated.expiryDate);
    assert.equal(focus.props.notes, annotated.notes);
    focus.props.onEdit({ expiryDate: null });
    byType(h.render(), 'PantryProductFocus').props.onClose();
    assert.equal(byId(h.render(), `${section}-expiry-alarm-${annotated.instanceId}`), undefined);
    assert.ok(byType(h.render(), 'PantryNoteButton'));
  }
});


test('the inventory owner remounts for each account/group and waits for cart hydration', () => {
  const options = { groupId: 'home', userId: 'alice' };
  const h = harness([], options);
  const first = h.owner();
  assert.equal(first.props.groupId, 'home');
  options.groupId = 'office';
  assert.notEqual(h.owner().key, first.key);
  const office = h.owner();
  options.userId = 'bob';
  assert.notEqual(h.owner().key, office.key);
  options.hydrated = false;
  assert.equal(h.owner(), null);
  options.hydrated = true; options.noCart = true;
  const blocked = h.owner();
  assert.ok(byId(blocked, 'pantry-no-active-group'));
  assert.ok(nodes(blocked).some(node => node.props.children === 'pantry.noGroupText'));
  for (const id of ['pantry-add-product', 'fridge-add-product', 'pantry-edit', 'pantry-product-picker']) {
    assert.equal(byId(blocked, id), undefined);
  }
  options.noCart = false;
  assert.equal(h.owner().props.groupId, 'office');
});

test('manual positions survive live commit, image geometry and reload in both inventories', () => {
  for (const section of ['pantry', 'fridge']) {
    const initial = [{ ...item, instanceId: 'one' }, { ...item, instanceId: 'two', ...measuredDefault(1) }];
    const h = harness(initial, { fridgeItems: initial });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    const shelf = byType(h.render(), section === 'pantry' ? 'PantryShelf' : 'PantryFridge');
    shelf.props.onPlace('two', { ...initial[1], x: .8, manualPosition: true }, null);
    assert.equal(h.saved(section).find(entry => entry.instanceId === 'two').x, .8);
    const decoder = nodes(h.render(), true).filter(node => node.type === 'PantryImageBoundsProbe');
    decoder[section === 'pantry' ? 0 : 1]?.props.onBounds(milk.illustrationUrl, cartonGeometry.visibleBounds);
    assert.equal(h.saved(section).find(entry => entry.instanceId === 'two').x, .8);
    const restored = layout.decodePantryLayout(layout.encodePantryLayout({ items: h.saved(section), shelfCount: 3 }));
    assert.equal(restored.items.find(entry => entry.instanceId === 'two').x, .8);
  }
});

test('image measurements do not automatically place queued products', () => {
  const h = harness([]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onConfirm([milk]);
  const probe = nodes(h.render(), true).find(node => node.type === 'PantryImageBoundsProbe');
  probe.props.onBounds(milk.illustrationUrl, cartonGeometry.visibleBounds);
  assert.equal(h.saved()[0].awaitingPlacement, true);
  assert.equal(byType(h.render(), 'PantryShelf').props.items.length, 0);
});

test('catalog and purchase queues do not wait for image measurements', () => {
  for (const purchase of [false, true]) {
    const h = harness([]);
    byId(h.render(), 'pantry-add-product').props.onPress();
    const picker = byType(h.render(), 'PantryProductPicker');
    assert.equal(purchase ? picker.props.onAddPurchase([{ product: milk, quantity: 2 }]) : picker.props.onConfirm([milk]), true);
    assert.equal(h.saved()[0].awaitingPlacement, true);
    assert.equal(h.saved()[0].quantity, purchase ? 2 : 1);
  }
});

test('purchase batches also allocate using measured widths in their first write', () => {
  const h = harness([]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  const products = Array.from({ length: 9 }, (_, index) => ({ product: { ...milk, id: `purchase-${index}`, illustrationUrl: `https://example.com/purchase-${index}.png` }, quantity: index + 1 }));
  const bounds = new Map(products.map(({ product }) => [product.illustrationUrl, { left: .35, right: .65, top: 0, bottom: 1 }]));
  assert.equal(byType(h.render(), 'PantryProductPicker').props.onAddPurchase(products, bounds), true);
  assert.ok(h.saved().every(item => item.shelfIndex === 0));
  assert.deepEqual(h.saved().map(item => item.quantity), products.map(item => item.quantity));
  assert.equal(h.writes(), 1);
});



test('occupied shelf removal requires explicit confirmation in pantry and fridge, including pending stock', () => {
  for (const section of ['pantry', 'fridge']) {
    for (const pendingPlacement of [false, true]) {
      const alerts = [];
      const entry = { ...item, ...(pendingPlacement ? { pendingPlacement: true } : {}) };
      const h = harness([entry], { fridgeItems: [entry], alerts });
      if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
      byId(h.render(), `${section}-edit`).props.onPress();
      const shelf = () => byType(h.render(), section === 'pantry' ? 'PantryShelf' : 'PantryFridge');
      shelf().props.onRemoveShelf(0);
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0][0], 'pantry.removeShelfTitle');
      assert.equal(alerts[0][1], 'pantry.removeShelfMessage');
      assert.equal(h.writes(section), 0);
      assert.equal(h.saved(section).length, 1);
      const cancel = alerts[0][2].find(button => button.style === 'cancel');
      assert.equal(cancel.text, 'common.cancel');
      cancel.onPress?.();
      assert.equal(h.writes(section), 0);
      shelf().props.onRemoveShelf(0);
      const confirm = alerts[1][2].find(button => button.style === 'destructive');
      assert.equal(confirm.text, 'common.delete');
      confirm.onPress();
      assert.equal(h.writes(section), 1);
      assert.deepEqual(h.saved(section), []);
      assert.equal(h.shelfCount(section), 2);
      const other = section === 'pantry' ? 'fridge' : 'pantry';
      assert.equal(h.writes(other), 0);
      assert.equal(h.saved(other).length, 1);
    }
  }
});

test('empty shelf removal stays immediate and a dismissed editor cannot confirm an old alert', () => {
  const alerts = [];
  const h = harness([item], { alerts });
  byId(h.render(), 'pantry-edit').props.onPress();
  byType(h.render(), 'PantryShelf').props.onRemoveShelf(1);
  assert.equal(alerts.length, 0);
  assert.equal(h.shelfCount(), 2);
  byType(h.render(), 'PantryShelf').props.onRemoveShelf(0);
  assert.equal(alerts.length, 1);
  byId(h.render(), 'pantry-edit').props.onPress();
  alerts[0][2].find(button => button.style === 'destructive').onPress();
  assert.equal(h.writes(), 1);
  assert.equal(h.saved().length, 1);
});

test('delete all appears left of delete mode and requires confirmation in each inventory', () => {
  for (const section of ['pantry', 'fridge']) {
    const alerts = [];
    const stock = Array.from({ length: 16 }, (_, i) => ({ ...item, instanceId: `stock-${i}`, ...measuredDefault(i) }));
    const h = harness(stock, { fridgeItems: stock, alerts });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange(section);
    assert.equal(byId(h.render(), `${section}-delete-all`), undefined);
    byId(h.render(), `${section}-delete-products`).props.onPress();
    const tree = h.render();
    const toolbar = byId(tree, `${section}-floating-actions`);
    const buttons = nodes(toolbar).filter(node => node.type === 'Pressable');
    assert.equal(buttons[0].props.testID, `${section}-delete-all`);
    assert.equal(buttons[1].props.testID, `${section}-delete-products`);
    buttons[0].props.onPress();
    assert.equal(h.writes(section), 0);
    assert.deepEqual(h.saved(section), stock);
    assert.equal(alerts[0][0], 'pantry.deleteAllTitle');
    assert.equal(alerts[0][1], section === 'fridge' ? 'pantry.deleteAllFridgeMessage' : 'pantry.deleteAllMessage');
    alerts[0][2].find(button => button.style === 'cancel').onPress?.();
    assert.deepEqual(h.saved(section), stock);
    byId(h.render(), `${section}-delete-all`).props.onPress();
    alerts[1][2].find(button => button.style === 'destructive').onPress();
    assert.deepEqual(h.saved(section), []);
    assert.equal(h.writes(section), 1);
    assert.equal(h.shelfCount(section), 3);
    assert.deepEqual(h.saved(section === 'pantry' ? 'fridge' : 'pantry'), stock);
    assert.equal(byId(h.render(), `${section}-delete-all`), undefined);
    assert.equal(byId(h.render(), `${section}-pending-products`), undefined);
  }
});

test('delete all is disabled for empty stock and hides when leaving delete mode', () => {
  const alerts = [];
  const h = harness([], { alerts });
  byId(h.render(), 'pantry-delete-products').props.onPress();
  const button = byId(h.render(), 'pantry-delete-all');
  assert.equal(button.props.disabled, true);
  button.props.onPress();
  assert.equal(alerts.length, 0);
  byId(h.render(), 'pantry-delete-products').props.onPress();
  assert.equal(byId(h.render(), 'pantry-delete-all'), undefined);
});

test('a stale delete-all confirmation cannot clear stock after leaving the mode or switching section', () => {
  for (const action of ['toggle', 'section', 'edit', 'add']) {
    const alerts = [];
    const h = harness([item], { fridgeItems: [item], alerts });
    byId(h.render(), 'pantry-delete-products').props.onPress();
    byId(h.render(), 'pantry-delete-all').props.onPress();
    if (action === 'toggle') byId(h.render(), 'pantry-delete-products').props.onPress();
    if (action === 'section') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    if (action === 'edit') byId(h.render(), 'pantry-edit').props.onPress();
    if (action === 'add') byId(h.render(), 'pantry-add-product').props.onPress();
    h.render();
    alerts[0][2].find(button => button.style === 'destructive').onPress();
    assert.deepEqual(h.saved(), [item]);
    assert.deepEqual(h.saved('fridge'), [item]);
    assert.equal(h.writes(), 0);
  }
});


test('free pantry and fridge each allow a third shelf and open Plus on a fourth', () => {
  const h = harness([], { isPremium: false, shelfCount: 2 });
  byId(h.render(), 'pantry-add-shelf').props.onPress();
  assert.equal(h.shelfCount(), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, false);
  byId(h.render(), 'pantry-add-shelf').props.onPress();
  assert.equal(h.shelfCount(), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, true);
  byType(h.render(), 'PaywallModal').props.onClose();
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, false);
  byId(h.render(), 'pantry-edit').props.onPress();
  byType(h.render(), 'PantryShelf').props.onInsertShelfBelow(0);
  assert.equal(h.shelfCount(), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, true);
  byType(h.render(), 'PaywallModal').props.onClose();
  selectorFor(h.render(), 'fridge').props.onChange('fridge');
  byType(h.render(), 'PantryFridge').props.onAddShelf();
  assert.equal(h.shelfCount('fridge'), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, false);
  byType(h.render(), 'PantryFridge').props.onAddShelf();
  assert.equal(h.shelfCount('fridge'), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, true);
  byType(h.render(), 'PaywallModal').props.onClose();
  byId(h.render(), 'fridge-edit').props.onPress();
  byType(h.render(), 'PantryFridge').props.onInsertShelfBelow(0);
  assert.equal(h.shelfCount('fridge'), 3);
  assert.equal(byType(h.render(), 'PaywallModal').props.visible, true);
  assert.equal(h.writes(), 1);
  assert.equal(h.writes('fridge'), 1);
});

test('selected pantry products can choose fridge signs and return without losing their fields', () => {
  const original = { ...item, quantity: 4, notes: 'Abierto', expiryDate: '2027-01-01', kitchenLocation: 'Cocina' };
  const h = harness([original]);
  const pantryLabels = { 0: { name: 'Desayunos', emoji: '🥣' } };
  const fridgeLabels = { 0: { name: 'Lácteos', emoji: '🥛' }, 2: { name: 'Verduras', emoji: '🥬' } };
  labelShelves(h, 'pantry', pantryLabels);
  labelShelves(h, 'fridge', fridgeLabels);
  selectorFor(h.render(), 'pantry').props.onChange('pantry');
  byType(h.render(), 'PantryShelf').props.onSelect(original.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  assert.deepEqual(focus.props.otherShelfLabels, fridgeLabels);
  assert.equal(focus.props.onChooseOtherShelf(1), false, 'unsigned continuations are not separate options');
  assert.equal(focus.props.onChooseOtherShelf(2), true);
  assert.deepEqual(h.saved(), []);
  assert.equal(h.saved('fridge').length, 1);
  assert.equal(h.saved('fridge')[0].shelfIndex, 2);
  for (const key of ['instanceId', 'product', 'quantity', 'notes', 'expiryDate', 'kitchenLocation', 'visibleBounds', 'boundsImageUrl']) {
    assert.deepEqual(h.saved('fridge')[0][key], original[key], key);
  }
  const moved = byType(h.render(), 'PantryProductFocus');
  assert.equal(moved.props.section, 'fridge');
  assert.equal(moved.props.selectedShelfGroup, 2);
  assert.deepEqual(moved.props.otherShelfLabels, pantryLabels);
  assert.equal(focus.props.onChooseOtherShelf(2), false, 'repeated old callback cannot duplicate the instance');
  assert.equal(moved.props.onChooseOtherShelf(0), true);
  assert.deepEqual(h.saved('fridge'), []);
  assert.equal(h.saved()[0].instanceId, original.instanceId);
});

test('full, unsigned or unavailable fridge shelves leave selected pantry stock intact', () => {
  const full = Array.from({ length: 5 }, (_, index) => ({ ...item, instanceId: `fridge-${index}`, ...measuredDefault(index) }));
  for (const options of [{}, { unready: ['fridge'] }, { loadErrors: ['fridge'] }]) {
    const h = harness([item], { fridgeItems: full, ...options });
    labelShelves(h, 'fridge', { 0: { name: 'Lácteos', emoji: null }, 1: { name: 'Verduras', emoji: null } });
    selectorFor(h.render(), 'pantry').props.onChange('pantry');
    byType(h.render(), 'PantryShelf').props.onSelect(item.instanceId);
    const before = structuredClone(h.saved('fridge'));
    const writes = [h.writes(), h.writes('fridge')];
    for (const index of [-1, 0, 2, 3, 1.5]) assert.equal(byType(h.render(), 'PantryProductFocus').props.onChooseOtherShelf(index), false);
    assert.deepEqual(h.saved(), [item]);
    assert.deepEqual(h.saved('fridge'), before);
    assert.deepEqual([h.writes(), h.writes('fridge')], writes);
  }
});


test('pending products stay in the list before and after explicit shelf placement', () => {
  const h = harness([]);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  byId(h.render(), 'pantry-add-product').props.onPress();
  byType(h.render(), 'PantryProductPicker').props.onAddPurchase([{ product: milk, quantity: 7 }]);
  const pending = h.saved()[0];
  assert.equal(byId(h.render(), 'pantry-list').props.sections.flatMap(section => section.data)[0].awaitingPlacement, true);
  selectorFor(h.render(), 'list').props.onChange('cupboard');
  byType(h.render(), 'PantryShelf').props.onPlace(pending.instanceId, { ...layout.pantrySlotPlacement(2, 0), manualPosition: true });
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  assert.equal(byId(h.render(), 'pantry-list').props.sections.flatMap(section => section.data)[0].awaitingPlacement, undefined);
  assert.equal(byId(h.render(), 'pantry-list').props.sections.flatMap(section => section.data)[0].quantity, 7);
});

test('pending tiles can open their product and are hidden during deletion', () => {
  for (const section of ['pantry', 'fridge']) {
    const h = harness([]);
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-add-product`).props.onPress();
    byType(h.render(), 'PantryProductPicker').props.onConfirm([milk]);
    const pending = h.saved(section)[0];
    let tile = byId(h.render(), `${section}-pending-${pending.instanceId}`);
    assert.equal(tile.props.disabled, false);
    tile.props.onSelect();
    assert.equal(byType(h.render(), 'PantryProductFocus').props.product, milk);
    byType(h.render(), 'PantryProductFocus').props.onClose();
    byId(h.render(), `${section}-delete-products`).props.onPress();
    tile = byId(h.render(), `${section}-pending-${pending.instanceId}`);
    assert.equal(tile, undefined);
    assert.equal(h.saved(section).length, 1);
  }
});

test('original-only stock starts pending and can be dragged onto a shelf', () => {
  const h = harness([]);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  byId(h.render(), 'pantry-add-product').props.onPress();
  const picker = byType(h.render(), 'PantryProductPicker');
  assert.equal('listMode' in picker.props, false);
  const product = { id: '123', store: 'consum', name: 'Leche', shelfEligible: false,
    illustrationUrl: 'https://example.com/original.jpg', originalImageUrl: 'https://example.com/original.jpg' };
  assert.equal(picker.props.onConfirm([product]), true);
  const tree = h.render();
  const list = byType(tree, 'SectionList');
  assert.equal(list.props.sections.flatMap(section => section.data).length, 1);
  assert.equal(byType(tree, 'PantryShelf'), undefined);
  const saved = h.saved()[0];
  const row = list.props.renderItem({ item: saved });
  row.props.onSelect(saved.instanceId);
  const focus = byType(h.render(), 'PantryProductFocus');
  assert.equal(focus.props.product.shelfEligible, false);
  assert.equal(focus.props.onChooseShelf(0), false);
  assert.equal(focus.props.onChooseOtherShelf(0), false);
  focus.props.onClose();
  selectorFor(h.render(), 'list').props.onChange('cupboard');
  assert.equal(byType(h.render(), 'PantryShelf').props.items.length, 0);
});

test('original photos can be manually placed and survive normalization', () => {
  const h = harness([]);
  byId(h.render(), 'pantry-add-product').props.onPress();
  const product = { ...milk, shelfEligible: false };
  byType(h.render(), 'PantryProductPicker').props.onConfirm([product]);
  const pending = h.saved()[0];
  byType(h.render(), 'PantryShelf').props.onPlace(pending.instanceId, { ...layout.pantrySlotPlacement(2, 0), manualPosition: true });
  const restored = layout.decodePantryLayout(layout.encodePantryLayout({ items: h.saved(), shelfCount: 3 }));
  assert.equal(layout.arrangePantryItems(restored.items).placed.length, 1);
  assert.equal(restored.items[0].awaitingPlacement, undefined);
});

test('both pending trays take priority over paging and share their scroll gesture with the products', () => {
  const queued = { ...item, instanceId: 'queued', awaitingPlacement: true, pendingPlacement: true };
  const pager = {};
  const h = harness([queued], { fridgeItems: [queued], pager });
  for (const section of ['pantry', 'fridge']) {
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-pending-products`).props.onPress();
    const tree = h.render();
    const scroll = byId(tree, `${section}-pending-scroll`);
    const tile = byId(tree, `${section}-pending-queued`);
    assert.equal(scroll.props.horizontal, true);
    assert.equal(tile.props.scrollGesture.blocks, pager);
    const detector = nodes(tree).find(node => node.type === 'GestureDetector' && node.props.children === scroll);
    assert.equal(detector?.props.gesture, tile.props.scrollGesture);
    byId(tree, `${section}-close-pending`).props.onPress();
  }
});

function labelShelves(h, section, labels) {
  if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
  byId(h.render(), `${section}-edit`).props.onPress();
  const shelf = byType(h.render(), section === 'fridge' ? 'PantryFridge' : 'PantryShelf');
  for (const [index, label] of Object.entries(labels)) shelf.props.onChangeShelfLabel(Number(index), label);
  byId(h.render(), `${section}-edit`).props.onPress();
}


test('pending drag measures the visible page and keeps its image under the latest finger position', () => {
  const queued = { ...item, instanceId: 'queued', awaitingPlacement: true, pendingPlacement: true };
  const h = harness([queued]);
  let measurement;
  const screen = byId(h.render(), 'pantry-screen');
  screen.props.ref.current = { measureInWindow: callback => { measurement = callback; } };
  byId(h.render(), 'pantry-pending-products').props.onPress();
  const tile = byId(h.render(), 'pantry-pending-queued');
  tile.props.onStart(queued, 150, 500);
  assert.equal(byId(h.render(), 'pantry-pending-drag-preview'), undefined);
  tile.props.onMove(180, 460, queued.instanceId);
  measurement(20, 60);
  const preview = byId(h.render(), 'pantry-pending-drag-preview');
  assert.ok(preview);
  assert.deepEqual(preview.props.style[1].transform, [{ translateX: 160 }, { translateY: 400 }]);
  assert.equal(byType(preview, 'ProductImage').props.uri, milk.illustrationUrl);
  tile.props.onMove(210, 420, queued.instanceId);
  assert.deepEqual(byId(h.render(), 'pantry-pending-drag-preview').props.style[1].transform,
    [{ translateX: 190 }, { translateY: 360 }]);
  tile.props.onEnd(210, 420, false, queued.instanceId);
  assert.equal(byId(h.render(), 'pantry-pending-drag-preview'), undefined);
  assert.equal(h.saved()[0].awaitingPlacement, true);
  measurement(999, 999);
  assert.equal(byId(h.render(), 'pantry-pending-drag-preview'), undefined, 'late measurements cannot revive a finished drag');
});


test('pending placement keeps navigation hidden while the tray is temporarily hidden', () => {
  const queued = { ...item, instanceId: 'queued', awaitingPlacement: true, pendingPlacement: true };
  const navigationRequests = [];
  const h = harness([queued], { navigationRequests });
  byId(h.render(), 'pantry-pending-products').props.onPress();
  const tile = byId(h.render(), 'pantry-pending-queued');
  assert.equal(navigationRequests.at(-1), true);
  tile.props.onStart(queued, 150, 500);
  const dragging = h.render();
  assert.ok(byId(dragging, 'pantry-pending-drag-preview'));
  assert.equal(byType(dragging, 'PendingPopover').props.hidden, true);
  assert.equal(navigationRequests.at(-1), true, 'hiding the tray during drag does not close placement mode');
  tile.props.onEnd(150, 500, false, queued.instanceId);
  const cancelled = h.render();
  assert.equal(byType(cancelled, 'PendingPopover').props.hidden, false);
  assert.equal(navigationRequests.at(-1), true);
  byId(cancelled, 'pantry-close-pending').props.onPress();
  h.render();
  assert.equal(navigationRequests.at(-1), false, 'navigation returns only when placement mode is closed');
});


test('inventory lists group every store with its name and logo, including legacy and pending stock', () => {
  const stock = [
    { ...item, instanceId: 'lidl-a', product: { ...milk, store: 'lidl' } },
    { ...item, instanceId: 'legacy' },
    { ...item, instanceId: 'lidl-b', product: { ...milk, store: 'lidl' }, awaitingPlacement: true, pendingPlacement: true },
    { ...item, instanceId: 'consum', product: { ...milk, store: 'consum' }, shelfEligible: false },
  ];
  for (const section of ['pantry', 'fridge']) {
    const h = harness(section === 'pantry' ? stock : [], { fridgeItems: section === 'fridge' ? stock : [] });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    const tree = h.render();
    const sections = byId(tree, `${section}-list`).props.sections;
    assert.deepEqual(sections.map(group => group.key), ['mercadona', 'consum', 'lidl']);
    assert.deepEqual(sections.flatMap(group => group.data.map(product => product.instanceId)),
      ['legacy', 'consum', 'lidl-a', 'lidl-b']);
    for (const group of sections) {
      const header = byId(tree, `${section}-store-${group.key}`);
      assert.equal(header.props.accessibilityRole, 'header');
      assert.equal(header.props.accessibilityLabel, stores.STORE_META[group.key].name);
      assert.equal(byType(header, 'Image').props.source, stores.STORE_META[group.key].icon);
      assert.equal(byType(header, 'Text').props.children, stores.STORE_META[group.key].name);
    }
    assert.deepEqual(h.saved(section), stock);
    assert.equal(h.writes(section), 0);
  }
});


test('closing a placed product restores the pending tray through visibility without reopening placement mode', () => {
  const queued = { ...item, instanceId: 'queued', awaitingPlacement: true, pendingPlacement: true };
  for (const section of ['pantry', 'fridge']) {
    const navigationRequests = [];
    const stock = [item, queued];
    const h = harness(section === 'pantry' ? stock : [], {
      fridgeItems: section === 'fridge' ? stock : [], navigationRequests,
    });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-pending-products`).props.onPress();
    const opened = byType(h.render(), 'PendingPopover');
    assert.equal(opened.props.open, true);
    assert.equal(opened.props.hidden, false);
    byType(h.render(), section === 'pantry' ? 'PantryShelf' : 'PantryFridge').props.onSelect(item.instanceId);
    const focused = h.render();
    assert.equal(byType(focused, 'PendingPopover').props.open, true, 'keep the tray mounted while the product is open');
    assert.equal(byType(focused, 'PendingPopover').props.hidden, true);
    assert.equal(navigationRequests.at(-1), true);
    byType(focused, 'PantryProductFocus').props.onClose();
    const restored = byType(h.render(), 'PendingPopover');
    assert.equal(restored.props.open, true, 'do not replay the panel opening animation');
    assert.equal(restored.props.hidden, false, 'reverse the smooth visibility animation');
    assert.equal(navigationRequests.at(-1), true, 'avoid moving the restored tray with the navigation');
    assert.deepEqual(h.saved(section), stock);
    assert.equal(h.writes(section), 0);
  }
});


test('opening a product from a list preserves all note buttons and floating controls behind the modal', () => {
  const stock = [
    { ...item, notes: 'Abierto', quantity: 3 },
    { ...item, instanceId: 'other', notes: 'Reservado', quantity: 2 },
  ];
  for (const section of ['pantry', 'fridge']) {
    const h = harness(section === 'pantry' ? stock : [], { fridgeItems: section === 'fridge' ? stock : [] });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    byId(h.render(), `${section}-list-item-${item.instanceId}`).props.onPress();
    const focused = h.render();
    assert.ok(byType(focused, 'PantryProductFocus'));
    for (const product of stock) {
      const note = byId(focused, `${section}-note-item-${product.instanceId}`);
      assert.ok(note);
      assert.equal(note.props.enabled, true, 'enabled=false removes the actual note button');
      assert.equal(note.props.notes, product.notes);
    }
    for (const action of ['floating-actions', 'add-product', 'edit', 'delete-products']) {
      assert.ok(byId(focused, `${section}-${action}`));
    }
    byType(focused, 'PantryProductFocus').props.onClose();
    for (const product of stock) assert.ok(byId(h.render(), `${section}-note-item-${product.instanceId}`));
    assert.deepEqual(h.saved(section), stock);
    assert.equal(h.writes(section), 0);
  }
});


test('pending tray permits only Mercadona, Lidl and bonArea with confirmed catalogue artwork', () => {
  const stock = stores.CATALOG_STORES.flatMap(({ key: store }) => [true, false, undefined].map((shelfEligible) => ({
    ...item, instanceId: `${store}-${shelfEligible}`, awaitingPlacement: true, pendingPlacement: true,
    product: { ...milk, store, shelfEligible },
  })));
  stock.push({ ...item, instanceId: 'empty-artwork', awaitingPlacement: true, pendingPlacement: true,
    product: { ...milk, illustrationUrl: '' } });
  for (const section of ['pantry', 'fridge']) {
    const h = harness(section === 'pantry' ? stock : [], { fridgeItems: section === 'fridge' ? stock : [] });
    if (section === 'fridge') selectorFor(h.render(), 'fridge').props.onChange('fridge');
    byId(h.render(), `${section}-pending-products`).props.onPress();
    const tree = h.render();
    const tiles = nodes(tree).filter(node => node.type === 'PantryPendingProduct');
    assert.deepEqual(tiles.map(tile => tile.props.item.instanceId).sort(), ['bonarea-true', 'lidl-true', 'mercadona-true']);
    assert.match(byId(tree, `${section}-pending-products`).props.accessibilityLabel, /pantry.pendingProducts/);
    const forbidden = stock.find(entry => entry.instanceId === 'carrefour-true');
    tiles[0].props.onStart(forbidden, 150, 500);
    assert.equal(byId(h.render(), 'pantry-pending-drag-preview'), undefined);
    selectorFor(h.render(), 'cupboard').props.onChange('list');
    assert.equal(byId(h.render(), `${section}-list`).props.sections.flatMap(group => group.data).length, stock.length);
    assert.deepEqual(h.saved(section), stock);
    assert.equal(h.writes(section), 0);
  }
});

test('ineligible pending stock stays in the list without a pending tray button', () => {
  const stock = [{ ...item, instanceId: 'original', awaitingPlacement: true, pendingPlacement: true,
    product: { ...milk, shelfEligible: false } }];
  const h = harness(stock);
  assert.equal(byId(h.render(), 'pantry-pending-products'), undefined);
  selectorFor(h.render(), 'cupboard').props.onChange('list');
  assert.ok(byId(h.render(), 'pantry-list-item-original'));
  assert.deepEqual(h.saved(), stock);
});


test('no active group never mounts either inventory, including during cart hydration', () => {
  const options = { noCart: true, inventoryReads: [] };
  const h = harness([item], options);
  nodes(h.owner());
  assert.deepEqual(options.inventoryReads, []);
  assert.equal(h.writes('pantry'), 0);
  assert.equal(h.writes('fridge'), 0);
  options.hydrated = false;
  assert.equal(h.owner(), null);
  assert.deepEqual(options.inventoryReads, []);
});
