#!/usr/bin/env node
// Audit by default. --publish links only official images with verified exterior alpha.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Falta valor para ${name}`);
  return args[index + 1];
};
const publish = args.includes('--publish') && process.env.DRY_RUN !== '1';
const input = option('--input');
if (input && publish) throw new Error('--input solo permite auditoría; publicar requiere una lectura actual de Supabase.');
const output = resolve(option('--report') ?? '/tmp/aldi-illustrations-report.json');
const base = (process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL)?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE;
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
async function request(path, options = {}) {
  const response = await fetch(`${base}/rest/v1/aldi_products${path}`, {
    ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${await response.text()}`);
  return response.json();
}
let rows;
if (input) rows = JSON.parse(await readFile(input, 'utf8'));
else {
  if (!base || !key) throw new Error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE.');
  rows = [];
  for (let offset = 0; ; offset += 500) {
    const page = await request(`?select=id,thumbnail,illustration_url&thumbnail=not.is.null&order=id&limit=500&offset=${offset}`);
    rows.push(...page);
    if (page.length < 500) break;
  }
}
const cached = args.includes('--resume') ? JSON.parse(await readFile(output, 'utf8')).results : [];
const reusable = new Map(cached.filter((row) => ['transparent', 'opaque'].includes(row.status))
  .map((row) => [row.id, row]));
const reused = [];
const pending = rows.filter((row) => {
  const previous = reusable.get(row.id);
  if (previous?.thumbnail === row.thumbnail
      && previous.previous_illustration_url === (row.illustration_url ?? null)) {
    reused.push(previous);
    return false;
  }
  return true;
});
const audited = await new Promise((resolveAudit, reject) => {
  const child = spawn(process.env.PYTHON ?? 'python3', [fileURLToPath(new URL('./audit-aldi-alpha.py', import.meta.url))], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const chunks = [];
  child.on('error', reject);
  child.stdin.on('error', reject);
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  child.on('close', (code) => {
    if (code !== 0) return reject(new Error(`Auditor alfa: exit ${code}`));
    try { resolveAudit(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch (error) { reject(error); }
  });
  child.stdin.end(JSON.stringify(pending));
});
const results = [...reused, ...audited].sort((a, b) => a.id.localeCompare(b.id));
const counts = {};
for (const row of results) counts[row.status] = (counts[row.status] ?? 0) + 1;
const report = { created_at: new Date().toISOString(), method: 'Official WebP-alpha, decoded alpha and exterior transparency verified; no pixel edits.',
  width: 1440, total: rows.length, reused: reused.length, counts, published: 0, cleared: 0, conflicts: 0, results };
await mkdir(dirname(output), { recursive: true });
// Save audit before writes so a failed publication remains reviewable/recoverable.
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
if (publish) {
  const eligible = results.filter((item) => item.status === 'transparent'
    || (item.status === 'opaque' && item.previous_illustration_url
      && item.previous_illustration_url !== item.candidate_url));
  for (let offset = 0; offset < eligible.length; offset += 8) {
    const writes = await Promise.allSettled(eligible.slice(offset, offset + 8).map(async (row) => {
      const query = new URLSearchParams({ id: `eq.${row.id}`, thumbnail: `eq.${row.thumbnail}`,
        illustration_url: row.previous_illustration_url == null ? 'is.null' : `eq.${row.previous_illustration_url}`, select: 'id' });
      const illustrationUrl = row.status === 'transparent' ? row.candidate_url : null;
      const updated = await request(`?${query}`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ illustration_url: illustrationUrl }) });
      row.publication = updated.length === 1 ? (illustrationUrl ? 'linked' : 'cleared_obsolete') : 'conflict';
      if (updated.length === 1 && illustrationUrl) report.published++;
      else if (updated.length === 1) report.cleared++;
      else report.conflicts++;
    }));
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    const failure = writes.find((write) => write.status === 'rejected');
    if (failure) throw failure.reason;
  }
}
console.log(JSON.stringify({ total: report.total, counts, published: report.published, cleared: report.cleared, conflicts: report.conflicts, report: output }));
if (counts.error || report.conflicts) process.exitCode = 1;
