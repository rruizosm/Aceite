import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';
import { productImageSource } from '../../src/lib/productImageSource.ts';

const original = 'https://www.dia.es/product_images/37776/37776_ISO_0_ES.jpg';
function find(node, type) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === type) return node;
  return (Array.isArray(node.props?.children) ? node.props.children : [node.props?.children])
    .map(child => find(child, type)).find(Boolean);
}
function harness(peekProductThumbnail = (uri) => ({ uri }), usesDecodedProductThumbnails = true) {
  const state = [null, null];
  let stateIndex = 0;
  const imports = {
    react: {
      useState: () => {
        const index = stateIndex++;
        return [state[index], value => { state[index] = value; }];
      },
      useEffect() {},
      useCallback: callback => callback,
    },
    'react/jsx-runtime': { jsx, jsxs }, 'expo-image': { Image: 'Image' },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Icon' },
    'react-native': { View: 'View', StyleSheet: { absoluteFill: {}, create: value => value } },
    '../lib/productImageSource': { productImageSource },
    '../lib/productThumbnailCache': { peekProductThumbnail, usesDecodedProductThumbnails },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/ProductImage.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return (props = {}, type = 'Image') => {
    stateIndex = 0;
    const tree = module.exports.default({ uri: original, style: {}, ...props });
    return type === 'frame' ? tree : find(tree, type);
  };
}

test('Dia list and grid download the small rendition while the detail source remains full resolution', () => {
  const render = harness();
  assert.equal(render({ thumbnail: true }).props.source.uri, `${original}?imwidth=384`);
  assert.equal(render().props.source, original);
  assert.equal(render({ thumbnail: true }).props.cachePolicy, 'memory-disk');
});

test('a failed rendition falls back once to the original without contaminating a recycled product', () => {
  const render = harness();
  render({ thumbnail: true }).props.onError();
  assert.equal(render({ thumbnail: true }).props.source.uri, original);
  const next = 'https://www.dia.es/product_images/192/192_ISO_0_ES.jpg';
  assert.equal(render({ uri: next, thumbnail: true }).props.source.uri, `${next}?imwidth=384`);
});

test('detail image readiness waits for native display or the last source failure', () => {
  let settled = 0;
  const onSettled = () => { settled += 1; };
  const image = harness()({ onSettled });
  assert.equal(settled, 0);
  image.props.onDisplay();
  assert.equal(settled, 1);

  const render = harness();
  render({ thumbnail: true, onSettled }).props.onError();
  assert.equal(settled, 1);
  render({ thumbnail: true, onSettled }).props.onError();
  assert.equal(settled, 2);
  assert.ok(!render({ thumbnail: true, onSettled }));
});

test('thumbnail requests preserve other supermarkets original sources', () => {
  const render = harness();
  for (const uri of ['https://images.bonarea.com/03_70730_1.jpg',
    'https://prod-mercadona.imgix.net/image.jpg?fit=crop&h=300&w=300',
    'https://mam.cdn.schwarz/m/2422053_m.png?im=Resize%3d(384)']) {
    assert.equal(render({ uri, thumbnail: true }).props.source.uri, uri);
  }
});

test('thumbnails show the card surface during loading and behind the photo', () => {
  const uri = 'https://mam.cdn.schwarz/m/2422053_m.png?im=Resize%3d(384)';
  const props = { uri, thumbnail: true };
  for (const render of [harness(() => undefined), harness(), harness(() => undefined, false)]) {
    const frame = render(props, 'frame');
    assert.ok(!find(frame.props.children[0], 'View'));
  }
  const render = harness();
  render(props).props.onError();
  assert.ok(render(props, 'Icon'));
  assert.ok(render({
    ...props, uri: 'https://static-product-catalog.lidlplus.com/images/common/ImagePlaceholderMedium.png',
  }, 'Icon'));
});

function load(file, imports) {
  const code = ts.transpileModule(readFileSync(new URL(`../../src/lib/${file}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return module.exports;
}

test('web prefetch decodes the same Dia source a remounted row can paint synchronously', async () => {
  const decoded = { native: true };
  const calls = [];
  const Image = { loadAsync: async (uri, options) => { calls.push([uri, options]); return decoded; } };
  const cache = load('productThumbnailCache', { 'expo-image': { Image }, 'react-native': { Platform: { OS: 'web' } } });
  const { createImagePrefetchQueue } = await import('../../src/lib/imagePrefetchQueue.ts');
  const prefetch = load('prefetchProductImages', {
    'expo-image': { Image }, './productImageSource': { productImageSource },
    './imagePrefetchQueue': { createImagePrefetchQueue }, './productThumbnailCache': cache,
  });

  assert.ok(!harness(cache.peekProductThumbnail)({ thumbnail: true }));
  const preparation = prefetch.prepareProductImages([original]);
  const sameImage = cache.loadProductThumbnail(`${original}?imwidth=384`);
  await preparation.ready;
  assert.equal(await sameImage, decoded);
  assert.deepEqual(calls, [[`${original}?imwidth=384`, { maxWidth: 384, maxHeight: 384 }]]);
  assert.equal(harness(cache.peekProductThumbnail)({ thumbnail: true }).props.source, decoded);
  assert.equal(harness(cache.peekProductThumbnail)({ thumbnail: true }).props.source, decoded);
  assert.ok(!harness(cache.peekProductThumbnail)({ uri: 'https://example.com/other.jpg', thumbnail: true }));
});

for (const os of ['ios', 'android']) {
  test(`${os} rows use native URL caching from the first render and reset when recycled`, async () => {
    const calls = [];
    const Image = { prefetch: async (...args) => { calls.push(args); return true; } };
    const cache = load('productThumbnailCache', { 'expo-image': { Image }, 'react-native': { Platform: { OS: os } } });
    const { createImagePrefetchQueue } = await import('../../src/lib/imagePrefetchQueue.ts');
    const { prepareProductImages } = load('prefetchProductImages', {
      'expo-image': { Image }, './productImageSource': { productImageSource },
      './imagePrefetchQueue': { createImagePrefetchQueue }, './productThumbnailCache': cache,
    });
    const render = harness(() => assert.fail('native rows should not read an ImageRef'), cache.usesDecodedProductThumbnails);
    const props = { thumbnail: true };
    const cold = render(props).props;
    await prepareProductImages([original]).ready;
    const warm = render(props).props;
    assert.equal(cold.source, `${original}?imwidth=384`);
    assert.equal(warm.source, cold.source);
    assert.equal(cold.contentFit, 'contain');
    assert.equal(warm.contentFit, 'contain');
    assert.equal(warm.recyclingKey, cold.source);
    assert.equal(warm.transition, 0);
    assert.equal(warm.cachePolicy, 'memory-disk');
    assert.deepEqual(calls, [[cold.source, { cachePolicy: 'memory-disk' }]]);

    const next = 'https://example.com/other.jpg';
    const recycled = render({ ...props, uri: next });
    assert.equal(recycled.key, null, 'recycling can reuse the native view');
    assert.equal(recycled.props.source, next);
    assert.equal(recycled.props.recyclingKey, next, 'the previous product image is cleared');
  });
}
