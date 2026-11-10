#!/usr/bin/env node
// Read-only audit, also usable after the published project PNGs are removed.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const root = resolve(process.env.FROIZ_BATCH_DIR ?? 'assets/product-cutouts/froiz-20261104-imagegen-500');
if (!root.startsWith(resolve('assets/product-cutouts') + '/')) throw Error('Unexpected batch directory');
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!key || !url || !['auth.quefalta.es', 'gkffvigcnsesbaihycay.supabase.co'].includes(new URL(url).hostname)) throw Error('Missing credentials or unexpected project');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const load = async path => JSON.parse(await readFile(join(root, path), 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selected = await load('manifest.json');
const manifest = await load('storage-manifest.json');
const baseline = await load('catalog-before.json');
const rows = [];
const ids = [...new Set([...manifest.products.map(p => p.id), ...Object.keys(selected.prior_illustrations ?? {})])];
for (let offset = 0; offset < ids.length; offset += 100) {
  const { data, error } = await db.from('froiz_products')
    .select('id,display_name,thumbnail,published,available,illustration_url,unit_price,synced_at')
    .in('id', ids.slice(offset, offset + 100));
  if (error) throw Error(error.message);
  rows.push(...data);
}
for (const [id, previousUrl] of Object.entries(selected.prior_illustrations ?? {})) {
  if (rows.find(row => row.id === id)?.illustration_url !== previousUrl) throw Error(`Prior URL changed: ${id}`);
}
const results = [];
for (let offset = 0; offset < manifest.products.length; offset += 8) {
  const group = await Promise.all(manifest.products.slice(offset, offset + 8).map(async entry => {
    const publication = await load(`publications/${entry.id}.json`);
    const review = await load(`receipts/${entry.id}.json`);
    const row = rows.find(row => row.id === entry.id);
    const before = baseline.find(row => row.id === entry.id);
    if (!row || row.illustration_url !== publication.url || !review.visual_review_accepted
      || review.output_sha256 !== entry.master_sha256) throw Error(`Publication/review mismatch: ${entry.id}`);
    for (const column of ['display_name', 'thumbnail', 'published', 'available', 'unit_price', 'synced_at']) {
      if (row[column] !== before?.[column]) throw Error(`Catalog changed: ${entry.id}/${column}`);
    }
    const localBytes = await readFile(join(root, entry.file));
    if (sha(localBytes) !== entry.sha256) throw Error(`Local WebP changed: ${entry.id}`);
    const response = await fetch(publication.url, { signal: AbortSignal.timeout(60000) });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')
      || sha(bytes) !== entry.sha256 || bytes.length !== entry.bytes) throw Error(`Public download mismatch: ${entry.id}`);
    return { id: entry.id, url: publication.url, http_status: response.status,
      content_type: response.headers.get('content-type'), sha256: entry.sha256, bytes: bytes.length };
  }));
  results.push(...group);
  if (results.length % 80 === 0) console.log(JSON.stringify({ audited: results.length }));
}
const report = { verified_at: new Date().toISOString(), verified: results.length,
  anonymous_rows_verified: manifest.products.length, public_http_mime_sha256_verified: results.length,
  prior_illustrations_preserved: Object.keys(selected.prior_illustrations ?? {}).length,
  selected_catalog_fields_preserved: true, total_bytes: results.reduce((sum, p) => sum + p.bytes, 0),
  products: results };
await writeFile(join(root, 'publication-audit.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, products: undefined }));
