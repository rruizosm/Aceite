import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/screens/GroupDetailScreen.tsx', import.meta.url), 'utf8');
const fragment = source.slice(source.indexOf('  const load = useCallback('), source.indexOf('  useFocusEffect('));
const code = ts.transpileModule(`${fragment}\nreturn load;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const group = deferred(), memberships = deferred(), items = deferred();
  const state = { group: null, loading: true, cartLoading: true, cartError: false, items: [] };
  const scope = {
    groupId: 'g', viewerId: 'u', isPremium: false, profileLoading: false,
    activeListId: null, lidlStoreId: null, lang: 'es', resolveCartCategories: async rows => rows,
    hasGroupedCartCategories: () => true,
    GROUP_CART_LIMIT_RELEASE_ENABLED: true, loadVersion: { current: 0 },
    canShowCachedCart: true, hasCartSnapshot: { current: false },
    startupKeys: { groupCart: (user, group) => `${user}:${group}`, legacyGroupCart: () => 'legacy' },
    writeStartupCache: () => {}, peekStartupCache: () => null, readStartupCache: async () => null,
    useCallback: fn => fn, fetchGroupDetail: () => group.promise,
    fetchMyCartMemberships: () => memberships.promise, fetchGroupItems: () => items.promise,
    groupCartIsLocked: groups => groups.locked,
    setGroup: v => { state.group = v; }, setLoading: v => { state.loading = v; },
    setCartLoading: v => { state.cartLoading = v; }, setCartError: v => { state.cartError = v; },
    setItems: v => { state.items = v; }, setCartLocked: v => { state.locked = v; }, setCartExpanded: () => {},
  };
  const load = new Function('scope', `with (scope) { ${code} }`)(scope);
  return { group, memberships, items, state, scope, load };
}

test('group renders before a slow cart resolves', async () => {
  const h = setup();
  const loading = h.load();
  h.group.resolve({ id: 'g', name: 'Casa' });
  await tick();
  assert.equal(h.state.group.name, 'Casa');
  assert.equal(h.state.loading, false);
  assert.equal(h.state.cartLoading, true);
  h.memberships.resolve({ locked: false });
  await tick();
  h.items.resolve([{ id: 'p' }]);
  await loading;
  assert.equal(h.state.cartLoading, false);
  assert.equal(h.state.items.length, 1);
});

test('a cached cart stays visible during revalidation with the limit enabled', async () => {
  const h = setup();
  h.scope.hasCartSnapshot.current = true;
  h.state.items = [{ id: 'cached' }];
  h.state.cartLoading = false;
  const loading = h.load();
  assert.equal(h.state.cartLoading, false);
  assert.deepEqual(h.state.items, [{ id: 'cached' }]);
  h.group.resolve({ id: 'g' });
  h.memberships.resolve({ locked: false });
  await tick();
  h.items.resolve([{ id: 'updated' }]);
  await loading;
  assert.deepEqual(h.state.items, [{ id: 'updated' }]);
});

test('legacy rows only become visible after grouping when the remote cart fails', async () => {
  const h = setup();
  const grouping = deferred();
  let written = false;
  h.scope.readStartupCache = async key => key === 'legacy' ? [{ id: 'old', categoryName: 'Pescado' }] : null;
  h.scope.resolveCartCategories = async () => grouping.promise;
  h.scope.hasGroupedCartCategories = () => false;
  h.scope.writeStartupCache = () => { written = true; };
  const loading = h.load();
  h.group.resolve({ id: 'g' });
  h.memberships.resolve({ locked: false });
  await tick();
  h.items.reject(new Error('offline'));
  await tick();
  assert.equal(h.state.cartLoading, true);
  assert.deepEqual(h.state.items, []);
  grouping.resolve([{ id: 'old', categoryName: 'Pescado' }]);
  await loading;
  assert.equal(h.state.cartLoading, false);
  assert.equal(h.state.items[0].id, 'old');
  assert.equal(written, false);
});

test('cached items are hidden while access is uncertain', async () => {
  const h = setup();
  h.scope.canShowCachedCart = false;
  h.scope.hasCartSnapshot.current = true;
  h.state.items = [{ id: 'cached' }];
  const loading = h.load();
  assert.equal(h.state.cartLoading, true);
  assert.deepEqual(h.state.items, []);
  h.group.resolve({ id: 'g' });
  h.memberships.resolve({ locked: true });
  await loading;
  assert.equal(h.state.locked, true);
});

test('cart errors leave the group visible and allow a separate error state', async () => {
  const h = setup();
  const loading = h.load();
  h.group.resolve({ id: 'g' });
  h.memberships.reject(new Error('offline'));
  await loading;
  assert.equal(h.state.group.id, 'g');
  assert.equal(h.state.cartError, true);
  assert.equal(h.state.cartLoading, false);
});

test('locked carts are not requested', async () => {
  const h = setup();
  let requested = false;
  h.scope.fetchGroupItems = () => { requested = true; return Promise.resolve([]); };
  const loading = h.load();
  h.group.resolve({ id: 'g' });
  h.memberships.resolve({ locked: true });
  await loading;
  assert.equal(requested, false);
  assert.equal(h.state.locked, true);
});
