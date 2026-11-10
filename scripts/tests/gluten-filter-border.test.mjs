import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

function harness(initialSelected = false) {
  const slots = [], dependencies = [], effects = [], cleanups = [], animations = [];
  let cursor = 0, reducedMotion = false, animatedProps, segment;
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState() { const i = cursor++; slots[i] ??= { width: 320, height: 56 }; return [slots[i], () => {}]; },
    useCallback(fn) { const i = cursor++; return slots[i] ??= fn; },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!dependencies[i] || deps.some((value, index) => value !== dependencies[i][index])) {
        dependencies[i] = deps;
        effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); });
      }
    },
  };
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs },
    'react-native': { StyleSheet: { absoluteFill: {} }, View: 'View' },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    '../constants/colors': { colors: { border: 'gray', accentMid: 'blue' } },
    '../hooks/useReducedMotion': { useReducedMotion: () => reducedMotion },
    'react-native-reanimated': {
      __esModule: true, default: { createAnimatedComponent: value => value },
      cancelAnimation() {}, Easing: { linear: value => value }, runOnJS: fn => fn,
      useSharedValue(value) {
        const i = cursor++;
        segment = slots[i] ??= {
          value, get() { return this.value; },
          set(animation) { animations.push({ ...animation, from: this.value }); },
        };
        return segment;
      },
      useAnimatedProps(fn) { animatedProps = fn; return {}; },
      withTiming: (target, config, complete) => ({ target, config, complete }),
    },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/GlutenFilterBorder.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  const render = (selected = initialSelected, onComplete = () => {}, reduce = false) => {
    reducedMotion = reduce;
    cursor = 0;
    module.exports.default({ selected, onComplete });
    effects.splice(0).forEach(fn => fn());
  };
  return {
    render, animations,
    get segment() { return segment.value; },
    props: () => animatedProps(),
    advance(fraction) {
      const animation = animations.at(-1);
      segment.value = Object.fromEntries(Object.keys(animation.target).map(key =>
        [key, animation.from[key] + (animation.target[key] - animation.from[key]) * fraction]));
      if (fraction === 1) animation.complete(true);
    },
  };
}

test('fill and empty advance clockwise by moving opposite ends of the same segment', () => {
  const h = harness();
  h.render();
  h.render(true);
  assert.deepEqual(h.animations.at(-1).target, { start: 0, end: 1 });
  h.advance(1);
  h.render(false);
  h.advance(0.25);
  assert.deepEqual(h.segment, { start: 0.25, end: 1 });
  h.advance(1);
  assert.equal(h.props().strokeOpacity, 0);
});

test('rapid toggles keep both endpoints continuous, including across the top seam', () => {
  const h = harness();
  h.render();
  h.render(true);
  h.advance(0.4);
  const before = h.props();
  h.render(false);
  assert.deepEqual(h.props(), before, 'changing selection must not relocate the visible stroke');
  assert.deepEqual(h.animations.at(-1).from, { start: 0, end: 0.4 });
  assert.equal(h.animations.at(-1).config.duration, 260);
  h.advance(0.5);
  h.render(true);
  assert.deepEqual(h.animations.at(-1).from, { start: 0.2, end: 0.4 });
  assert.deepEqual(h.animations.at(-1).target, { start: 0.2, end: 1.2 });
  h.advance(1);
  const [dash, gap] = h.props().strokeDasharray;
  assert.ok(dash > 0);
  assert.equal(gap, 0, 'the full stroke wraps continuously across the top seam');
  h.render(false);
  assert.deepEqual(h.animations.at(-1).target, { start: 1.2, end: 1.2 });
});

test('only the current completed transition closes the sheet; mount never closes it', () => {
  const h = harness();
  let closed = 0;
  const close = () => closed++;
  h.render(false, close);
  h.advance(1);
  assert.equal(closed, 0);
  h.render(true, close);
  const stale = h.animations.at(-1);
  h.advance(0.5);
  h.render(false, close);
  stale.complete(true);
  assert.equal(closed, 0);
  h.advance(1);
  assert.equal(closed, 1);
});

test('Reduce Motion finishes the pending selection immediately without losing completion', () => {
  const h = harness();
  let closed = 0;
  const close = () => closed++;
  h.render(false, close);
  h.render(true, close);
  h.advance(0.3);
  h.render(true, close, true);
  assert.equal(h.animations.at(-1).config.duration, 0);
  h.advance(1);
  assert.equal(closed, 1);
});
