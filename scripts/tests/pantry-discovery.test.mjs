import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function harness() {
  const slots = [], deps = [], effects = [], cleanups = [], reads = [], writes = [];
  let cursor = 0, profile = null;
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
    '../context/ProfileContext': { useProfile: () => ({ profile }) },
    '@react-native-async-storage/async-storage': {
      getItem(key) { return new Promise((resolve, reject) => reads.push({ key, resolve, reject })); },
      setItem(key, value) { writes.push({ key, value }); return Promise.resolve(); },
    },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL('../../src/hooks/usePantryDiscovery.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', code)(name => imports[name], module, module.exports);
  return { ...module.exports, reads, writes,
    render(nextProfile = profile) {
      profile = nextProfile;
      cursor = 0;
      const result = module.exports.usePantryDiscovery();
      effects.splice(0).forEach(fn => fn());
      return result;
    },
  };
}
const old = id => ({ id, createdAt: '2026-10-01T10:00:00Z' });

test('only accounts created before the fixed introduction date qualify', () => {
  const h = harness();
  assert.equal(h.render(null).visible, false);
  assert.equal(h.reads.length, 0);
  for (const createdAt of ['invalid', new Date(h.PANTRY_DISCOVERY_INTRODUCED_AT).toISOString(), '2027-01-01T00:00:00Z']) {
    assert.equal(h.pantryDiscoveryKey('new', createdAt), null);
    assert.equal(h.render({ id: 'new', createdAt }).visible, false);
  }
  assert.equal(h.reads.length, 0);
  assert.match(h.pantryDiscoveryKey('old', old('old').createdAt), /:old$/);
});

test('first opening hides immediately, persists, and wins against a late storage read', async () => {
  const h = harness();
  h.render(old('a')).dismiss();
  assert.equal(h.render().visible, false);
  h.reads[0].resolve(null);
  await Promise.resolve();
  assert.equal(h.render().visible, false);
  assert.deepEqual(h.writes, [{ key: h.reads[0].key, value: '1' }]);
  h.render(null);
  assert.equal(h.render(old('a')).visible, false);
  assert.equal(h.reads.length, 1, 'does not reappear after remounting or signing back in');
});

test('unopened old accounts shine and seen accounts remain quiet on subsequent launches', async () => {
  const h = harness();
  h.render(old('a'));
  h.reads[0].resolve(null);
  await Promise.resolve();
  assert.equal(h.render().visible, true);
  h.render().dismiss();
  assert.equal(h.render().visible, false);

  const nextLaunch = harness();
  nextLaunch.render(old('a'));
  nextLaunch.reads[0].resolve('1');
  await Promise.resolve();
  assert.equal(nextLaunch.render().visible, false);
});

test('account changes isolate flags and discard reads from the previous account', async () => {
  const h = harness();
  h.render(old('a'));
  h.render(old('b'));
  h.reads[0].resolve(null);
  await Promise.resolve();
  assert.equal(h.render().visible, false);
  h.reads[1].resolve(null);
  await Promise.resolve();
  assert.equal(h.render().visible, true);
  h.render().dismiss();
  assert.match(h.writes[0].key, /:b$/);
  assert.equal(h.render(old('a')).visible, false, 'no stale highlight while hydrating');
});

test('storage failure does not repeatedly attract attention', async () => {
  const h = harness();
  h.render(old('a'));
  h.reads[0].reject(new Error('unavailable'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.render().visible, false);
});
