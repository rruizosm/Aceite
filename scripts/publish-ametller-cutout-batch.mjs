#!/usr/bin/env node
// Publishes only products explicitly marked approved after contact-sheet review.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { PNG } from 'pngjs';

const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); if (index < 0 || !args[index + 1]) throw Error(`Falta ${name}`); return args[index + 1]; };
const root = resolve(option('--root'));
const batchNumber = option('--batch');
if (!/^\d{4}$/.test(batchNumber)) throw Error('Batch must be four digits');
const publish = args.includes('--publish') && process.env.DRY_RUN !== '1';
const batch = JSON.parse(await readFile(join(root, 'batches', `${batchNumber}.json`), 'utf8'));
const approved = new Set(batch.approved_ids ?? []);
if (!approved.size || batch.reviewed_by !== 'Codex') throw Error('Batch has not been visually reviewed');
const products = batch.products.filter(row => approved.has(row.id));
if (products.length !== approved.size || products.some(row => !/^\d+$/.test(row.id) || row.state !== 'processed')) throw Error('Invalid review scope');
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE;
if (!url || !key || !['auth.quefalta.es', 'gkffvigcnsesbaihycay.supabase.co'].includes(new URL(url).hostname)) throw Error('Unexpected project');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { data: rows, error } = await db.from('ametller_products').select('id,thumbnail,illustration_url').in('id', products.map(row => row.id));
if (error) throw error;
const bucket = db.storage.from('product-illustrations');
const jobs = [];
for (const product of products) {
  const row = rows.find(row => row.id === product.id);
  if (!row || row.thumbnail !== product.thumbnail) throw Error(`Source changed: ${product.id}`);
  if (!product.master_rgb_unchanged || product.model !== 'birefnet-general-lite') throw Error(`Unverified model/RGB: ${product.id}`);
  for (const field of ['source_file', 'mask_file', 'output_file']) {
    if (!resolve(root, product[field]).startsWith(`${root}/items/${product.id}/`)) throw Error('Unexpected asset path');
  }
  if (sha(await readFile(join(root, product.source_file))) !== product.source_sha256
    || sha(await readFile(join(root, product.mask_file))) !== product.mask_sha256) throw Error(`Source/mask changed: ${product.id}`);
  const bytes = await readFile(join(root, product.output_file));
  if (sha(bytes) !== product.output_sha256 || bytes.length > 3 * 1024 * 1024) throw Error(`Invalid derivative: ${product.id}`);
  const image = PNG.sync.read(bytes);
  let clear = false, visible = false;
  for (let i = 3; i < image.data.length; i += 4) { if (image.data[i] === 0) clear = true; if (image.data[i] === 255) visible = true; }
  if (!clear || !visible || image.width !== product.output_size[0] || image.height !== product.output_size[1]) throw Error(`Invalid alpha/size: ${product.id}`);
  const path = `ametller/cutouts-20261104-batch/${product.id}-${product.output_sha256.slice(0, 16)}.png`;
  const imageUrl = bucket.getPublicUrl(path).data.publicUrl;
  if (row.illustration_url && row.illustration_url !== imageUrl) throw Error(`Preserving previous illustration: ${product.id}`);
  jobs.push({ product, row, bytes, path, imageUrl });
}
console.log(JSON.stringify({ publish, batch: batchNumber, approved: jobs.length }));
if (!publish) process.exit(0);
await mkdir(join(root, 'publications'), { recursive: true });
for (let offset = 0; offset < jobs.length; offset += 4) {
  const writes = await Promise.allSettled(jobs.slice(offset, offset + 4).map(async job => {
    const { error } = await bucket.upload(job.path, job.bytes, { contentType: 'image/png', cacheControl: '31536000', upsert: false });
    if (error && String(error.statusCode) !== '409') throw error;
    const response = await fetch(job.imageUrl);
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')
      || sha(Buffer.from(await response.arrayBuffer())) !== job.product.output_sha256) throw Error(`Remote image mismatch: ${job.row.id}`);
    if (job.row.illustration_url !== job.imageUrl) {
      const { data, error } = await db.from('ametller_products').update({ illustration_url: job.imageUrl })
        .eq('id', job.row.id).eq('thumbnail', job.row.thumbnail).is('illustration_url', null).select('id');
      if (error || data?.length !== 1) throw error ?? Error(`Concurrent edit: ${job.row.id}`);
    }
    const receipt = { id: job.row.id, name: job.product.display_name, url: job.imageUrl,
      source_url: job.row.thumbnail, source_sha256: job.product.source_sha256, mask_sha256: job.product.mask_sha256,
      sha256: job.product.output_sha256, bytes: job.bytes.length, batch: batchNumber,
      published_at: new Date().toISOString(), visually_reviewed: true, resized: job.product.resized };
    await writeFile(join(root, 'publications', `${job.row.id}.json`), JSON.stringify(receipt, null, 2) + '\n');
  }));
  const failure = writes.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}
const { data: after, error: afterError } = await db.from('ametller_products').select('id,thumbnail,illustration_url').in('id', jobs.map(job => job.row.id));
if (afterError) throw afterError;
for (const job of jobs) {
  const row = after.find(row => row.id === job.row.id);
  if (row?.illustration_url !== job.imageUrl || row.thumbnail !== job.row.thumbnail) throw Error(`Final verification failed: ${job.row.id}`);
}
console.log(JSON.stringify({ verified: jobs.length, batch: batchNumber }));
