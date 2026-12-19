import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = (await readFile(new URL('../../supabase/functions/process-price-alerts/index.ts', import.meta.url), 'utf8'))
  .replace(/^import .*createClient.*;$/m, '');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function worker(respond) {
  let handler;
  const calls = [];
  const admin = { rpc: async (name, params) => {
    calls.push({ name, params });
    return respond(name, params);
  } };
  vm.runInNewContext(js, {
    createClient: () => admin, Response, Date, Map, Set,
    console: { error() {} },
    Deno: { env: { get: (name) => name === 'PROCESS_PRICE_ALERTS_SECRET' ? 'synthetic' : 'unused' },
      serve: (fn) => { handler = fn; } },
  });
  return { calls, invoke: (secret = 'synthetic') => handler(new Request('https://example.invalid', {
    method: 'POST', headers: { 'x-alert-secret': secret },
  })) };
}

test('worker rejects unauthenticated requests before accessing queues', async () => {
  const w = worker(() => { throw Error('Unexpected RPC'); });
  assert.equal((await w.invoke('wrong')).status, 401);
  assert.equal(w.calls.length, 0);
});

test('idle worker checks evaluation queue, claims deliveries and finishes without history matching', async () => {
  const w = worker((name) => ({ data: name === 'evaluate_price_alert_sync' ? { processed: false } : [], error: null }));
  const response = await w.invoke();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { claimed: 0, groups: 0, evaluatedSyncs: 0, evaluatedBatches: 0, evaluatedEvents: 0 });
  assert.deepEqual(w.calls.map(c => c.name), ['evaluate_price_alert_sync', 'claim_price_alert_deliveries', 'dispatch_price_alert_work']);
});

test('worker bounds evaluation and requests durable continuation for remaining publications', async () => {
  const w = worker((name) => ({ data: name === 'evaluate_price_alert_sync'
    ? { processed: true, completed: true, evaluated_events: 25 } : [], error: null }));
  const result = await (await w.invoke()).json();
  assert.equal(result.evaluatedSyncs, 8);
  assert.equal(result.evaluatedBatches, 8);
  assert.equal(result.evaluatedEvents, 200);
  assert.equal(w.calls.filter(c => c.name === 'evaluate_price_alert_sync').length, 8);
  assert.equal(w.calls.at(-1).name, 'dispatch_price_alert_work');
  assert.equal(w.calls.at(-1).params.p_force, true);
});

test('evaluation errors do not proceed to claim/send deliveries', async () => {
  const w = worker(() => ({ data: null, error: { message: 'synthetic evaluation failure' } }));
  const response = await w.invoke();
  assert.equal(response.status, 500);
  assert.equal((await response.json()).phase, 'evaluate_sync');
  assert.deepEqual(w.calls.map(c => c.name), ['evaluate_price_alert_sync']);
});
