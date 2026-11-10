import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { jsx, jsxs } from 'react/jsx-runtime';

function harness(platform = 'ios', available = true) {
  let scheme = 'light';
  const NativeGlass = () => null;
  const imports = {
    'react/jsx-runtime': { jsx, jsxs },
    react: {},
    'react-native': { Platform: { OS: platform }, View: 'View' },
    'expo-glass-effect': { isLiquidGlassAvailable: () => available, GlassView: NativeGlass },
    '../constants/colors': { colors: { get white() { return scheme === 'dark' ? '#262019' : '#ffffff'; } } },
    '../context/ThemeContext': { useTheme: () => ({ scheme }) },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../src/components/GlassSurface.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return { render(nextScheme, props) {
    scheme = nextScheme;
    return module.exports.default(props);
  } };
}

test('light/dark changes update the material without replacing the glass or its children', () => {
  const h = harness();
  const children = jsx('ControlWithState', { value: 'preserved' });
  const props = { children, interactive: true, glassEffectStyle: 'clear', tintColor: '#347a43', style: { height: 44 } };
  const light = h.render('light', props);
  const dark = h.render('dark', props);
  const lightAgain = h.render('light', props);
  for (const element of [dark, lightAgain]) {
    assert.equal(element.type, light.type);
    assert.equal(element.key, light.key, 'a changed key remounts all descendants');
    assert.equal(element.props.children, children);
    assert.equal(element.props.isInteractive, true);
    assert.equal(element.props.glassEffectStyle, 'clear');
    assert.equal(element.props.tintColor, props.tintColor);
    assert.equal(element.props.style, props.style);
  }
  assert.equal(light.props.colorScheme, 'light');
  assert.equal(dark.props.colorScheme, 'dark');
  assert.equal(lightAgain.props.colorScheme, 'light');
});

for (const [platform, available] of [['android', true], ['ios', false]]) {
  test(`${platform}, glass available=${available}: fallback follows theme and keeps children`, () => {
    const h = harness(platform, available);
    const children = jsx('Button', {});
    const light = h.render('light', { children });
    const dark = h.render('dark', { children });
    assert.equal(dark.type, 'View');
    assert.equal(dark.type, light.type);
    assert.equal(dark.key, light.key);
    assert.equal(dark.props.children, children);
    assert.equal(light.props.style[0].backgroundColor, '#ffffff');
    assert.equal(dark.props.style[0].backgroundColor, '#262019');
    assert.equal(h.render('dark', { fallbackColor: '#123456' }).props.style[0].backgroundColor, '#123456');
  });
}
