#!/usr/bin/env node
// node --env-file=.env.local scripts/publish-froiz-cutouts.mjs [--allow-partial] [--publish]
// Default: validate assets and current rows without remote writes.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const root = resolve(process.env.FROIZ_BATCH_DIR ?? 'assets/product-cutouts/froiz-20261104-imagegen-500');
if (!root.startsWith(resolve('assets/product-cutouts') + '/')) throw Error('Unexpected batch directory');
const publish = process.argv.includes('--publish') && process.env.DRY_RUN !== '1';
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE;
if (!key || !url || !['auth.quefalta.es', 'gkffvigcnsesbaihycay.supabase.co'].includes(new URL(url).hostname)) throw Error('Missing credentials or unexpected project');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const bucket = db.storage.from('product-illustrations');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = async path => JSON.parse(await readFile(path, 'utf8'));
const save = async (file, data) => { await writeFile(file + '.tmp', JSON.stringify(data, null, 2) + '\n'); const { rename } = await import('node:fs/promises'); await rename(file + '.tmp', file); };
const manifest = await load(join(root, 'storage-manifest.json'));
const selected = await load(join(root, 'manifest.json'));
let cleaned = new Map();
try {
  await load(join(root, 'png-cleanup-report.json'));
  cleaned = new Map((await load(join(root, 'png-cleanup-plan.json'))).files.map(p => [p.id, p]));
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const entries = manifest.products;
const allowPartial = process.argv.includes('--allow-partial');
if (!Number.isInteger(selected.target) || selected.target < 1 || selected.target > 500
  || selected.products.length !== selected.target
  || (!allowPartial && entries.length !== selected.target) || entries.length < 1 || entries.length > selected.target
  || new Set(entries.map(p => p.id)).size !== entries.length
  || entries.some(p => !selected.products.some(s => s.id === p.id))) throw Error('Unexpected selection');

async function readRows() {
  const rows = [];
  for (let offset = 0; offset < entries.length; offset += 100) {
    const { data, error } = await db.from('froiz_products')
      .select('id,display_name,thumbnail,illustration_url,published,available,unit_price,synced_at')
      .in('id', entries.slice(offset, offset + 100).map(p => p.id));
    if (error) throw Error(error.message);
    rows.push(...data);
  }
  return rows;
}
async function verifyPriorIllustrations() {
  const prior = Object.entries(selected.prior_illustrations ?? {});
  for (let offset = 0; offset < prior.length; offset += 100) {
    const slice = prior.slice(offset, offset + 100);
    const { data, error } = await db.from('froiz_products').select('id,illustration_url')
      .in('id', slice.map(([id]) => id));
    if (error) throw Error(error.message);
    for (const [id, previousUrl] of slice) {
      if (data.find(row => row.id === id)?.illustration_url !== previousUrl) {
        throw Error(`Prior illustration changed: ${id}`);
      }
    }
  }
  return prior.length;
}
await verifyPriorIllustrations();
const rows = await readRows();
const jobs = [];
for (const entry of entries) {
  const row = rows.find(r => r.id === entry.id);
  if (!row) throw Error(`Missing product: ${entry.id}`);
  const review = await load(join(root, 'receipts', `${entry.id}.json`));
  if (!review.visual_review_accepted || !review.valid_alpha || review.output_sha256 !== entry.master_sha256) throw Error(`Review mismatch: ${entry.id}`);
  try {
    if (sha(await readFile(join(root, 'images', `${entry.id}.png`))) !== entry.master_sha256) throw Error(`Master changed: ${entry.id}`);
  } catch (error) {
    if (error.code !== 'ENOENT' || cleaned.get(entry.id)?.sha256 !== entry.master_sha256) throw error;
    const priorPublication = await load(join(root, 'publications', `${entry.id}.json`));
    if (!priorPublication.verified_sha256 || priorPublication.sha256 !== entry.sha256) throw Error(`Cleanup receipt mismatch: ${entry.id}`);
  }
  if (sha(await readFile(join(root, 'sources', `${entry.id}.webp`))) !== entry.source_sha256) throw Error(`Original changed: ${entry.id}`);
  const file = resolve(root, entry.file);
  if (!file.startsWith(join(root, 'storage') + '/') || !/^\d+$/.test(entry.id)) throw Error('Invalid path/ID');
  const bytes = await readFile(file);
  if (sha(bytes) !== entry.sha256 || bytes.length > 3145728
    || bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WEBP') throw Error(`Derivative changed: ${entry.id}`);
  const path = `froiz/${entry.id}/${entry.sha256.slice(0, 16)}.webp`;
  const imageUrl = bucket.getPublicUrl(path).data.publicUrl;
  if (row.illustration_url && row.illustration_url !== imageUrl) throw Error(`Previous illustration preserved: ${entry.id}`);
  const receiptPath = join(root, 'publications', `${entry.id}.json`);
  const receipt = await load(receiptPath).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const previouslyVerified = row.illustration_url === imageUrl && receipt?.url === imageUrl
    && receipt.sha256 === entry.sha256 && receipt.verified_sha256;
  if (!previouslyVerified && (!row.published || !row.available || row.thumbnail !== entry.thumbnail)) {
    throw Error(`Source/status changed: ${entry.id}`);
  }
  jobs.push({ entry, row, file, path, imageUrl, previouslyVerified });
}
console.log(JSON.stringify({ publish, validated: jobs.length, bytes: manifest.total_bytes }));
if (!publish) process.exit(0);
await mkdir(join(root, 'publications'), { recursive: true });
const snapshot = join(root, 'publication-before.json');
try { await readFile(snapshot); } catch (error) { if (error.code !== 'ENOENT') throw error; await save(snapshot, rows); }
let completed = 0;
for (let offset = 0; offset < jobs.length; offset += 8) {
  const results = await Promise.allSettled(jobs.slice(offset, offset + 8).map(async job => {
    const bytes = await readFile(job.file);
    if (job.row.illustration_url !== job.imageUrl) {
      const { error } = await bucket.upload(job.path, bytes, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
      if (error && String(error.statusCode) !== '409') throw Error(`Upload ${job.entry.id}: ${error.message}`);
    }
    const response = await fetch(job.imageUrl, { signal: AbortSignal.timeout(60000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')
      || sha(Buffer.from(await response.arrayBuffer())) !== job.entry.sha256) throw Error(`Remote verification failed: ${job.entry.id}`);
    if (job.row.illustration_url !== job.imageUrl) {
      const { data, error: updateError } = await db.from('froiz_products').update({ illustration_url: job.imageUrl })
        .eq('id', job.entry.id).eq('thumbnail', job.row.thumbnail).eq('published', true).eq('available', true)
        .is('illustration_url', null).select('id');
      if (updateError || data?.length !== 1) throw Error(`Concurrent change ${job.entry.id}: ${updateError?.message ?? 'zero rows'}`);
    }
    if (!job.previouslyVerified) await save(join(root, 'publications', `${job.entry.id}.json`), { id: job.entry.id, name: job.entry.name,
      bucket: manifest.bucket, object_path: job.path, url: job.imageUrl, sha256: job.entry.sha256,
      bytes: job.entry.bytes, master_sha256: job.entry.master_sha256, original_thumbnail: job.row.thumbnail,
      verified_http: true, verified_sha256: true, published_at: new Date().toISOString() });
    completed++;
  }));
  console.log(JSON.stringify({ completed, total: jobs.length }));
  const failed = results.find(r => r.status === 'rejected');
  if (failed) throw failed.reason;
}
const after = await readRows();
const priorPreserved = await verifyPriorIllustrations();
for (const job of jobs) {
  const row = after.find(r => r.id === job.entry.id);
  if (!row || row.illustration_url !== job.imageUrl) throw Error(`URL not saved: ${job.entry.id}`);
  for (const column of ['thumbnail', 'published', 'available', 'unit_price', 'synced_at']) {
    if (row[column] !== job.row[column]) throw Error(`Catalog changed during publication: ${job.entry.id}/${column}`);
  }
}
await save(join(root, 'publication-report.json'), { published: after.length, table: 'froiz_products', column: 'illustration_url',
  target: selected.target, pending: selected.target - after.length,
  bucket: manifest.bucket, bytes: manifest.total_bytes, verified_http_and_sha256: completed,
  prior_illustrations_preserved: priorPreserved,
  selected_catalog_fields_preserved: true, verified_at: new Date().toISOString() });
console.log(JSON.stringify({ verified: after.length }));
