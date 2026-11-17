import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

function load(path, deps = {}, environment = {}) {
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', ...Object.keys(environment), source)(name => {
    assert.ok(name in deps, `Unexpected import ${name}`);
    return deps[name];
  }, module, module.exports, ...Object.values(environment));
  return module.exports;
}
const layout = load('lib/pantryLayout.ts');

test('expiry status uses three calendar days, including today, and rejects missing or invalid dates', () => {
  const status = layout.pantryExpiryStatus;
  for (const value of [undefined, null, '', '2026-02-30', 'bad']) assert.equal(status(value, '2026-10-27'), null);
  assert.equal(status('2026-10-26', '2026-10-27'), 'expired');
  assert.equal(status('2026-10-27', '2026-10-27'), 'soon');
  assert.equal(status('2026-10-30', '2026-10-27'), 'soon');
  assert.equal(status('2026-10-31', '2026-10-27'), null);
  assert.equal(status('2026-03-30', '2026-03-27'), 'soon'); // DST transition.
  assert.equal(status('2026-10-26', '2026-10-23'), 'soon'); // DST transition.
  assert.equal(status('2027-01-02', '2026-12-30'), 'soon');
  assert.equal(layout.pantryLocalDateKey(new Date(2026, 9, 27, 0, 1)), '2026-10-27');
});

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
function focusHarness(reduced = false, extraProps = {}, os = 'ios') {
  let cursor = 0;
  const slots = [], deps = [], pending = [], cleanups = [], repeats = [], cancelled = [], sharedValues = [], timings = [];
  const frames = new Map();
  let nextFrame = 0;
  const colors = { red: '#C62828', ink: '#201A17', accentLight: '#F1E7DD' };
  const { default: Focus } = load('components/PantryProductFocus.tsx', {
    'react/jsx-runtime': { jsx, jsxs },
    './GlassSurface': 'GlassSurface',
    './CatalogTabSelector': { CatalogSegments: 'CatalogSegments' },
    react: {
      useCallback: (fn, next) => {
        const i = cursor++;
        if (!deps[i] || next.some((v, j) => !Object.is(v, deps[i][j]))) {
          deps[i] = next;
          slots[i] = fn;
        }
        return slots[i];
      },
      useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
      useState: initial => {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
      },
      useEffect: (fn, next) => {
        const i = cursor++;
        if (!deps[i] || next.some((v, j) => !Object.is(v, deps[i][j]))) {
          deps[i] = next; pending.push(() => { cleanups[i]?.(); cleanups[i] = fn(); });
        }
      },
    },
    'react-native': { ActivityIndicator: 'Spinner', Keyboard: { dismiss() {} }, KeyboardAvoidingView: 'KeyboardAvoidingView',
      Modal: 'Modal', Platform: { OS: os }, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View',
      StyleSheet: { create: v => v, absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 } },
      useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'expo-image': { Image: 'Image' }, 'expo-blur': { BlurView: 'BlurView' }, 'expo-linear-gradient': { LinearGradient: 'Gradient' },
    '@expo/vector-icons/Ionicons': 'Icon',
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }) },
    'react-native-reanimated': { __esModule: true, default: { View: 'Animated.View' },
      cancelAnimation: v => cancelled.push(v), Easing: { inOut: v => v, cubic: v => v, bezier: () => v => v }, ReduceMotion: { Never: 'never' },
      useAnimatedStyle: fn => ({ ...fn(), evaluate: fn }),
      useSharedValue: initial => {
        const i = cursor++;
        if (!slots[i]) {
          slots[i] = { value: initial, set(value) { this.value = value; } };
          sharedValues.push(slots[i]);
        }
        return slots[i];
      }, withTiming: (value, config, complete) => {
        const animation = { value, config, complete };
        timings.push(animation);
        return animation;
      },
      withRepeat: (animation, count, reverse) => { const result = { animation, count, reverse }; repeats.push(result); return result; } },
    'react-native-worklets': { scheduleOnRN: fn => fn() },
    '../constants/typography': { fonts: {} }, '../constants/colors': { colors },
    '../constants/stores': { STORE_META: { mercadona: { name: 'Mercadona', icon: 'icon' } } },
    '../context/ThemeContext': { useThemedStyles: factory => factory() },
    '../context/LanguageContext': { useTranslation: () => ({ t: key => key }) },
    '../hooks/useReducedMotion': { useReducedMotion: () => reduced }, '../lib/pantryLayout': layout,
  }, {
    requestAnimationFrame(callback) { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  let expiry = '2026-10-30';
  const props = { product: { id: 'milk', name: 'Leche', illustrationUrl: 'photo' }, quantity: 2,
    notes: 'Conservar', kitchenLocation: '', kitchenLocationOptions: [], selectedShelfGroup: null, today: '2026-10-27',
    backgroundRef: { current: null }, onEdit(patch) { if ('expiryDate' in patch) expiry = patch.expiryDate; },
    onReady() {}, onClose() {}, onFinish() {} };
  function render() { cursor = 0; const result = Focus({ ...props, expiryDate: expiry, ...extraProps }); pending.splice(0).forEach(fn => fn()); return nodes(result); }
  return { render, repeats, cancelled, timings, progress: () => sharedValues[0].value,
    setProgress: value => sharedValues[0].set(value), setExpiry: value => { expiry = value; },
    flushFrames() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(callback => callback());
    },
    unmount() { cleanups.forEach(fn => fn?.()); } };
}

function panelBounds(tree) {
  const { top, height } = tree.find(node => node.props?.testID === 'pantry-focus-panel').props.style.at(-1).evaluate();
  return { top, height };
}

test('the keyboard animates the panel in both directions and respects reduced motion', () => {
  for (const os of ['ios', 'android']) for (const reduced of [false, true]) {
    const h = focusHarness(reduced, {}, os);
    const tree = h.render();
    const root = tree.find(node => node.props?.accessibilityViewIsModal);
    const scroll = tree.find(node => node.type === 'ScrollView');
    scroll.props.onContentSizeChange(366, 430);
    const resting = panelBounds(h.render());
    const editing = { top: 100, height: 412 };
    for (const [height, target] of [[520, editing], [844, resting]]) {
      root.props.onLayout({ nativeEvent: { layout: { width: 390, height } } });
      const next = h.render();
      const moves = h.timings.filter(animation => typeof animation.value === 'object');
      if (reduced) {
        assert.equal(moves.length, 0, os);
        assert.deepEqual(panelBounds(next), target, os);
      } else {
        assert.deepEqual(moves.at(-1).value, target, os);
        assert.ok(moves.at(-1).config.duration > 0, os);
      }
    }
  }
});

test('the focused note follows the resized scroll viewport on iOS and Android', () => {
  for (const os of ['ios', 'android']) {
    const h = focusHarness(false, {}, os);
    const tree = h.render();
    const scroll = tree.find(node => node.type === 'ScrollView');
    const root = tree.find(node => node.props?.accessibilityViewIsModal);
    const note = tree.find(node => node.props?.testID === 'pantry-focus-notes');
    const scrolls = [];
    scroll.props.ref.current = { scrollToEnd: options => scrolls.push(options) };
    scroll.props.onLayout({ nativeEvent: { layout: { height: 440 } } });
    scroll.props.onContentSizeChange(366, 520);
    h.render();
    h.flushFrames();
    assert.equal(scrolls.length, 0, os);

    note.props.onFocus();
    const focusedScroll = h.render().find(node => node.type === 'ScrollView');
    h.flushFrames();
    assert.deepEqual(scrolls, [{ animated: false }], os);

    root.props.onLayout({ nativeEvent: { layout: { width: 390, height: 520 } } });
    h.render();
    h.flushFrames();
    assert.equal(scrolls.length, 1, os);

    focusedScroll.props.onLayout({ nativeEvent: { layout: { height: 380 } } });
    focusedScroll.props.onLayout({ nativeEvent: { layout: { height: 340 } } });
    h.render();
    h.flushFrames();
    assert.deepEqual(scrolls, [{ animated: false }, { animated: false }], os);

    scroll.props.onContentSizeChange(366, 550);
    h.render();
    h.flushFrames();
    assert.equal(scrolls.length, 3, os);

    focusedScroll.props.onLayout({ nativeEvent: { layout: { height: 440 } } });
    h.render();
    note.props.onBlur();
    h.render();
    h.flushFrames();
    assert.equal(scrolls.length, 3, os);
  }
});

test('Android zooms from the shelf and returns to its current position before closing', () => {
  let sourceY = 420;
  let hidden = 0;
  let closed = 0;
  const h = focusHarness(false, {
    sourceRef: { current: { measureInWindow: callback => callback(48, sourceY, 52, 52) } },
    onReady() { hidden++; },
    onClose() { closed++; },
  }, 'android');
  const tree = h.render();
  tree.find(node => node.props?.accessibilityViewIsModal).props.ref.current = {
    measureInWindow: callback => callback(8, 20, 390, 844),
  };
  tree.find(node => node.type === 'Modal').props.onShow();
  h.render();
  assert.equal(hidden, 0);
  tree.find(node => node.type === 'Image' && node.props.source === 'photo').props.onLoad();
  h.render();
  h.render();
  assert.equal(hidden, 1);
  assert.equal(h.progress().value, 1);
  const visible = h.render();
  const hero = visible.find(node => node.props?.testID === 'pantry-focus-product');
  const { left, top, width } = hero.props.style[1];
  const transformAtStart = y => [
    { translateX: 40 + 26 - left - width / 2 },
    { translateY: y - 20 + 26 - top - width / 2 },
    { scale: 52 / width },
  ];
  h.setProgress(0);
  assert.deepEqual(hero.props.style.at(-1).evaluate(), { opacity: 1, transform: transformAtStart(420) });
  h.setProgress(1);
  sourceY = 500;
  visible.find(node => node.type === 'Modal').props.onRequestClose();
  assert.equal(h.progress().value, 0);
  assert.equal(closed, 0);
  const complete = h.progress().complete;
  h.setProgress(0);
  assert.deepEqual(hero.props.style.at(-1).evaluate(), { opacity: 1, transform: transformAtStart(500) });
  complete(true);
  assert.equal(closed, 1);
});

test('Android fades the pantry hero with reduced motion or without a measurable source', () => {
  for (const reducedMotion of [true, false]) {
    const h = focusHarness(reducedMotion, {
      sourceRef: { current: { measureInWindow(callback) {
        assert.equal(reducedMotion, false);
        callback(0, 0, 0, 0);
      } } },
      onReady() { assert.fail('A fade should leave the shelf photo visible'); },
    }, 'android');
    const tree = h.render();
    tree.find(node => node.props?.accessibilityViewIsModal).props.ref.current = {
      measureInWindow: callback => callback(0, 0, 390, 844),
    };
    tree.find(node => node.type === 'Modal').props.onShow();
    tree.find(node => node.type === 'Image' && node.props.source === 'photo').props.onLoad();
    h.render();
    h.render();
    const hero = h.render().find(node => node.props?.testID === 'pantry-focus-product');
    h.setProgress(0.5);
    assert.deepEqual(hero.props.style.at(-1).evaluate(), { opacity: 0.5, transform: [] });
  }
});

test('information presents catalog details inside the native focus modal and keeps the focus mounted', () => {
  let opens = 0;
  const details = jsx('CatalogDetails', { productId: 'milk' });
  const h = focusHarness(false, { children: details, onShowDetails: () => opens++ });
  const tree = h.render();
  const modal = tree.find(node => node.type === 'Modal');
  assert.ok(nodes(modal.props.children).includes(details));
  tree.find(node => node.props?.testID === 'pantry-focus-details').props.onPress();
  assert.equal(opens, 1);
  assert.ok(h.render().find(node => node.props?.testID === 'pantry-focus-panel'));
});

test('focus displays package contents beneath the product name when available', () => {
  const h = focusHarness(false, { product: { id: '123', name: 'Leche', metaLabel: '1 L', illustrationUrl: 'photo' } });
  assert.equal(h.render().find(node => node.props?.testID === 'pantry-focus-package').props.children, '1 L');
  assert.equal(focusHarness().render().find(node => node.props?.testID === 'pantry-focus-package'), undefined);
});

test('focus shows expiry warning, pulses its red border, and cancels when the date is cleared', () => {
  const h = focusHarness();
  let tree = h.render();
  const find = id => tree.find(node => node.props?.testID === id);
  assert.ok(find('pantry-focus-expiry-section').props.style.some(style => style?.borderColor === '#C62828'));
  assert.equal(find('pantry-focus-expiry-warning').props.children, 'pantry.expiringSoon');
  tree.find(node => node.type === 'Modal').props.onShow();
  tree.find(node => node.type === 'Image' && node.props.onLoad).props.onLoad();
  h.render(); h.render();
  assert.equal(h.repeats.length, 1);
  assert.equal(h.repeats[0].count, -1);
  assert.equal(h.repeats[0].reverse, true);
  assert.equal(h.repeats[0].animation.config.duration, 800);
  h.setExpiry('2026-10-26'); tree = h.render();
  assert.equal(find('pantry-focus-expiry-warning').props.children, 'pantry.expired');
  find('pantry-focus-clear-expiry').props.onPress(); tree = h.render();
  assert.equal(find('pantry-focus-expiry-warning'), undefined);
  assert.equal(find('pantry-focus-expiry-pulse'), undefined);
  assert.ok(h.cancelled.length > 0);
  h.unmount();
});

test('reduced motion keeps a steady expiry warning without any repeat animation', () => {
  const h = focusHarness(true);
  const tree = h.render();
  tree.find(node => node.type === 'Modal').props.onShow();
  tree.find(node => node.type === 'Image' && node.props.onLoad).props.onLoad();
  h.render(); h.render();
  assert.equal(h.repeats.length, 0);
  assert.ok(tree.some(node => node.props?.testID === 'pantry-focus-expiry-warning'));
  h.unmount();
});

test('the inventory clock refreshes at local midnight and foreground and cleans up its timer', () => {
  let now = new Date(2026, 9, 27, 23, 59, 50).getTime();
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
  let effect, current, foreground, timer, removed = false;
  const cancelled = [];
  const { usePantryToday } = load('hooks/usePantryToday.ts', {
    react: { useState: initial => { current = initial(); return [current, value => { current = value; }]; },
      useEffect: fn => { effect = fn; } },
    'react-native': { AppState: { addEventListener: (_, fn) => { foreground = fn; return { remove() { removed = true; } }; } } },
    '../lib/pantryLayout': { pantryLocalDateKey: () => layout.pantryLocalDateKey(new ClockDate()) },
  }, { Date: ClockDate, setTimeout: (fn, delay) => { timer = { fn, delay }; return timer; }, clearTimeout: id => cancelled.push(id) });
  assert.equal(usePantryToday(), '2026-10-27');
  const cleanup = effect();
  assert.equal(timer.delay, 10100);
  now += 10100; timer.fn();
  assert.equal(current, '2026-10-28');
  now = new Date(2026, 10, 2, 9).getTime(); foreground('active');
  assert.equal(current, '2026-11-02');
  cleanup();
  assert.equal(removed, true);
  assert.ok(cancelled.includes(timer));
});

test('cleared or distant expiry dates have no highlighted field or warning', () => {
  const h = focusHarness();
  for (const date of [null, '2026-10-31']) {
    h.setExpiry(date);
    const tree = h.render();
    assert.equal(tree.some(node => node.props?.testID === 'pantry-focus-expiry-warning'), false);
    assert.equal(tree.some(node => node.props?.testID === 'pantry-focus-expiry-pulse'), false);
  }
  h.unmount();
});


test('focus has no current-list notice and uses compact icon actions', () => {
  const tree = focusHarness().render();
  const find = id => tree.find(node => node.props?.testID === id);
  assert.equal(find('pantry-focus-in-current-list'), undefined);
  assert.ok(nodes(find('pantry-focus-finished')).some(node => node.props?.name === 'trash-outline'));
  const cart = find('pantry-focus-add-cart');
  assert.equal(nodes(cart).some(node => node.type === 'Text'), false);
  assert.equal(nodes(find('pantry-focus-finished')).some(node => node.type === 'Text'), false);
  assert.ok(nodes(cart).some(node => node.props?.name === 'cart-outline' && node.props.color === '#FFFFFF'));
  assert.equal(find('pantry-focus-add-cart').props.disabled, false);
  assert.equal(focusHarness().render().some(node => node.props?.testID === 'pantry-focus-in-current-list'), false);
});

test('finished product waits for the cart before removing, blocks repeated actions and closing', async () => {
  let resolve, writes = 0, removed = 0, closed = 0;
  const h = focusHarness(false, {
    onAddToCart: () => { writes++; return new Promise(done => { resolve = done; }); },
    onFinish: () => removed++, onClose: () => closed++,
  });
  const button = h.render().find(node => node.props?.testID === 'pantry-focus-add-cart');
  const pending = button.props.onPress();
  await button.props.onPress();
  h.render().find(node => node.props?.testID === 'pantry-focus-close').props.onPress();
  h.render().find(node => node.props?.testID === 'pantry-focus-finished').props.onPress();
  assert.equal(writes, 1);
  assert.equal(removed, 0);
  assert.equal(closed, 0);
  resolve();
  await pending;
  assert.equal(removed, 1);
});

test('failed restocking keeps the product and allows retry; compact delete removes without cart writes', async () => {
  let writes = 0, removed = 0;
  const h = focusHarness(false, {
    onAddToCart: async () => { writes++; throw new Error('Sin conexión'); },
    onFinish: () => removed++,
  });
  await h.render().find(node => node.props?.testID === 'pantry-focus-add-cart').props.onPress();
  const tree = h.render();
  assert.equal(tree.find(node => node.props?.testID === 'pantry-focus-error').props.children, 'Sin conexión');
  assert.equal(tree.find(node => node.props?.testID === 'pantry-focus-add-cart').props.disabled, false);
  assert.equal(removed, 0);
  tree.find(node => node.props?.testID === 'pantry-focus-finished').props.onPress();
  assert.equal(removed, 1);
  assert.equal(writes, 1);
});

test('focus lists signed shelves from both sections with distinct identities and routes external choices', () => {
  let chosen = null;
  const h = focusHarness(false, {
    shelfLabels: { 0: { name: 'Desayunos', emoji: '🥣' } }, selectedShelfGroup: 0,
    otherShelfLabels: { 0: { name: 'Lácteos', emoji: '🥛' } },
    onChooseOtherShelf: index => { chosen = index; return true; },
  });
  h.render().find(node => node.props?.testID === 'pantry-focus-shelf-options').props.onPress();
  const tree = h.render();
  const local = tree.find(node => node.props?.testID === 'pantry-focus-shelf-0');
  const other = tree.find(node => node.props?.testID === 'pantry-focus-other-shelf-0');
  assert.equal(local.props.accessibilityState.checked, true);
  assert.equal(other.props.accessibilityState.checked, false);
  assert.equal(other.props.accessibilityLabel, 'pantry.fridge: 🥛 Lácteos');
  other.props.onPress();
  assert.equal(chosen, 0);
  assert.equal(h.render().find(node => node.props?.testID === 'pantry-focus-shelf-options').props.accessibilityState.expanded, false);
});


test('original-only focus has a smaller rounded white photo, shared panel and no shelves', () => {
  for (const section of ['pantry', 'fridge']) {
    let closed = 0;
    const h = focusHarness(false, { section, onClose: () => { closed++; }, product: {
      id: '123', name: 'Leche', illustrationUrl: 'fallback', originalImageUrl: 'original', shelfEligible: false,
    } });
    const rendered = h.render();
    assert.equal(rendered.some(node => node.props?.testID === 'pantry-focus-shelves'), false);
    assert.equal(rendered.some(node => node.props?.testID === 'pantry-focus-shelf-options'), false);
    const panel = rendered.find(node => node.props?.testID === 'pantry-focus-panel');
    const contents = nodes(panel);
    assert.equal(contents.some(node => node.type === 'Image' && node.props?.source === 'original'), false);
    assert.equal(rendered.some(node => node.props?.testID === 'pantry-focus-inline-product'), false);
    const photo = rendered.find(node => node.props?.testID === 'pantry-focus-product');
    assert.ok(nodes(photo).some(node => node.type === 'Image' && node.props?.source === 'original'));
    assert.ok(photo.props.style.some(style => style?.backgroundColor === '#FFFFFF'));
    const illustratedTree = focusHarness(false, { section }).render();
    const illustratedPanel = illustratedTree.find(node => node.props?.testID === 'pantry-focus-panel');
    const illustratedPhoto = illustratedTree.find(node => node.props?.testID === 'pantry-focus-product');
    assert.deepEqual(panel.props.style.slice(0, 2), illustratedPanel.props.style.slice(0, 2));
    const actualBounds = photo.props.style[1];
    const illustratedBounds = illustratedPhoto.props.style[1];
    assert.equal(actualBounds.width, illustratedBounds.width * 0.8);
    assert.equal(actualBounds.height, illustratedBounds.height * 0.8);
    assert.equal(actualBounds.left + actualBounds.width / 2, illustratedBounds.left + illustratedBounds.width / 2);
    assert.equal(actualBounds.top + actualBounds.height / 2, illustratedBounds.top + illustratedBounds.height / 2);
    const background = photo.props.style.find(style => style?.backgroundColor === '#FFFFFF');
    assert.equal(background.borderRadius, 20);
    assert.equal(background.overflow, 'hidden');
    assert.equal(illustratedPhoto.props.style.some(style => style?.backgroundColor === '#FFFFFF'), false);
    assert.ok(nodes(illustratedPhoto).some(node => node.type === 'Image' && node.props?.source === 'photo'));
    assert.equal(contents.some(node => node.props?.testID === 'pantry-focus-close'), false);
    const close = rendered.find(node => node.props?.testID === 'pantry-focus-close');
    const container = rendered.find(node => node.props?.testID === 'pantry-focus-close-container');
    const illustrated = focusHarness().render().find(node => node.props?.testID === 'pantry-focus-close-container');
    assert.deepEqual(container.props.style.slice(0, 2), illustrated.props.style.slice(0, 2));
    assert.equal(rendered.filter(node => node.props?.testID === 'pantry-focus-close').length, 1);
    close.props.onPress();
    assert.equal(closed, 1);
    assert.ok(focusHarness().render().some(node => node.props?.testID === 'pantry-focus-shelves'));
  }
});


test('the external close button fades with the product panel throughout opening and closing', () => {
  for (const reduced of [false, true]) for (const originalOnly of [false, true]) {
    const h = focusHarness(reduced, { product: { id: '123', name: 'Leche', illustrationUrl: 'photo', shelfEligible: !originalOnly } });
    const tree = h.render();
    const panel = tree.find(node => node.props?.testID === 'pantry-focus-panel');
    const container = tree.find(node => node.props?.testID === 'pantry-focus-close-container');
    assert.ok(container);
    assert.ok(nodes(container).some(node => node.props?.testID === 'pantry-focus-close'));
    const panelAnimation = panel.props.style.find(style => style?.evaluate);
    const closeAnimation = container.props.style.find(style => style?.evaluate);
    for (const progress of [0, 0.4, 1, 0.6, 0]) {
      h.setProgress(progress);
      assert.equal(closeAnimation.evaluate().opacity, progress);
      assert.equal(closeAnimation.evaluate().opacity, panelAnimation.evaluate().opacity);
    }
  }
});


test('information panel fits its content, keeps actions close and leaves room below the card', () => {
  const h = focusHarness();
  let tree = h.render();
  const scroll = tree.find(node => node.type === 'ScrollView');
  assert.equal(scroll.props.contentContainerStyle.flexGrow, undefined, 'measure intrinsic content without filling the panel');
  tree.find(node => node.props?.testID === 'pantry-focus-actions').props.onLayout({ nativeEvent: { layout: { height: 61.6 } } });
  scroll.props.onContentSizeChange(366, 320);
  tree = h.render();
  const bounds = panelBounds(tree);
  const bottom = 34 + 48 - 36;
  assert.equal(844 - bounds.top - bounds.height, bottom);
  assert.equal(bounds.height, 384);
  const actions = tree.find(node => node.type === 'View' && nodes(node.props?.children)
    .some(child => child.props?.testID === 'pantry-focus-add-cart') && node.props?.style?.justifyContent === 'flex-end');
  assert.ok(actions);
  assert.equal(actions.props.style.marginTop, undefined);
  assert.equal(actions.props.style.paddingTop, 4);
  assert.equal(actions.props.style.flexShrink, 0);
  assert.equal(actions.props.style.paddingBottom, 16);
  assert.ok(!nodes(scroll).some(node => node.props?.testID === 'pantry-focus-add-cart'));
  assert.ok(!nodes(scroll).some(node => node.props?.testID === 'pantry-focus-finished'));
  for (const height of [450, 500, 260]) {
    scroll.props.onContentSizeChange(366, height);
    const resizedTree = h.render();
    const resized = panelBounds(resizedTree);
    assert.equal(844 - resized.top - resized.height, bottom, 'actions remain anchored as dropdowns grow and shrink');
    assert.equal(resizedTree.find(node => node.props?.testID === 'pantry-focus-actions').props.style.flexShrink, 0);
    assert.equal(resized.height, Math.ceil(height + 61.6 + 2), 'grow and shrink with the entire form, beyond the old 480/65% cap');
  }
  scroll.props.onContentSizeChange(366, 1200);
  const expanded = panelBounds(h.render());
  assert.ok(expanded.height < 1200, 'long content retains bounded scroll space');
  assert.equal(844 - expanded.top - expanded.height, bottom);
  assert.equal(expanded.top, 44 + Math.min(120, 390 * 0.3) + 12 + 36, 'limit only at the screen space reserved below the photo');
});
