import test from 'node:test';
import assert from 'node:assert/strict';
import { createHiperberRequester } from './hiperber-http.mjs';
const options = { delay: 0, wait: async () => {} };
test('reintenta red/5xx, acepta 404 solo en nutrición y rechaza JSON corrupto', async () => {
  let calls = 0;
  const request = createHiperberRequester({ ...options, fetchImpl: async () => {
    calls++; if (calls === 1) throw new Error('Network');
    return calls === 2 ? new Response('', { status: 503 }) : Response.json({ products: [] });
  } });
  assert.deepEqual((await request('https://example.test')).payload, { products: [] }); assert.equal(calls, 3);
  const missing = createHiperberRequester({ ...options, fetchImpl: async () => new Response('', { status: 404 }) });
  assert.equal((await missing('https://example.test', {}, { allowMissing: true })).status, 404);
  await assert.rejects(missing('https://example.test'), /404/);
  const corrupt = createHiperberRequester({ ...options, fetchImpl: async () => new Response('bad json') });
  await assert.rejects(corrupt('https://example.test'));
});
test('tras 401/403/429 no se vuelve a llamar a la fuente con el mismo cliente', async () => {
  for (const status of [401, 403, 429]) {
    let calls = 0;
    const request = createHiperberRequester({ ...options, fetchImpl: async () => { calls++; return new Response('', { status }); } });
    await assert.rejects(request('https://example.test'), new RegExp(String(status)));
    await assert.rejects(request('https://example.test'), new RegExp(String(status)));
    assert.equal(calls, 1);
  }
});
test('cierra el cuerpo de los 404 para liberar las conexiones del censo nutricional', async () => {
  let cancelled = 0;
  const request = createHiperberRequester({ ...options, fetchImpl: async () => new Response(new ReadableStream({
    cancel() { cancelled++; },
  }), { status: 404 }) });
  await request('https://example.test', {}, { allowMissing: true });
  assert.equal(cancelled, 1);
});
