import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function harness() {
  const slots = [], deps = [], effects = [], cleanups = [], reads = [], writes = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = value; }];
    },
    useEffect(fn, next) {
      const i = cursor++;
      if (!deps[i] || next.some((v, j) => v !== deps[i][j])) {
        deps[i] = next;
        effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); });
      }
    },
    useCallback: fn => fn,
  };
  const imports = {
    react,
    '@react-native-async-storage/async-storage': {
      getItem(key) { return new Promise((resolve, reject) => reads.push({ key, resolve, reject })); },
      setItem(key, value) { writes.push({ key, value }); return Promise.resolve(); },
    },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL('../../src/hooks/usePantryWelcome.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return { ...module.exports, reads, writes,
    render(userId = 'a', active = true) {
      cursor = 0;
      const result = module.exports.usePantryWelcome(userId, active);
      effects.splice(0).forEach(fn => fn());
      return result;
    },
  };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test('preloaded/inactive pantry and signed-out screens do not open or consume welcome', () => {
  const h = harness();
  assert.equal(h.render('a', false).visible, false);
  assert.equal(h.render(null, true).visible, false);
  assert.equal(h.reads.length, 0);
  assert.equal(h.writes.length, 0);
});

test('first focused visit opens once and dismissal persists per account', async () => {
  const h = harness();
  h.render();
  h.reads[0].resolve(null);
  await flush();
  assert.equal(h.render().visible, true);
  h.render().dismiss();
  assert.equal(h.render().visible, false);
  assert.deepEqual(h.writes, [{ key: '@pantry_welcome_seen:v1:a', value: '1' }]);
  h.render('a', false);
  assert.equal(h.render('a', true).visible, false);
  assert.equal(h.reads.length, 1);
  const restart = harness();
  restart.render();
  restart.reads[0].resolve('1');
  await flush();
  assert.equal(restart.render().visible, false);
});

test('late reads after leaving or switching account cannot show another account’s welcome', async () => {
  const h = harness();
  h.render('a');
  h.render('b');
  h.reads[0].resolve(null);
  await flush();
  assert.equal(h.render('b').visible, false);
  h.reads[1].resolve(null);
  await flush();
  assert.equal(h.render('b').visible, true);
  h.render('b').dismiss();
  assert.equal(h.writes[0].key, '@pantry_welcome_seen:v1:b');
  h.render('a');
  h.render('a', false);
  h.reads[2].resolve(null);
  await flush();
  assert.equal(h.render('a', false).visible, false);
});

test('leaving without dismissing allows the welcome on the next real visit', async () => {
  const h = harness();
  h.render();
  h.reads[0].resolve(null);
  await flush();
  assert.equal(h.render().visible, true);
  assert.equal(h.render('a', false).visible, false);
  h.render('a', true);
  h.reads[1].resolve(null);
  await flush();
  assert.equal(h.render().visible, true);
  assert.equal(h.writes.length, 0);
});

test('storage failures do not prevent access to pantry', async () => {
  const h = harness();
  h.render();
  h.reads[0].reject(new Error('disk unavailable'));
  await flush();
  assert.equal(h.render().visible, false);
});
