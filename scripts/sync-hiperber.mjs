#!/usr/bin/env node
// All six (or newly discovered) centers are downloaded and validated before writing.
// DRY_RUN=1 writes only a local snapshot; IMPORT_FILE reuses that validated snapshot.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HIPERBER_API, hiperberLocations, hiperberHeaders, buildHiperberNavigation,
  hiperberProductRow, assertHiperberCoverage } from './lib/hiperber.mjs';
import { markStale } from './lib/stale.mjs';
import { recordCatalogSync } from './lib/sync-status.mjs';
import { createHiperberRequester } from './lib/hiperber-http.mjs';
import { collectHiperberNutrition, applyHiperberNutrition } from './lib/hiperber-nutrition.mjs';
import { validateHiperberSnapshot } from './lib/hiperber-snapshot.mjs';

export async function runHiperberSync(env = process.env) {
  const dryRun = env.DRY_RUN === '1';
  const maxPages = env.MAX_PAGES == null ? Infinity : Number(env.MAX_PAGES);
  if (env.MAX_PAGES != null && (!dryRun || !Number.isInteger(maxPages) || maxPages < 1))
    throw new Error('MAX_PAGES solo se admite como entero positivo con DRY_RUN=1');
  const output = resolve(env.OUTPUT_FILE ?? 'output/hiperber-catalog.json');
  const reportFile = resolve(env.REPORT_FILE ?? `${output}.report.json`);
  const importedFile = env.IMPORT_FILE;
  const dbUrl = env.SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL;
  const dbKey = env.SUPABASE_SERVICE_ROLE;
  if (!dryRun && (!dbUrl || !dbKey)) throw new Error('Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE');
  const delay = Math.max(150, Number(env.REQUEST_DELAY_MS ?? 180));
  if (!Number.isFinite(delay) || delay > 5000) throw new Error('REQUEST_DELAY_MS inválido');
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  const request = createHiperberRequester({ delay });
  const nutritionRequest = createHiperberRequester({ delay: 100 });
  async function json(url, headers = {}) {
    return (await request(url, headers)).payload;
  }
  async function download() {
    const syncedAt=new Date().toISOString();
    const locations=hiperberLocations(await json(`${HIPERBER_API}/shipping/area?shippingMethod=D,X,T,L&showDisableStore=false`));
    if (locations.length<6) throw new Error('El listado global no devuelve los seis centros mínimos');
    const result={version:1,syncedAt,complete:!Number.isFinite(maxPages),locations:[],categories:[],products:[],summaries:[]};
    for (const location of locations) {
      const locationId=location.shippingZoneId;
      const navigation=buildHiperberNavigation(await json(`${HIPERBER_API}/shopping/category/menu`,hiperberHeaders(location)),{syncedAt});
      if (navigation.categories.length<10) throw new Error(`Menú incompleto ${locationId}`);
      const products=new Map(); let total=null;
      for (let page=0;page<maxPages;page++) {
        const payload=await json(`${HIPERBER_API}/catalog/product?blockSize=20&offset=${page*20}&orderById=1`,hiperberHeaders(location));
        if (!Array.isArray(payload.products) || !Number.isInteger(payload.totalCount) || payload.totalCount<1) throw new Error(`Página inválida ${locationId}:${page}`);
        if (total!=null && payload.totalCount!==total) throw new Error(`Total cambiante ${locationId}; repetir descarga completa`);
        total=payload.totalCount;
        if (payload.products.length!==Math.min(20,total-page*20)) throw new Error(`Página truncada ${locationId}:${page}`);
        for (const raw of payload.products) {
          if (!raw.code || products.has(String(raw.code))) throw new Error(`Código ausente o duplicado ${locationId}:${raw.code}`);
          products.set(String(raw.code),raw);
        }
        if ((page+1)%50===0) console.log(`[hiperber] ${locationId}: ${products.size}/${total}`);
        if ((page+1)*20>=total) break;
      }
      const accepted=[]; const rejected=[];
      for (const raw of products.values()) {
        const row=hiperberProductRow(raw,location,navigation,syncedAt);
        if (row) accepted.push(row); else rejected.push(String(raw.code));
      }
      const summary={locationId,centerId:location.zoneId,name:location.storeName,total,downloaded:products.size,accepted:accepted.length,rejected:rejected.length,rejectedCodes:rejected};
      result.summaries.push(summary); console.log(`[hiperber] ${locationId}: ${JSON.stringify({...summary,rejectedCodes:undefined})}`);
      const counts=new Map();
      for (const p of accepted.filter(p=>p.available)) for (const id of [p.root_category_id,p.category_id]) counts.set(id,(counts.get(id)??0)+1);
      result.categories.push(...navigation.categories.map(c=>({...c,location_id:locationId,product_count:counts.get(c.id)??0})));
      result.products.push(...accepted);
      result.locations.push({id:locationId,zone_id:location.zoneId,store_code:location.storeCode,name:location.storeName,city:location.city,region:location.region,enabled:true,published:true,synced_at:syncedAt});
    }
    if (result.complete) assertHiperberCoverage(result.summaries,locations.length);
    return result;
  }
  async function post(table,rows,conflict) {
    for (let i=0;i<rows.length;i+=200) {
      for (let attempt=0;attempt<3;attempt++) {
        try {
          const response=await fetch(`${dbUrl}/rest/v1/${table}?on_conflict=${conflict}`,{
            method:'POST',headers:{apikey:dbKey,Authorization:`Bearer ${dbKey}`,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},
            body:JSON.stringify(rows.slice(i,i+200)),signal:AbortSignal.timeout(60000)});
          if (response.ok) break;
          const error=new Error(`${table}: HTTP ${response.status} ${(await response.text()).slice(0,500)}`);
          if (response.status<500) { error.definitive=true; throw error; }
          throw error;
        } catch (error) {
          if (error.definitive || attempt===2) throw error;
          await sleep(1000*2**attempt);
        }
      }
    }
    console.log(`[hiperber] ${table}: ${rows.length}`);
  }
  async function main() {
    const data=importedFile ? JSON.parse(await readFile(importedFile,'utf8')) : await download();
    if (data.complete || !dryRun) validateHiperberSnapshot(data);
    if (!data.nutritionDetails) data.nutritionDetails=await collectHiperberNutrition(data.products,{request:nutritionRequest});
    data.nutritionSummary=applyHiperberNutrition(data.products,data.nutritionDetails);
    data.version=2;
    console.log(`[hiperber] nutrición validada: ${JSON.stringify(data.nutritionSummary)}`);
    // Nutrition downloads can outlast the age limit of an imported catalog.
    if (data.complete || !dryRun) validateHiperberSnapshot(data);
    await mkdir(dirname(output),{recursive:true}); await writeFile(output,JSON.stringify(data));
    console.log(`[hiperber] snapshot ${output}`);
    if (dryRun) { await report(data); return data; }
    const headers={apikey:dbKey,Authorization:`Bearer ${dbKey}`};
    // Refuse to overwrite a newer completed run with an older exported snapshot.
    const status=await fetch(`${dbUrl}/rest/v1/catalog_sync_status?select=synced_at&store=eq.hiperber`,{headers});
    if (!status.ok) throw new Error(`Preflight estado: ${status.status}`);
    if ((await status.json()).some(r=>Date.parse(r.synced_at)>Date.parse(data.syncedAt))) throw new Error('Existe un catálogo más reciente');
    await post('hiperber_locations',data.locations,'id');
    for (const roots of [true,false]) await post('hiperber_categories',data.categories.filter(c=>(c.parent_id==null)===roots),'location_id,id');
    await post('hiperber_products',data.products,'location_id,id');
    for (const table of ['hiperber_products','hiperber_categories','hiperber_locations'])
      await markStale({url:dbUrl,key:dbKey,table,runStart:data.syncedAt});
    await recordCatalogSync({url:dbUrl,key:dbKey,store:'hiperber',syncedAt:data.syncedAt});
    console.log('[hiperber] OK');
    await report(data);
    return data;
  }
  async function report(data) {
    const receipt={version:1,startedAt:data.syncedAt,finishedAt:new Date().toISOString(),dryRun,complete:data.complete,databaseWritten:!dryRun,
      centers:data.summaries.map(({rejectedCodes:_codes,...summary})=>summary),categories:data.categories.length,products:data.products.length,nutrition:data.nutritionSummary};
    await mkdir(dirname(reportFile),{recursive:true}); await writeFile(reportFile,JSON.stringify(receipt,null,2)+'\n');
    if (env.GITHUB_STEP_SUMMARY) await writeFile(env.GITHUB_STEP_SUMMARY,
      `## Hiperber\n\n${dryRun?'Validación sin escritura':'Sincronización completada'}: ${receipt.centers.length} centros, ${receipt.products} variantes de producto, ${receipt.categories} categorías.\n\n`+
      `Nutrición: ${receipt.nutrition.accepted} EAN aceptados; ${receipt.nutrition.rejected} rechazados y ${receipt.nutrition.missing} sin ficha.\n\n`+
      `| Centro | Productos | Excluidos |\n| --- | ---: | ---: |\n${receipt.centers.map(center=>`| ${center.locationId} | ${center.accepted} | ${center.rejected} |`).join('\n')}\n`);
  }
  return main();
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  runHiperberSync().catch(error=>{console.error(`[hiperber] ${error.message}`);process.exitCode=1;});
