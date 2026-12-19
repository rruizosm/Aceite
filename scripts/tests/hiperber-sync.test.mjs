import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHiperberSync } from '../sync-hiperber.mjs';
import { validateHiperberSnapshot } from '../lib/hiperber-snapshot.mjs';

function snapshot() {
  const syncedAt = new Date().toISOString();
  const locations = Array.from({ length: 6 }, (_, index) => ({ id: `${index}D`, zone_id: String(index), enabled: true, published: true, synced_at: syncedAt }));
  const categories = locations.flatMap(location => Array.from({ length: 5 }, (_, i) => [
    { id: String(i), parent_id: null }, { id: `${i}:sub`, parent_id: String(i) },
  ]).flat().map(row => ({ ...row, name: 'Categoría', location_id: location.id, published: true, synced_at: syncedAt })));
  const products = locations.flatMap(location => Array.from({ length: 5000 }, (_, index) => ({ id: String(index), location_id: location.id,
    display_name: `Producto ${index}`, unit_price: 1, ean: '123', root_category_id: '0', category_id: '0:sub', published: true, synced_at: syncedAt, nutrition: 'No confiar en este texto' })));
  return { version: 2, complete: true, syncedAt, locations, categories, products,
    summaries: locations.map(location => ({ locationId: location.id, total: 5000, downloaded: 5000, accepted: 5000, rejected: 0 })),
    nutritionDetails: [{ ean: '123', httpStatus: 404, checkedAt: syncedAt }] };
}
async function withSnapshot(data, callback) {
  const directory = await mkdtemp(join(tmpdir(), 'hiperber-sync-test-'));
  const originalFetch = globalThis.fetch;
  try {
    const input = join(directory, 'input.json'); await writeFile(input, JSON.stringify(data));
    await callback({ IMPORT_FILE: input, OUTPUT_FILE: join(directory, 'output.json'), SUPABASE_URL: 'https://database.example.test', SUPABASE_SERVICE_ROLE: 'test-key' });
  } finally { globalThis.fetch = originalFetch; await rm(directory, { recursive: true, force: true }); }
}

test('publica seis centros solo tras validar catálogo y nutrición; las bajas y el estado van al final', async () => {
  await withSnapshot(snapshot(), async env => {
    const calls = []; let productCount = 0;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method ?? 'GET' });
      if (init.method === 'POST' && url.includes('/hiperber_products?')) {
        const rows = JSON.parse(init.body); productCount += rows.length;
        assert(rows.every(row => row.nutrition === null && row.ingredients === null));
      }
      return init.method === 'POST' ? new Response(null, { status: 201 }) : Response.json([]);
    };
    const result = await runHiperberSync(env);
    assert.equal(result.locations.length, 6); assert.equal(productCount, 30000);
    const lastProduct = calls.findLastIndex(call => call.method === 'POST' && call.url.includes('/hiperber_products?'));
    const firstStale = calls.findIndex(call => call.url.includes('synced_at=lt.'));
    assert(firstStale > lastProduct);
    assert.equal(calls.at(-1).method, 'POST'); assert.match(calls.at(-1).url, /catalog_sync_status/);
  });
});

test('fallos de escritura no despublican ni marcan el sync como completado', async () => {
  await withSnapshot(snapshot(), async env => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method ?? 'GET' });
      if (url.includes('/hiperber_products?')) return new Response('Denied', { status: 403 });
      return init.method === 'POST' ? new Response(null, { status: 201 }) : Response.json([]);
    };
    await assert.rejects(runHiperberSync(env), /403/);
    assert(!calls.some(call => call.url.includes('synced_at=lt.') || (call.method === 'POST' && call.url.includes('catalog_sync_status'))));
  });
});

test('snapshot parcial, nutrición caducada o inventario duplicado abortan sin ninguna llamada remota', async () => {
  for (const mutate of [data => { data.complete = false; }, data => { data.nutritionDetails[0].checkedAt = '2026-01-01'; },
    data => { data.locations[1] = data.locations[0]; }, data => { data.products.pop(); }]) {
    const data = snapshot(); mutate(data);
    await withSnapshot(data, async env => {
      let calls = 0; globalThis.fetch = async () => { calls++; throw new Error('Unexpected request'); };
      await assert.rejects(runHiperberSync(env)); assert.equal(calls, 0);
    });
  }
});

test('rechaza categorías ajenas y totales no numéricos; admite un centro nuevo completo', () => {
  const data = snapshot(); data.products[0].category_id = 'missing'; assert.throws(() => validateHiperberSnapshot(data));
  const invalid = snapshot(); invalid.summaries[0].total = null; assert.throws(() => validateHiperberSnapshot(invalid));
  const extra = snapshot(), location = { ...extra.locations[0], id: 'newD', zone_id: '99' };
  extra.locations.push(location);
  extra.summaries.push({ ...extra.summaries[0], locationId: location.id });
  extra.categories.push(...extra.categories.filter(row => row.location_id === '0D').map(row => ({ ...row, location_id: location.id })));
  extra.products.push(...extra.products.filter(row => row.location_id === '0D').map(row => ({ ...row, location_id: location.id })));
  assert.doesNotThrow(() => validateHiperberSnapshot(extra));
});

test('DRY_RUN valida y genera el snapshot sin tocar Supabase', async () => {
  await withSnapshot(snapshot(), async env => {
    globalThis.fetch = async () => { throw new Error('Unexpected remote write'); };
    const result = await runHiperberSync({ ...env, DRY_RUN: '1' });
    assert.equal(result.version, 2); assert.equal(result.nutritionSummary.missing, 1);
  });
});
