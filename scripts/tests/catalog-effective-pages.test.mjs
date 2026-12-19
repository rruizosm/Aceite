import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadCatalogClient } from './helpers/catalog-client.mjs';

const row = (id, price, extra = {}) => ({
  id: String(id), display_name: 'Pan ' + id, category_name: 'Pan',
  unit_price: price, price_per_unit: price, price_per_unit_unit: 'kg',
  price_format: price + ' €', sort_value: String(price), ...extra,
});
const missing = { status: 404, data: { code:'PGRST202', message:'RPC not installed' } };
function setup(respond, mercadona) {
  const calls = [];
  const supabase = createClient('https://catalog.invalid', 'test-key', {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
    global: { fetch: async (url, init) => {
      const request = { url: new URL(url), body: init?.body && JSON.parse(init.body) };
      calls.push(request);
      const { status = 200, data } = await respond(request, calls.length);
      return new Response(JSON.stringify(data), { status, headers:{ 'Content-Type':'application/json' } });
    } },
  });
  return { ...loadCatalogClient(supabase, mercadona), calls };
}

test('la precarga de Ofertas, Novedades y Cambios comparte clave con la primera página', async () => {
  const { catalog, calls } = setup(() => ({ data:{ rows:[] } }));
  const common = { glutenOnly: undefined, search:'', categories:[], priceMin:null, priceMax:null, pricePerUnitSort:null };
  const ctx = [null, '46001'];
  const offers = catalog.fetchStoreOffers('consum', null, ...ctx, 50, { sort:'asc' });
  assert.equal(await offers,await catalog.fetchStoreOffers('consum', null, ...ctx, 50, { ...common, sort:'asc', offerTypes:[] }));
  const news = await catalog.fetchWeeklyNewProducts('consum', ...ctx, 50, 0, { sort:'asc' });
  assert.equal(news,catalog.peekWeeklyNewProducts('consum', ...ctx, 50, 0, { ...common, sort:'asc' }));
  const changes = await catalog.fetchPriceChanges('consum','down',...ctx);
  assert.equal(changes,catalog.peekPriceChanges('consum','down',...ctx,50,0,null,null,{categories:[]}));
  assert.equal(calls.length,3);
  assert.equal(catalog.peekStoreOffers('consum',null,...ctx,50,{ sort:'asc',glutenOnly:true }),undefined);
  await catalog.fetchStoreOffers('consum',null,...ctx,50,{ sort:'asc',glutenOnly:true });
  assert.equal(calls.length,4);
  assert.equal(calls[3].body.p_gluten,true);
});

test('el cliente pagina con el valor regional exacto, etiqueta vigente y marca de fin', async () => {
  const records = [
    row('a',7,{regional_price:{p:1.2,ppu:1.234567,ppuu:'kg',pb:4},sort_value:'1.234567'}),
    row('b',2,{regional_price:{p:2.5,ppu:3,ppuu:'kg',pb:4},sort_value:'3'}),
  ];
  const { catalog, browse, calls } = setup(({body}) => ({
    data:{ rows:body.p_cursor == null ? records : records.slice(1) },
  }));
  const args = ['ES-VC','46001',null,undefined,'pricePerUnitAsc',1];
  const first = await browse.loadBrowsePage('consum', null, ...args);
  assert.equal(first.items[0].priceLabel,'1,20 €');
  assert.equal(first.items[0].pricePerUnit,1.23);
  assert.equal(first.nextCursor.name,'1.234567');
  const second = await browse.loadBrowsePage('consum',first.nextCursor,...args);
  assert.equal(second.nextCursor,null);
  assert.deepEqual(calls[1].body.p_cursor,{name:'1.234567',id:'a'});
  assert.equal(calls[0].body.p_location,'147');
  const filters = { priceMin:1, priceMax:2, search:'pan', glutenOnly:true, categories:['Pan'], sort:'asc' };
  const page = await catalog.fetchStoreOffers('consum',null,'ES-CT','08001',1,filters);
  assert.equal(page.items[0].product.unitPrice,1.2);
  assert.equal(page.items[0].prevPrice,4);
  const params = calls.at(-1).body;
  assert.equal(params.p_location,'575');
  assert.deepEqual([params.p_feed,params.p_order,params.p_query,params.p_categories,params.p_gluten,params.p_min,params.p_max],
    ['offer','priceAsc','pan',['Pan'],true,1,2]);
});

test('una búsqueda filtrada en Cambios no descarga todas las páginas y separa el importe del evento', async () => {
  const { catalog, calls } = setup(() => ({ data:{ rows:[row(10,4,{
    prev_unit_price:2, new_unit_price:1.8, price_delta_pct:-10,
  })] } }));
  const filters = { search:'pan', glutenOnly:true, categories:['Pan'], range:{min:5,max:10} };
  const page = await catalog.fetchPriceChanges('consum','down',null,'46001',50,0,'asc',null,filters);
  assert.equal(calls.length,1);
  assert.equal(page.nextOffset,null);
  const { p_feed, p_query, p_gluten, p_min, p_max, p_order, p_limit } = calls[0].body;
  assert.deepEqual([p_feed,p_query,p_gluten,p_min,p_max,p_order,p_limit],['down','pan',true,5,10,'pricePerUnitAsc',50]);
  assert.equal(page.items[0].newPrice,1.8);
  assert.equal(page.items[0].product.unitPrice,4);
  assert.equal(catalog.peekPriceChanges('consum','down',null,'46001',50,0,'asc'),undefined);
});

test('el esquema anterior comparte eventos y fichas entre las doce páginas y ambos órdenes', async () => {
  const events = Array.from({length:600},(_,i) => ({
    product_id:String(i+1),prev_unit_price:5,new_unit_price:4,price_delta_pct:-20,
  }));
  events.push({product_id:'1',prev_unit_price:4,new_unit_price:3.9,price_delta_pct:-2.5});
  const {catalog,calls} = setup(({url}) => {
    if (url.pathname.endsWith('/catalog_effective_page_v1')) return missing;
    if (url.pathname.endsWith('/catalog_location_price_changes')) return { data:events };
    if (!url.pathname.endsWith('/consum_products')) throw new Error('Unexpected request');
    const ids = url.searchParams.get('id').slice(4,-1).split(',');
    return { data:ids.map(id => row(id,Number(id))) };
  });
  for (const order of ['asc', 'desc', null]) {
    const seen = new Set();
    for (let offset=0;offset<600;offset+=50) {
      const page = await catalog.fetchPriceChanges('consum','down',null,'46001',50,offset,order);
      assert.equal(page.items.length,50);
      assert.equal(page.nextOffset,offset===550 ? null : offset+50);
      for (const [i,item] of page.items.entries()) {
        assert.equal(item.deltaPct,-20);
        assert.equal(item.product.id,String(order === 'desc' ? 600-offset-i : offset+i+1));
        seen.add(item.product.id);
      }
    }
    assert.equal(seen.size,600);
  }
  assert.equal(calls.filter(r=>r.body).length,1,'la comprobación de compatibilidad no se repite');
  assert.equal(calls.filter(r=>r.url.pathname.endsWith('/catalog_location_price_changes')).length,1);
  assert.equal(calls.filter(r=>r.url.pathname.endsWith('/consum_products')).length,4);
  assert.match(calls[1].url.searchParams.get('order'),/price_delta_pct.asc,changed_at.desc,id.desc/);
});

test('un timeout no cambia al algoritmo antiguo y se puede reintentar', async () => {
  const {catalog,calls} = setup((_q,i)=>i===1
    ? { status:400, data:{ code:'57014',message:'statement timeout' } } : {data:{rows:[]}});
  const load = () => catalog.fetchPriceChanges('consum','down',null,'46001');
  await assert.rejects(load(),{code:'57014'});
  assert.equal(calls.length,1);
  assert.equal((await load()).nextOffset,null);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url.pathname,calls[1].url.pathname);
});

test('Mercadona reutiliza el escaparate, limita los lotes y filtra antes de paginar', async () => {
  let downloads=0;
  const { catalog, calls } = setup(({url})=>({
    data:url.searchParams.get('id').slice(4,-1).split(',').map(id=>({
      id,gluten_free_label:Number(id)%2===0,category_name:Number(id)>200?'Pan':'Otros',
    })),
  }),{
    resolveWarehouseForPostalCode: async () => 'warehouse',
    fetchNewArrivals: async () => {
      downloads++;
      return Array.from({ length:301 },(_,i)=>({
        id:String(i),display_name:'Pan '+i,price_instructions:{unit_price:String(301-i)},
      }));
    },
    formatPrice:()=>'',formatSize:()=>'',formatReferencePrice:()=>'',
  });
  const first=await catalog.fetchWeeklyNewProducts('mercadona',null,'46001',50,0,{ sort:'asc' });
  assert.equal(first.items[0].id,'300');
  const second=await catalog.fetchWeeklyNewProducts('mercadona',null,'46001',50,50,{ sort:'asc' });
  assert.equal(second.items[0].id,'250');
  const gluten=await catalog.fetchWeeklyNewProducts('mercadona',null,'46001',2,0,{
    sort:'asc',glutenOnly:true,search:'pan',categories:['Pan'],priceMax:3,
  });
  assert.deepEqual(gluten.items.map(p=>p.id),['300','298']);
  assert.equal(gluten.nextOffset,null);
  assert.deepEqual(await catalog.fetchFeedCategories('new','mercadona',null,'46001',null),['Otros','Pan']);
  assert.equal(calls.length,3);
  assert.equal(downloads,1);
});

test('un fallo del etiquetado permite ver el escaparate, pero nunca acredita «Sin gluten»', async () => {
  let downloads=0;
  const { catalog } = setup((_q,i)=>i<=2
    ? {status:400,data:{code:'57014',message:'timeout'}}
    : {data:[{id:'p',category_name:'Pan',gluten_free_label:true}]}, {
    resolveWarehouseForPostalCode:async()=> 'warehouse',
    fetchNewArrivals:async()=>{downloads++;return [{id:'p',display_name:'Pan',price_instructions:{unit_price:'1'}}];},
    formatPrice:()=>'',formatSize:()=>'',formatReferencePrice:()=>'',
  });
  const load = glutenOnly => catalog.fetchWeeklyNewProducts('mercadona',null,'46001',50,0,{glutenOnly});
  const base=await load(false);
  assert.equal(base.items.length,1);
  assert.equal(base.items[0].glutenFreeByTag,false);
  await assert.rejects(load(true),{code:'57014'});
  const retry=await load(true);
  assert.equal(retry.items[0].glutenFreeByTag,true);
  assert.equal(downloads,1);
});

test('«Sin gluten» pide una página por gesto y la búsqueda se aplica en el servidor',async()=>{
  const {catalog,calls}=setup(({body})=>({
    data:{rows:body.p_query
      ? [row('ultimo',9,{gluten_free_label:true})]
      : Array.from({length:51},(_,i)=>row(i,i,{gluten_free_label:true}))},
  }));
  const load=(text,order)=>catalog.fetchGlutenFreePage('dia',null,'ES-MD','28008',null,text,order);
  const page=await load('','priceAsc');
  assert.equal(page.items.length,50);
  assert.ok(page.nextCursor);
  assert.equal(calls.length,1);
  const found=await load('producto lejano','relevance');
  assert.deepEqual(found.items.map(p=>p.id),['ultimo']);
  assert.equal(calls.length,2);
  assert.equal(calls[1].body.p_query,'producto lejano');
  assert.ok(calls.every(({body})=>body.p_gluten && body.p_region==='Comunidad de Madrid'));
});

test('un fallo temporal de precio en la ficha no queda en la caché como ausencia de variación',async()=>{
  const {catalog,calls}=setup((_q,i)=>i===1
    ? {status:400,data:{code:'57014',message:'timeout'}}
    : {data:[{prev_unit_price:3,price_delta_pct:-25}]});
  const load=()=>catalog.fetchProductPriceChange('consum','p','46001');
  await assert.rejects(load(),{code:'57014'});
  assert.deepEqual(await load(),{previousPrice:3,direction:'down'});
  await load();
  assert.equal(calls.length,2);
});

test('la proyección de Condis reserva los datos extensos para la ficha',async()=>{
  const {catalog,calls}=setup(()=>({data:[row('p',3,{ingredients:'Harina'})]}));
  await catalog.browseCondisProducts(null,1);
  const detail=await catalog.fetchCondisProduct('p');
  assert.equal(detail.ingredients,'Harina');
  for(const field of ['ingredients','nutrition','conservation','manufacturer']){
    assert.ok(!calls[0].url.searchParams.get('select').includes(field));
    assert.ok(calls[1].url.searchParams.get('select').includes(field));
  }
});
