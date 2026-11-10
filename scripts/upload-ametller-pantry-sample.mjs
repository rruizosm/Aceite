#!/usr/bin/env node
// The five reviewed Ametller cutouts only. Dry run unless --publish is supplied.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { PNG } from 'pngjs';

const flags = process.argv.slice(2);
if (flags.some(flag => flag !== '--publish')) throw new Error('Solo se admite --publish.');
const publish = flags.includes('--publish');
const folder = resolve('assets/product-cutouts/ametller-20261104-birefnet-5');
const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
const verification = JSON.parse(await readFile(join(folder, 'verification-birefnet-lite.json'), 'utf8'));
const inputs = JSON.parse(await readFile(join(folder, 'publication-inputs.json'), 'utf8'));
const expectedIds = ['1', '10102', '10008', '42697', '12834'];
if (manifest.store !== 'ametller' || manifest.products.length !== 5 || inputs.length !== 5
  || new Set(manifest.products.map(p => p.id)).size !== 5
  || manifest.products.some(p => !expectedIds.includes(p.id))) throw new Error('Tanda inesperada.');
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE;
if (!url || !key || !['auth.quefalta.es', 'gkffvigcnsesbaihycay.supabase.co'].includes(new URL(url).hostname)) {
  throw new Error('Falta configuración del proyecto esperado.');
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { data, error } = await db.from('ametller_products')
  .select('id, display_name, thumbnail, illustration_url, published, available').in('id', expectedIds);
if (error) throw error;
if (data.length !== 5) throw new Error('Faltan productos.');
const bucket = db.storage.from('product-illustrations');
const jobs = [];
for (const product of manifest.products) {
  const row = data.find(row => row.id === product.id);
  const checked = verification.results.find(item => item.id === product.id);
  const input = inputs.find(item => item.id === product.id);
  if (!row.published || !row.available || row.thumbnail !== product.thumbnail) throw new Error(`Producto/fuente cambiada: ${product.id}`);
  if (!input || !checked?.rgb_unchanged || input.master_sha256 !== checked.output_sha256
    || sha(await readFile(join(folder, product.source_file))) !== checked.source_sha256
    || sha(await readFile(join(folder, checked.file))) !== checked.output_sha256) throw new Error(`Maestro sin verificar: ${product.id}`);
  const bytes = await readFile(join(folder, input.file));
  if (sha(bytes) !== input.sha256 || bytes.length > 3 * 1024 * 1024) throw new Error(`Derivado inválido: ${product.id}`);
  const image = PNG.sync.read(bytes);
  let transparent = false, opaque = false;
  for (let offset = 3; offset < image.data.length; offset += 4) {
    if (image.data[offset] === 0) transparent = true;
    if (image.data[offset] === 255) opaque = true;
  }
  if (!transparent || !opaque || image.width !== input.size[0] || image.height !== input.size[1]) throw new Error(`Alfa/tamaño inválido: ${product.id}`);
  const objectPath = `ametller/cutouts-20261104/${product.id}-${input.sha256.slice(0, 16)}.png`;
  const imageUrl = bucket.getPublicUrl(objectPath).data.publicUrl;
  if (row.illustration_url && row.illustration_url !== imageUrl) throw new Error(`Ilustración previa diferente: ${product.id}`);
  jobs.push({ row, input, bytes, objectPath, imageUrl });
}
console.log(JSON.stringify({ publish, products: jobs.map(job => ({ id: job.row.id, bytes: job.bytes.length })) }));
if (!publish) process.exit(0);
for (const job of jobs) {
  const { error } = await bucket.upload(job.objectPath, job.bytes, { contentType: 'image/png', cacheControl: '31536000', upsert: false });
  if (error && String(error.statusCode) !== '409') throw error;
  const response = await fetch(job.imageUrl);
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')
    || sha(Buffer.from(await response.arrayBuffer())) !== job.input.sha256) throw new Error(`Verificación remota fallida: ${job.row.id}`);
}
for (const job of jobs) {
  if (job.row.illustration_url === job.imageUrl) continue;
  const { data, error } = await db.from('ametller_products').update({ illustration_url: job.imageUrl })
    .eq('id', job.row.id).is('illustration_url', null).eq('published', true).eq('available', true)
    .eq('thumbnail', job.row.thumbnail).select('id');
  if (error || data?.length !== 1) throw error ?? new Error(`Cambios concurrentes: ${job.row.id}`);
}
const { data: after, error: afterError } = await db.from('ametller_products').select('id, illustration_url, thumbnail').in('id', expectedIds);
if (afterError) throw afterError;
for (const job of jobs) {
  const row = after.find(row => row.id === job.row.id);
  if (row?.illustration_url !== job.imageUrl || row.thumbnail !== job.row.thumbnail) throw new Error(`Enlace inesperado: ${job.row.id}`);
}
await writeFile('docs/ametller-cutouts-publicacion-20261104-5.json', JSON.stringify({
  date: '2026-11-04', table: 'ametller_products', column: 'illustration_url', verified: true,
  products: jobs.map(job => ({ id: job.row.id, name: job.row.display_name, url: job.imageUrl,
    sha256: job.input.sha256, bytes: job.bytes.length, resized: job.input.resized })),
}, null, 2) + '\n');
console.log('Cinco imágenes subidas, verificadas y vinculadas.');
