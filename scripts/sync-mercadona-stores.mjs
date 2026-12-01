#!/usr/bin/env node
// Sincroniza el directorio de tiendas Mercadona de España y sus horarios por
// fecha en `stores` / `store_hours`. Debe ejecutarse a diario: el fichero
// oficial solo trae 7 días con horario y unas pocas fechas especiales.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE
//      DRY_RUN=1, MIN_STORES=1500, MAX_AGE_DAYS=2, KEEP_DAYS=60
import { assertDirectory, buildDirectory, addDays, CHAIN, SOURCE_URL } from './lib/mercadona-stores.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE;
const DRY_RUN = process.env.DRY_RUN === '1';
const MIN_STORES = Math.max(1, Number(process.env.MIN_STORES || 1500));
const MAX_AGE_DAYS = Math.max(0, Number(process.env.MAX_AGE_DAYS || 2));
const KEEP_DAYS = Math.max(7, Number(process.env.KEEP_DAYS || 60));
const RUN_START = new Date().toISOString();

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY)) {
  throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE (o usa DRY_RUN=1)');
}

async function request(label, url, init = {}, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (response.ok) return response;
      lastError = new Error(`${label}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
      if (response.status !== 429 && response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 750 * 2 ** attempt));
  }
  throw lastError;
}

const rest = (label, path, { headers, ...init } = {}) => request(label, `${SUPABASE_URL}/rest/v1/${path}`, {
  ...init,
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...headers },
});

async function upsert(table, rows) {
  for (let index = 0; index < rows.length; index += 500) {
    await rest(`upsert ${table}`, table, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(index, index + 500)),
    });
  }
}

async function previousState() {
  const response = await rest(
    'estado previo',
    `stores?chain=eq.${CHAIN}&published=is.true&select=source_date&order=source_date.desc&limit=1`,
    { headers: { Prefer: 'count=exact' } },
  );
  const rows = await response.json();
  const previousCount = Number(response.headers.get('content-range')?.split('/')[1]);
  if (!Number.isFinite(previousCount)) throw new Error('no se pudo contar las tiendas publicadas');
  return { previousCount, previousSourceDate: rows[0]?.source_date ?? null };
}

async function main() {
  console.log(`[mercadona-stores] inicio ${RUN_START}${DRY_RUN ? ' (DRY RUN)' : ''}`);
  const response = await request('data.js', `${SOURCE_URL}?timestamp=${Date.now()}`);
  const directory = buildDirectory(await response.text(), { syncedAt: RUN_START });
  const { sourceDate, stores, hours, issues, rejected } = directory;
  console.log(`[mercadona-stores] fichero ${sourceDate} · ${stores.length} tiendas · ${hours.length} fechas · ${rejected} rechazadas · ${issues.length} incidencias`);
  for (const issue of issues.slice(0, 10)) console.log(`[mercadona-stores] incidencia ${issue}`);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const previous = DRY_RUN && (!SUPABASE_URL || !SUPABASE_KEY) ? {} : await previousState();
  assertDirectory(directory, { today, minStores: MIN_STORES, maxAgeDays: MAX_AGE_DAYS, ...previous });
  if (DRY_RUN) return;

  await upsert('stores', stores);
  await upsert('store_hours', hours);
  const before = encodeURIComponent(RUN_START);
  // Fechas futuras que el fichero ya no anuncia (cambios de calendario).
  await rest('limpiar fechas retiradas', `store_hours?chain=eq.${CHAIN}&date=gte.${sourceDate}&synced_at=lt.${before}`, { method: 'DELETE' });
  await rest('purgar historico', `store_hours?chain=eq.${CHAIN}&date=lt.${addDays(sourceDate, -KEEP_DAYS)}`, { method: 'DELETE' });
  await rest('retirar tiendas', `stores?chain=eq.${CHAIN}&published=is.true&synced_at=lt.${before}`, {
    method: 'PATCH',
    body: JSON.stringify({ published: false, retired_at: RUN_START }),
  });
  console.log('[mercadona-stores] OK');
}

main().catch((error) => {
  console.error('[mercadona-stores] ERROR', error);
  process.exit(1);
});
