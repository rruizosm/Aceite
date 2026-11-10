import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

function harness() {
  const slots = [], dependencies = [], effects = [], cleanups = [], animations = [];
  let cursor = 0;
  class Value {
    constructor(value) { this.value = value; }
    interpolate(config) { return { source: this, config }; }
  }
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useState(value) { const i = cursor++; if (!(i in slots)) slots[i] = value;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useEffect(fn, deps) { const i = cursor++;
      if (!dependencies[i] || deps.some((value, index) => value !== dependencies[i][index])) {
        dependencies[i] = deps; effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); });
      }
    },
  };
  react.useLayoutEffect = react.useEffect;
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs }, './TabBarScrollContext': { TabBarScrollRouteContext: {} },
    'react-native': { Animated: { Value, timing(value, config) {
      const animation = { config, stopped: false, start() {}, stop() { this.stopped = true; } };
      animations.push(animation); return animation;
    } }, Easing: { out: fn => fn, cubic: value => value } },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../src/context/FloatingNavigationContext.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return { animations, render(activeRoute = 'pantry', reducedMotion = false) {
    cursor = 0;
    const tree = module.exports.FloatingNavigationProvider({ activeRoute, reducedMotion, children: 'screens' });
    effects.splice(0).forEach(fn => fn());
    return tree.props.value;
  } };
}

test('pending panel hides navigation and reverses the same animation when dismissed', () => {
  const h = harness();
  const initial = h.render();
  initial.setHidden('pantry', true);
  assert.equal(h.animations.at(-1).config.toValue, 1, 'starts before the next React render');
  const hidden = h.render();
  assert.equal(hidden.hidden, true);
  assert.equal(h.animations.at(-1).config.toValue, 1);
  assert.equal(h.animations.at(-1).config.useNativeDriver, true);
  assert.equal(hidden.progress, initial.progress);
  const opening = h.animations.at(-1);
  hidden.setHidden('pantry', false);
  assert.equal(h.render().hidden, false);
  assert.equal(opening.stopped, true);
  assert.equal(h.animations.at(-1).config.toValue, 0);
});

test('inactive screens cannot hide navigation and stale cleanup cannot clear another owner', () => {
  const h = harness();
  h.render().setHidden('pantry', true);
  assert.equal(h.render('catalog').hidden, false);
  h.render('catalog').setHidden('catalog', true);
  h.render('catalog').setHidden('pantry', false);
  assert.equal(h.render('catalog').hidden, true);
});

test('Reduce Motion changes navigation visibility immediately', () => {
  const h = harness();
  h.render('pantry', true).setHidden('pantry', true);
  assert.equal(h.render('pantry', true).hidden, true);
  assert.equal(h.animations.at(-1).config.duration, 0);
});
