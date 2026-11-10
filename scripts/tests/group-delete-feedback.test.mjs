import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/lib/deletedGroups.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source.replace(/^import .*;\n/gm, '').replace(/^export /gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function setup() {
  const cache = new Map([['u', [{ id: 'deleted' }, { id: 'kept' }]], ['other', [{ id: 'deleted' }]]]);
  const api = new Function('peekStartupCache', 'startupKeys', 'writeStartupCache', `${code}\nreturn {recordDeletedGroup, excludeDeletedGroups, subscribeDeletedGroups};`)(
    key => cache.get(key) ?? null, { groups: id => id }, (key, value) => cache.set(key, value),
  );
  return { cache, ...api };
}

test('confirmed deletion updates the user snapshot and listeners before navigation', () => {
  const h = setup();
  const events = [];
  const unsubscribe = h.subscribeDeletedGroups((userId, groupId) => events.push([userId, groupId, h.cache.get(userId).map(g => g.id)]));
  h.recordDeletedGroup('u', 'deleted');
  assert.deepEqual(events, [['u', 'deleted', ['kept']]]);
  assert.deepEqual(h.cache.get('other'), [{ id: 'deleted' }]);
  unsubscribe();
  h.recordDeletedGroup('u', 'kept');
  assert.equal(events.length, 1);
});

test('a stale response cannot restore a deleted group and other accounts are isolated', () => {
  const h = setup();
  const stale = [{ id: 'deleted' }, { id: 'kept' }];
  h.recordDeletedGroup('u', 'deleted');
  assert.deepEqual(h.excludeDeletedGroups('u', stale), [{ id: 'kept' }]);
  assert.deepEqual(h.excludeDeletedGroups('other', stale), stale);
});
