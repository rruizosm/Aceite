#!/usr/bin/env node
// Public, read-only census of the source's JSON nutrition files, deduplicated by EAN.
// Does not load Supabase credentials and has no path for database writes.
import { readFile,mkdir,appendFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { auditHiperberNutrition } from './lib/hiperber-nutrition-audit.mjs';
const input = resolve(process.env.INPUT_FILE ?? 'output/hiperber-catalog.json');
const output = resolve(process.env.AUDIT_DIR ?? 'output/hiperber-nutrition-20261204');
const base='https://cdn-hiperber.aktiosdigitalservices.com/tol/hiperber/media/product/nutritional-info/';
const gap=80, concurrency=4;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const hash=value=>createHash('sha256').update(value).digest('hex');
let snapshot=JSON.parse(await readFile(input,'utf8'));
if(!snapshot.complete)throw Error('Only a complete catalog snapshot can be audited');
const inventory=new Map();
const rootNames=new Map(snapshot.categories.filter(c=>c.parent_id==null).map(c=>[c.id,c.name]));
for(const p of snapshot.products){
 if(!/^\d+$/.test(p.ean??''))throw Error(`Missing or invalid EAN ${p.id}`);
 const item=inventory.get(p.ean)??{ean:p.ean,code:p.id,name:p.display_name,brand:p.brand,centers:new Set(),roots:new Set()};
 item.centers.add(p.location_id);if(p.root_category_id)item.roots.add(p.root_category_id);
 inventory.set(p.ean,item);
}
const source={syncedAt:snapshot.syncedAt,variants:snapshot.products.length,uniqueEans:inventory.size,uniqueCodes:new Set(snapshot.products.map(p=>p.id)).size};
snapshot=null;
const entries=[...inventory.values()].sort((a,b)=>a.ean.localeCompare(b.ean));
const fingerprint=hash(JSON.stringify(entries.map(p=>[p.ean,p.code,[...p.centers].sort()])));
await mkdir(output,{recursive:true});
const logFile=resolve(output,'responses.jsonl');
const metaFile=resolve(output,'inventory.json');
let previous=[];
try {const meta=JSON.parse(await readFile(metaFile,'utf8'));if(meta.fingerprint!==fingerprint)throw Error('Different source inventory: select another AUDIT_DIR');previous=(await readFile(logFile,'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}
catch(error){if(error.code!=='ENOENT')throw error;await writeFile(metaFile,JSON.stringify({fingerprint,source,entries:entries.map(p=>({...p,centers:[...p.centers],roots:[...p.roots]}))}));}
const results=new Map(previous.map(row=>[row.ean,row]));
if(previous.some(row=>[401,403,429].includes(row.httpStatus)))throw Error('Previous access/rate block: do not automatically resume this directory');
const pending=entries.filter(item=>![200,404,410].includes(results.get(item.ean)?.httpStatus));
let sink=Promise.resolve(), gate=Promise.resolve(), nextAt=0, cursor=0, blocked=false, done=entries.length-pending.length;
async function slot(){const prior=gate;let release;gate=new Promise(r=>{release=r;});await prior;await sleep(Math.max(0,nextAt-Date.now()));nextAt=Date.now()+gap;release();}
async function save(row){results.set(row.ean,row);sink=sink.then(()=>appendFile(logFile,JSON.stringify(row)+'\n'));await sink;done++;if(done%200===0)console.log(JSON.stringify({done,total:entries.length,http200:[...results.values()].filter(r=>r.httpStatus===200).length,http404:[...results.values()].filter(r=>r.httpStatus===404).length}));}
console.log(JSON.stringify({source,pending:pending.length,concurrency,minimumRequestGapMs:gap,output}));
await Promise.all(Array.from({length:concurrency},async()=>{
 for(;;){if(blocked)break;const item=pending[cursor++];if(!item)break;
  let row;
  for(let attempt=0;attempt<2;attempt++){
   await slot();if(blocked)break;
   try{
    const response=await fetch(`${base}${item.ean}.json`,{headers:{Accept:'application/json','User-Agent':'QueFalta Hiperber nutrition audit/1.0 (+https://quefalta.es)'},signal:AbortSignal.timeout(20000)});
    const status=response.status;
    row={ean:item.ean,httpStatus:status,checkedAt:new Date().toISOString()};
    if([401,403,429].includes(status)){blocked=true;row.error='access_or_rate_block';break;}
    if(status===404||status===410)break;
    if(!response.ok){row.error=`http_${status}`;if(status>=500&&attempt===0){await sleep(1000);continue;}break;}
    const body=await response.text();
    try{row.payload=JSON.parse(body);row.sha256=hash(body);row.analysis=auditHiperberNutrition(row.payload);}
    catch(error){row.error=`invalid_json_or_schema: ${error.message}`;}
    break;
   }catch(error){row={ean:item.ean,httpStatus:null,error:`network: ${error.message}`,checkedAt:new Date().toISOString()};if(attempt===0)await sleep(1000);}
  }
  if(row)await save(row);
 }
}));
await sink;
for (const row of results.values()) if(row.payload&&!row.error) row.analysis=auditHiperberNutrition(row.payload);
const records=entries.map(item=>({item,result:results.get(item.ean)}));
const flags=['hasNutrition','completeCoreNutrition','unambiguousCoreNutrition','coherentCoreNutrition','hasIngredients','hasAllergens','hasConservation','hasAnyDetail','hasManufacturer','hasOrigin','hasLegalName','hasNetAmount','tableReferenceExplicit'];
function summarize(rows){
 const counts={eans:rows.length,checked:rows.filter(r=>r.result).length,http200:0,http404:0,http410:0,errors:0,nutriScore:0,flaggedNutrition:0};
 const nutrients={},units={},servingSizes={},qualityFlags={};for(const flag of flags)counts[flag]=0;
 for(const {result:r} of rows){
  if(!r)continue;if(r.error||![200,404,410].includes(r.httpStatus))counts.errors++;
  if(r.httpStatus===200)counts.http200++;if(r.httpStatus===404)counts.http404++;if(r.httpStatus===410)counts.http410++;
  const a=r.analysis;if(!a)continue;for(const flag of flags)if(a[flag])counts[flag]++;
  if(a.nutriScore)counts.nutriScore++;if(a.flags.length)counts.flaggedNutrition++;
  for(const type of new Set(a.flags.map(flag=>flag.split(':')[0])))qualityFlags[type]=(qualityFlags[type]??0)+1;
  for(const key of a.nutrients)nutrients[key]=(nutrients[key]??0)+1;
  for(const key of a.units)units[key]=(units[key]??0)+1;
  for(const key of a.servingSizes)servingSizes[key]=(servingSizes[key]??0)+1;
 }
 return {...counts,nutrients,units,servingSizes,qualityFlags};
}
const byDepartment=[...rootNames].map(([id,name])=>({id,name,...summarize(records.filter(r=>r.item.roots.has(id)))}));
const byCenter=[...new Set(entries.flatMap(item=>[...item.centers]))].sort().map(id=>({id,...summarize(records.filter(r=>r.item.centers.has(id)))}));
const foodIds=new Set(['1','2','3','4','5','6']);
const food=summarize(records.filter(r=>[...r.item.roots].some(id=>foodIds.has(id))));
const report={analysisVersion:2,checkedAt:new Date().toISOString(),source,fingerprint,baseUrl:base,complete:!blocked&&results.size===entries.length&&records.every(r=>r.result&&!r.result.error),blocked,all:summarize(records),food,byDepartment,byCenter,
 examples:records.filter(r=>r.result?.analysis?.hasNutrition).slice(0,8).map(({item,result})=>({ean:item.ean,code:item.code,name:item.name,...result.analysis})),
 flaggedExamples:records.filter(r=>r.result?.analysis?.flags.length).slice(0,12).map(({item,result})=>({ean:item.ean,code:item.code,name:item.name,flags:result.analysis.flags})),
 limitations:['404 indicates missing source data at audit time, not a permanent lack of nutrition.','Empty allergen lists do not establish absence of allergens.','A JSON 200 is counted separately from usable nutrient values.','Reference quantities are reported only where explicitly declared; a numeric servingSize may not specify g versus ml.','This audit does not write nutritional fields to Supabase.']};
await writeFile(resolve(output,'summary.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({complete:report.complete,all:report.all,food:report.food,report:resolve(output,'summary.json')}));
if(!report.complete)process.exitCode=2;
