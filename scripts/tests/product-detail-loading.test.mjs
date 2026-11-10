import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRevealProductDiscovery, peekLidlDetail } from '../../src/lib/productDetailLoading.ts';

test('the nutrition result waits for an active lookup to settle', () => {
  assert.equal(shouldRevealProductDiscovery(true, false), false);
  assert.equal(shouldRevealProductDiscovery(true, true), true);
});

test('products without a nutrition source resolve immediately', () => {
  assert.equal(shouldRevealProductDiscovery(false, false), true);
});

test('Lidl detail snapshots expire and never cross products or stores', () => {
  const product = { id: 'p1', storeId: 'ES001' };
  const snapshot = { product, fetchedAt: 1000 };
  assert.equal(peekLidlDetail(snapshot, 'p1', 'ES001', 1001), product);
  assert.equal(peekLidlDetail(snapshot, 'p2', 'ES001', 1001), null);
  assert.equal(peekLidlDetail(snapshot, 'p1', 'ES002', 1001), null);
  assert.equal(peekLidlDetail(snapshot, 'p1', null, 1001), null);
  assert.equal(peekLidlDetail(snapshot, 'p1', 'ES001', 301000), null);
  assert.equal(peekLidlDetail(undefined, 'p1', 'ES001', 1001), null);
});

test('Android Mercadona closes after its content slides out, with an instant exit under Reduce Motion', async () => {
  const { readFileSync } = await import('node:fs');
  const { default: ts } = await import('typescript');
  const { jsx, jsxs } = await import('react/jsx-runtime');
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/StoreProductModal.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  for (const [os, reducedMotion, store] of [['android', false, 'mercadona'], ['android', true, 'mercadona'],
    ['android', false, 'dia'], ['ios', false, 'mercadona']]) {
    let closes = 0;
    const animations = [];
    const inputs = {
      'react/jsx-runtime': { jsx, jsxs },
      react: { useState: value => [value, () => {}], useRef: value => ({ current: value }), useEffect() {} },
      'react-native': { Modal: 'Modal', Platform: { OS: os }, useWindowDimensions: () => ({ height: 844 }),
        Animated: { View: 'AnimatedView', Value: class { interpolate(config) { return config; } },
          timing: (_value, config) => ({ start: complete => animations.push({ ...config, complete }) }) },
        Easing: { cubic: 'cubic', out: value => value, inOut: value => value },
      },
      '../context/ThemeContext': { useThemedStyles: () => ({ sheetFull: 'full' }) },
      '../context/LanguageContext': { useTranslation: () => ({ t: key => key, lang: 'es' }) },
      '../context/ProfileContext': { useProfile: () => ({}) },
      '../hooks/useReducedMotion': { useReducedMotion: () => reducedMotion },
      '../hooks/useHeaderTopPadding': { useHeaderTopPadding: value => value },
      '../api/catalog': { productPriceChangeKey: () => 'price' },
      '../api/productDetail': { mirrorDetailKey: () => 'detail' },
      '../lib/catalogRequestCache': { peekCatalogRequest: () => undefined },
      './ProductDetailModal': { default: 'MercadonaDetail' },
    };
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(name => inputs[name] ?? { default: name }, module, module.exports);
    const { props } = module.exports.default({ target: { store, id: '123' }, fullScreen: true, onClose: () => closes++ });
    const animateContent = os === 'android' && store === 'mercadona' && !reducedMotion;
    assert.equal(props.animationType, animateContent || reducedMotion ? 'none' : 'slide');
    props.onShow();
    props.onRequestClose();
    if (animateContent) {
      props.onRequestClose();
      assert.equal(closes, 0);
      assert.deepEqual(animations.map(animation => animation.toValue), [0, 1]);
      animations.at(-1).complete({ finished: true });
    } else assert.equal(animations.length, 0);
    assert.equal(closes, 1);
  }
});

test('visible products warm the same scoped detail and price, with a bounded cancellable batch', async () => {
  const { readFileSync } = await import('node:fs');
  const { default: ts } = await import('typescript');
  const code = ts.transpileModule(readFileSync(new URL('../../src/lib/prefetchProductDetails.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const prices = [], details = [], photos = [], cancelled = [];
  let releaseSlowDetail;
  const slowDetail = new Promise(resolve => { releaseSlowDetail = resolve; });
  const inputs = {
    '../api/catalog': { fetchProductPriceChange: async (...args) => { prices.push(args); } },
    '../api/openFoodFacts': { prefetchOpenFoodFactsNutrition() {} },
    '../api/productDetail': {
      mirrorDetailKey: (...scope) => JSON.stringify(scope),
      fetchMirrorDetail: async (key, store, id) => {
        details.push(JSON.parse(key));
        if (id === '2') {
          await slowDetail;
          throw Error('missing detail');
        }
        return { thumbnail: `${store}-${id}-original` };
      },
    },
    './productDetailLoading': { peekLidlDetail },
    './prefetchProductImages': { prefetchProductDetailPhoto: uri => {
      photos.push(uri);
      return () => cancelled.push(uri);
    } },
  };
  const module = { exports: {} };
  const timers = new Set();
  new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', code)(
    name => inputs[name], module, module.exports, fn => { timers.add(fn); return fn; }, fn => timers.delete(fn),
  );
  const { prefetchProductDetails } = module.exports;
  const lidl = { id: '1', storeId: 'ES001', thumbnail: 'lidl-original' };
  const products = [
    { id: lidl.id, store: 'lidl', lidlDetail: { product: lidl, fetchedAt: Date.now() } },
    ...Array.from({ length: 7 }, (_, i) => ({ id: String(i + 2), store: 'dia' })),
  ];
  const scope = ['ES-CT', '08001', 'ES001', 'ca'];
  prefetchProductDetails(products, ...scope)();
  assert.equal(timers.size, 0);
  const cancel = prefetchProductDetails(products, ...scope);
  for (const fire of timers) fire();
  await new Promise(setImmediate);
  assert.ok(photos.includes('dia-3-original'), 'a slow detail does not hold up the other worker');
  assert.ok(!photos.includes('dia-4-original'), 'the same worker keeps its requests bounded');
  releaseSlowDetail();
  await new Promise(setImmediate);
  assert.equal(prices.length, 6);
  assert.deepEqual(prices[0], ['lidl', '1', '08001', 'ES001']);
  assert.deepEqual(details[0], ['dia', '2', ...scope]);
  assert.deepEqual(photos.toSorted(), ['dia-3-original', 'dia-4-original', 'dia-5-original', 'dia-6-original', 'lidl-original']);
  cancel();
  assert.deepEqual(cancelled, photos);
});
