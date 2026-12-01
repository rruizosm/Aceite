// Captura clics/impresiones diarios de Google Search Console y los guarda en
// un CSV histórico (upsert por fecha). Sin dependencias: JWT de cuenta de
// servicio firmado con crypto.
//
// Env:
//   GSC_KEY_FILE  ruta al JSON de la cuenta de servicio (obligatorio)
//   GSC_SITE      propiedad, p.ej. sc-domain:quefalta.es o https://quefalta.es/
//   GSC_OUT       CSV de salida (por defecto quefalta-web/seo/gsc-historico.csv)
//   GSC_DAYS      días hacia atrás a refrescar (por defecto 28)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createSign } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const keyFile = process.env.GSC_KEY_FILE;
const site = process.env.GSC_SITE || 'sc-domain:quefalta.es';
const out = process.env.GSC_OUT || resolve(here, '../../quefalta-web/seo/gsc-historico.csv');
const days = Number(process.env.GSC_DAYS || 28);
if (!keyFile) throw new Error('Falta GSC_KEY_FILE (JSON de la cuenta de servicio)');

const key = JSON.parse(readFileSync(keyFile, 'utf8'));
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

async function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const claim = b64({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(key.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${head}.${claim}.${sig}`,
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`OAuth ${r.status}: ${j.error_description || j.error}`);
  return j.access_token;
}

const iso = (d) => d.toISOString().slice(0, 10);
const end = new Date(Date.now() - 86400000); // ayer; GSC rellena con 1-3 días de retraso
const start = new Date(end.getTime() - (days - 1) * 86400000);

const tk = await token();
const r = await fetch(
  `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
  {
    method: 'POST',
    headers: { authorization: `Bearer ${tk}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: iso(start), endDate: iso(end), dimensions: ['date'], rowLimit: 1000 }),
  },
);
const body = await r.json();
if (!r.ok) throw new Error(`GSC ${r.status}: ${body.error?.message || JSON.stringify(body)}`);

const rows = new Map();
if (existsSync(out)) {
  for (const line of readFileSync(out, 'utf8').split(/\r?\n/).slice(1)) {
    if (line) rows.set(line.split(',')[0], line);
  }
}
for (const x of body.rows || []) {
  rows.set(x.keys[0], [x.keys[0], x.clicks, x.impressions, x.ctr.toFixed(4), x.position.toFixed(2)].join(','));
}
mkdirSync(dirname(out), { recursive: true });
const sorted = [...rows.keys()].sort().map((k) => rows.get(k));
writeFileSync(out, ['date,clicks,impressions,ctr,position', ...sorted].join('\n') + '\n');

// Resumen de la última semana completa vs la anterior
const sum = (a, b) =>
  [...rows.entries()].filter(([d]) => d >= a && d <= b).reduce(
    (s, [, l]) => { const c = l.split(','); s.c += +c[1]; s.i += +c[2]; return s; }, { c: 0, i: 0 });
const d = (n) => iso(new Date(end.getTime() - n * 86400000));
const w1 = sum(d(6), d(0)), w0 = sum(d(13), d(7));
console.log(`GSC ${site}: ${(body.rows || []).length} días actualizados -> ${out}`);
console.log(`Últimos 7 d (${d(6)}..${d(0)}): ${w1.c} clics, ${w1.i} impresiones`);
console.log(`7 d previos  (${d(13)}..${d(7)}): ${w0.c} clics, ${w0.i} impresiones`);
