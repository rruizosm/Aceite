#!/usr/bin/env node
// Live, read-only smoke check. Uses the public anon key, never the service key.
import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { hiperberShippingUrl, selectHiperberLocation } from '../src/lib/hiperberLocation.ts';
const base=process.env.EXPO_PUBLIC_SUPABASE_URL;
const key=process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if(!base||!key)throw Error('Missing public Supabase configuration');
async function read(path){const res=await fetch(`${base}/rest/v1/${path}`,{headers:{apikey:key,Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(30000)});if(!res.ok)throw Error(`Public read HTTP ${res.status}: ${path}`);return res.json();}
const source=await readFile(new URL('../src/api/catalog.ts',import.meta.url),'utf8');
const cols=source.match(/const HIPERBER_COLS = '([^']+)'/)[1];
const checks=[];
for(const [cp,expected] of [['03293','16D'],['03001','46D'],['03501','62D'],['03600','81-D'],['03801','95D'],['46001','102']]){
 const res=await fetch(hiperberShippingUrl(cp),{signal:AbortSignal.timeout(20000)});assert.equal(res.status,200);
 const id=selectHiperberLocation(await res.json());assert.equal(id,expected);
 const products=await read(`hiperber_products?select=${encodeURIComponent(cols)}&location_id=eq.${id}&published=eq.true&available=eq.true&order=unit_price.asc,id.asc&limit=50`);
 assert.equal(products.length,50);assert(products.every(p=>p.location_id===id&&p.display_name.trim()));
 const categories=await read(`hiperber_categories?select=id,parent_id,location_id&location_id=eq.${id}&published=eq.true`);
 assert(categories.length>10&&categories.every(c=>c.location_id===id));
 const search=await read(`rpc/search_hiperber_products?p_query=agua&p_location_id=${id}&p_order=relevance&p_limit=20&p_offset=0`);
 assert(search.length>0&&search.every(p=>p.location_id===id));
 const feed=await read(`rpc/search_hiperber_feed_products?p_query=leche&p_location_id=${id}&p_feed=offer&p_limit=10&p_offset=0`);
 assert(feed.every(p=>p.location_id===id));
 const check={postalCode:cp,locationId:id,page:products.length,categories:categories.length,search:search.length,offerSearch:feed.length};checks.push(check);console.log(JSON.stringify(check));
}
const unsupported=await fetch(hiperberShippingUrl('28001'),{signal:AbortSignal.timeout(20000)});assert.equal(unsupported.status,200);assert.equal(selectHiperberLocation(await unsupported.json()),null);
assert.equal((await read('rpc/search_hiperber_products?p_query=agua&p_location_id=missing&p_limit=20')).length,0);
const report={checkedAt:new Date().toISOString(),role:'anon',checks,unsupportedPostalCode:'28001',unsupportedHasNoFallback:true,unknownLocationSearchReturnsEmpty:true};
await writeFile(new URL('../docs/hiperber-client-verification-20261204.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log('HIPERBER_PUBLIC_READS_OK');
