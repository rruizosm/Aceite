import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/screens/GroupsScreen.tsx', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('  const handleCreate ='), source.indexOf('  const renderGroup ='));
const js = ts.transpileModule(`${code}\nreturn handleCreate;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const creation = deferred(), icon = deferred(), activation = deferred();
  const state = { groups: [], loading: true, modal: true, loads: [], messages: [] };
  const scope = {
    userId: 'u', currentUserId: { current: 'u' }, creatingRef: { current: false }, loadVersion: { current: 0 },
    groups: [], profile: null, newGroupIcon: '🍎', DEFAULT_GROUP_ICON: '🛒',
    createGroup: () => creation.promise, updateGroupIcon: () => icon.promise,
    activateCart: () => activation.promise, updateActiveCartIcon: async () => {},
    setCreating: () => {}, setGroups: fn => { state.groups = fn(state.groups); },
    setHasGroupSnapshot: () => {}, setError: () => {}, setModalVisible: v => { state.modal = v; },
    setLoading: v => { state.loading = v; }, writeStartupCache: () => {}, startupKeys: { groups: x => x },
    load: fresh => { state.loads.push(fresh); }, toast: { show: (...args) => state.messages.push(args) },
    t: key => key, Haptics: { notificationAsync: () => {}, NotificationFeedbackType: { Success: 1 } },
  };
  const handle = new Function('scope', `with (scope) { ${js} }`)(scope);
  return { state, creation, icon, activation, handle, scope };
}

test('group is visible after creation while icon and cart requests are pending', async () => {
  const h = setup();
  const result = h.handle('Casa');
  h.creation.resolve('g');
  await tick();
  assert.equal(h.state.groups[0].id, 'g');
  assert.equal(h.state.groups[0].iconEmoji, '🍎');
  assert.equal(h.state.loading, false);
  assert.equal(h.state.modal, false);
  assert.equal(h.scope.loadVersion.current, 1);
  h.icon.resolve();
  await tick();
  assert.deepEqual(h.state.loads, [true]);
  h.activation.resolve();
  await result;
});

test('icon failure reports partial success and refreshes without claiming creation failed', async () => {
  const h = setup();
  const result = h.handle('Casa');
  h.creation.resolve('g');
  await tick();
  h.icon.reject(new Error('offline'));
  h.activation.resolve();
  await result;
  await tick();
  assert.ok(h.state.messages.some(([message]) => message === 'group.createdIconError'));
  assert.ok(!h.state.messages.some(([message]) => message === 'group.createError'));
  assert.deepEqual(h.state.loads, [true]);
  assert.equal(h.state.groups[0].id, 'g');
});
