// Prueba de integración aislada. Sin URL de conexión, acceso a red ni esquema persistente.
// npm install --prefix "$TMPDIR/quefalta-test" --ignore-scripts @electric-sql/pglite@0.3.14
// node scripts/verify-catalog-effective-pages.mjs "$TMPDIR/quefalta-test"
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadCatalogClient } from './tests/helpers/catalog-client.mjs';

const requireLocal = createRequire(resolve(process.argv[2] ?? '.', 'package.json'));
const { PGlite } = requireLocal('@electric-sql/pglite');
const { pg_trgm } = requireLocal('@electric-sql/pglite/contrib/pg_trgm');
const { unaccent } = requireLocal('@electric-sql/pglite/contrib/unaccent');
const db = new PGlite({ extensions: { pg_trgm, unaccent } });
const migration = (file) => readFileSync(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
const pageSql = migration('20261213205053_catalog_effective_price_pages.sql');
const stores = [
  'mercadona', 'esclat', 'carrefour', 'bonarea', 'consum', 'dia', 'sorli', 'eroski', 'caprabo',
  'condis', 'ametller', 'aldi', 'lidl', 'bm', 'hiperber', 'eljamon', 'hiperdino', 'alcampo',
  'plusfresc', 'gadis', 'froiz', 'ahorramas',
];
const offers = stores.filter(store => !['mercadona','froiz','carrefour'].includes(store));
const table = (store) => ({ esclat: 'bonpreu_products', bm: 'bm_product_locations', lidl: 'lidl_product_stores' }[store] ?? store + '_products');
const page = async (store, feed, options = {}) => {
  const params = { store, feed, ...options };
  const names = Object.keys(params).map((name, i) => 'p_' + name + ' => $' + (i + 1));
  const result = await db.query('select public.catalog_effective_page_v1(' + names.join(',') + ') as page', Object.values(params));
  return result.rows[0].page;
};

async function prepare() {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create extension pg_trgm;
    create extension unaccent;
    create function public.f_unaccent(text) returns text language sql immutable as $$select public.unaccent($1)$$;
    create table public.fixture (
      id text not null, published boolean default true, available boolean default true,
      display_name text default 'Pan de molde', display_name_norm text default 'pan de molde',
      display_name_ca text default 'Pa de motlle', display_name_ca_norm text default 'pa de motlle',
      unit_price numeric, price_per_unit numeric, price_per_unit_unit text default 'kg', price_format text,
      gluten_free_label boolean default false, category_name text default 'Pan', first_seen_at timestamptz default now(),
      thumbnail text, brand text, packaging text, slug text, category_id bigint, nutri_score text,
      promo_name text, promo_text text, promo_start date, promo_end date, promo_price numeric, promo_base_price numeric,
      promo_name_ca text, promo_text_ca text, promo_type text, promo_offer_price numeric, strikethrough_price numeric,
      raw jsonb, regions text[], centers text[], offer_regions text[], offer_centers text[], offer_zones text[],
      regional_prices jsonb, regional_offers jsonb, center_prices jsonb, store_id text, location_id text,
      is_new boolean default false, promo_is_coupon boolean default false, is_lidl_plus_offer boolean default false, cart_category_name text,
      price_changed_at timestamptz default now(), prev_unit_price numeric, price_delta_pct numeric
    );
  `);
  await db.exec(migration('20260823101900_catalog_search_engine_v1.sql').split('-- Los índices FTS')[0]);
  await db.exec(migration('catalog_location_price_history.sql').split('-- Los UPSERTs')[0]);
  await db.exec(`
    alter table catalog_location_price_changes drop constraint catalog_location_price_changes_store_check;
    ${stores.map((s) => 'create table ' + table(s) + ' (like fixture including defaults);').join('\n')}
  `);
  // Segunda aplicación para detectar migraciones que no se puedan reintentar.
  await db.exec(pageSql);
  await db.exec(pageSql);
  await db.exec('grant select on all tables in schema public to anon, authenticated; set role anon');
  for (const store of stores) {
    for (const feed of ['new', 'up', 'down', ...(offers.includes(store) ? ['offer'] : [])]) {
      const options = { location: '12', region: 'Catalunya', lang: 'ca', query: 'pan', gluten: true };
      const result = await page(store, feed, { ...options, order: 'pricePerUnitDesc' });
      assert.deepEqual(result.rows, [], store + ' ' + feed);
      assert.deepEqual((await page(store, feed, { ...options, facets: true })).categories, []);
    }
  }
  await db.exec('reset role');
  console.log('OK · migración, permisos y variantes de las 22 cadenas en PostgreSQL local');
}


const ids = result => result.rows.map(row => row.id);
async function verifyPrices() {
  await db.exec(`
    insert into consum_products(id, unit_price, price_per_unit, regional_prices, offer_zones, promo_base_price, gluten_free_label)
    values
      ('a',1,1,'{"147":{"p":3,"ppu":4,"ppuu":"kg"},"575":{"p":1}}','{147,575}',5,false),
      ('b',2,2,'{"147":{"p":1,"ppu":1.5,"ppuu":"kg"},"575":{"p":3}}','{147,575}',5,true),
      ('c',4,4,'{"147":{"p":1,"ppu":1.5,"ppuu":"kg"}}','{147}',3,true),
      ('d',null,null,null,null,null,true), ('e',null,null,null,null,null,false);
    insert into consum_products(id, unit_price, regions) values ('regional',0.10,'{Comunidad de Madrid}');
    insert into consum_products(id, unit_price, published) values ('hidden',0.20,false);
    insert into dia_products(id, unit_price, promo_name, regional_offers) values
      ('weekly',1,'Promo','{"Comunidad de Madrid":{"p":4}}'), ('local',5,'Promo','{"Comunidad de Madrid":{"p":2}}'),
      ('outside',1,'Promo','{"Catalunya":{"p":1}}');
    insert into plusfresc_products(id, unit_price, centers, center_prices, offer_centers, promo_offer_price) values
      ('plus',5,'{12,3}','{"3":{"p":2,"po":1.20,"pb":3}}','{3}',4),
      ('other',1,'{12}',null,'{12}',1);
    insert into carrefour_products(id, unit_price, regional_prices) values
      ('c1',1,'{"Comunidad de Madrid":{"p":4}}'),('c2',2,'{"Comunidad de Madrid":{"p":1}}');
    insert into lidl_product_stores(id, store_id, unit_price, price_per_unit, promo_name, promo_price, promo_end) values
      ('single','ES01',4,8,'Rebaja',1,current_date),('pack','ES01',3,6,'2x1',0.5,null),
      ('minimum','ES01',2,4,'Compra mín. 3 uds.',0.4,null),('expired','ES01',5,10,'Descuento',0.1,current_date-1),
      ('single','ES02',9,9,'Otra tienda',8,current_date);
    insert into bonpreu_products(id, unit_price, promo_name, promo_name_ca, promo_price, promo_base_price) values
      ('lot',2,'2x1','2x1',0.5,2),('direct',3,'Rebajado','Rebaixat',1,3);
    insert into bonarea_products(id, unit_price, raw) values
      ('reduced',1,'{"caracteristiques":[{"descripcio":"BAIXADA_PREU"}]}'),
      ('other',1,'{"caracteristiques":[{"descripcio":"OTHER"}]}');
    insert into gadis_products(id, unit_price, promo_name, promo_is_coupon) values
      ('coupon',1,'Cupón',true),('direct',2,'Oferta',false);
    insert into aldi_products(id,unit_price,promo_base_price,promo_end,first_seen_at)
      values ('discount',2,3,current_date,now()), ('expired',2,3,current_date-1,now()), ('raised',3,2,null,now());
    insert into eroski_products(id, unit_price, promo_name, promo_price) values
      ('lot',2,'2x1',null),('direct',4,'Rebaja',1.50);
  `);
  const scope = { location: '147', region: 'Comunitat Valenciana' };
  const walk = async (order) => {
    let cursor = null;
    const products = [];
    do {
      const { rows } = await page('consum', 'browse', { ...scope, order, cursor, limit: 1 });
      assert.ok(rows.length <= 2 && products.length < 6);
      if (rows[0]) products.push(rows[0].id);
      cursor = rows.length > 1 ? { name: rows[0].sort_value, id: rows[0].id } : null;
    } while (cursor);
    return products;
  };
  assert.deepEqual(await walk('priceAsc'), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(await walk('priceDesc'), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(await walk('pricePerUnitAsc'), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(await walk('pricePerUnitDesc'), ['a', 'b', 'c', 'd', 'e']);
  for (const feed of ['browse', 'offer', 'new']) {
    assert.deepEqual(ids(await page('consum', feed, { ...scope, query: 'PÁN', max: 2 })), ['b', 'c']);
    assert.deepEqual(ids(await page('consum', feed, { ...scope, location: '575', max: 2 })), ['a']);
    assert.deepEqual(ids(await page('consum', feed, { ...scope, min: 1, max: 3 })), ['a']);
    assert.deepEqual(ids(await page('consum', feed, { ...scope, gluten: true, categories: ['Pan'], max: 3 })), ['b','c']);
    assert.deepEqual(ids(await page('consum', feed, { ...scope, categories: ['Fruta'] })), []);
  }
  assert.equal((await page('consum', 'browse', scope)).rows[0].regional_prices, undefined);
  await db.exec(`
    begin;
    alter table consum_products enable row level security;
    create policy anon_subset on consum_products for select to anon using (id <> 'b');
    set local role anon;
  `);
  assert.deepEqual(ids(await page('consum', 'browse', { ...scope, max: 2 })), ['c']);
  await db.exec('rollback');
  const dia = (await page('dia', 'browse', { region: 'Comunidad de Madrid' })).rows;
  assert.ok(dia.every(row => row.regional_offers === undefined && row.has_regional_offers));
  assert.equal(dia.find(row => row.id === 'local').regional_price.p, 2);
  assert.equal(dia.find(row => row.id === 'outside').regional_price, null);
  assert.deepEqual(ids(await page('dia', 'offer', { region: 'Comunidad de Madrid', max: 2 })), ['local']);
  assert.deepEqual(ids(await page('plusfresc', 'offer', { location: '3', max: 1.50 })), ['plus']);
  assert.deepEqual(ids(await page('plusfresc', 'browse', { location: '3', lang: 'ca', query: 'motlle' })), ['plus']);
  assert.deepEqual(ids(await page('carrefour', 'browse', { region: 'Comunidad de Madrid', max: 2 })), ['c2']);
  assert.deepEqual(ids(await page('lidl', 'offer', { location: 'ES01' })), ['single', 'minimum', 'pack']);
  assert.deepEqual(ids(await page('lidl', 'browse', { location: 'ES01' })), ['single', 'minimum', 'pack', 'expired']);
  assert.deepEqual(ids(await page('lidl', 'offer', { location: 'ES01', max: 1 })), ['single']);
  assert.equal(Number((await page('lidl', 'offer', { location: 'ES01', order: 'pricePerUnitAsc' })).rows[0].sort_value), 2);
  assert.deepEqual(ids(await page('lidl', 'offer')), []);
  assert.deepEqual(ids(await page('esclat', 'offer', { lang: 'ca', max: 1 })), ['direct']);
  assert.deepEqual(ids(await page('bonarea', 'offer')), ['reduced']);
  assert.deepEqual(ids(await page('gadis', 'offer')), ['direct']);
  assert.deepEqual(ids(await page('aldi', 'offer')), ['discount']);
  assert.deepEqual(ids(await page('eroski', 'offer', { max: 1.5 })), ['direct']);
  console.log('OK · precio, unidad, cursores, empates, nulos, disponibilidad, descuentos y lotes');
}


async function verifyNewArrivals() {
  await db.exec(`
    begin;
    insert into aldi_products(id, unit_price, gluten_free_label, category_name, first_seen_at)
      select n::text, 402 - n, n = 401, case when n = 401 then 'Especial' else 'Otros' end,
             now() - n * interval '1 minute' from generate_series(1,401) n;
    insert into froiz_products(id, unit_price, is_new) values ('base', 1, false), ('new', 2, true);
  `);
  const narrow = { gluten: true, categories: ['Especial'], max: 1, limit: 1 };
  // El filtro no debe disfrazar la carga inicial como una única novedad.
  assert.deepEqual(ids(await page('aldi', 'new', narrow)), []);
  assert.deepEqual(ids(await page('froiz', 'new')), ['new']);
  await db.exec(`
    insert into aldi_products(id, unit_price, first_seen_at)
      select 'old'||n, 1, now() - interval '20 days' from generate_series(1,200) n;
  `);
  assert.deepEqual(ids(await page('aldi', 'new', narrow)), ['401']);
  assert.deepEqual(ids(await page('aldi', 'new', { limit: 1 })), ['401','400']);
  assert.deepEqual(ids(await page('aldi', 'new', { limit: 1, order: 'recent' })), ['1','2']);
  assert.deepEqual((await page('aldi', 'new', {facets: true})).categories, ['Especial','Otros']);
  await db.exec('rollback');
  console.log('OK · Novedades separa altas masivas, etiquetas explícitas, orden y filtros antes del límite');
}

async function verifyChanges() {
  await db.exec(`
    insert into consum_products(id, unit_price, price_per_unit, category_name, display_name_norm, gluten_free_label, first_seen_at)
    select 'p'||n, 9.99, n, case when n=599 then 'Panes' else 'Otros' end,
      case when n=599 then 'pan sin gluten' else 'guisantes' end, n=599, now()-interval '10 days'
      from generate_series(1,602) n;
    insert into catalog_location_prices(id, store, product_id, location_id, unit_price, available, published)
      select 'l'||n,'consum','p'||n,'147',9.99,n<>601,n<>602 from generate_series(1,602) n;
    insert into catalog_location_price_changes(store, product_id, location_id, prev_unit_price, new_unit_price, price_delta_pct)
      select 'consum','p'||n,'147',10,9,-10 from generate_series(1,602) n;
    insert into catalog_location_price_changes(store, product_id, location_id, prev_unit_price, new_unit_price, price_delta_pct, changed_at)
    values ('consum','p1','147',20,10,-50,now()-interval '2 days'),
           ('consum','p1','147',10,5,-50,now()-interval '1 day'),
           ('consum','p1','147',8,4,-50,now()-interval '1 day'),
           ('consum','p1','147',4,9.99,149.8,now()),
           ('consum','p1','147',100,1,-99,now()-interval '9 days'),
           ('consum','p1','575',100,1,-99,now()),
           ('consum','missing','147',10,1,-90,now()),
           ('bm','bm1','shop',2,1,-50,now()), ('plusfresc','plus','3',3,2,-33.3,now());
    insert into bm_product_locations(id, location_id, unit_price, cart_category_name)
      values ('bm1','shop',1,'Despensa › Pan'),('bm1','elsewhere',2,'Pan');
    insert into catalog_location_prices(id, store, product_id, location_id, unit_price)
      values ('pf','plusfresc','plus','3',2);
  `);
  const scope = { location: '147', order: 'down' };
  const top = (await page('consum','down',scope)).rows[0];
  assert.deepEqual([top.id,top.prev_unit_price,top.new_unit_price,top.unit_price,top.price_delta_pct], ['p1',8,4,9.99,-50]);
  const up = await page('consum','up',{ location:'147', order:'up' });
  assert.deepEqual(ids(up), ['p1']);
  assert.equal(up.rows[0].new_unit_price,9.99);
  const filtered = { ...scope, limit: 1, gluten: true, query: 'gluten pÁn', categories: ['Panes'], min:5, max:10 };
  assert.deepEqual(ids(await page('consum','down',filtered)), ['p599']);
  assert.deepEqual(ids(await page('consum','down',{ ...filtered, min: 10 })), []);
  assert.deepEqual((await page('consum','down',{ ...scope, facets:true })).categories, ['Otros', 'Panes']);
  for (const order of ['down', 'pricePerUnitAsc', 'pricePerUnitDesc']) {
    const seen = new Set();
    for (let offset=0; offset<600; offset+=50) {
      const result = await page('consum','down',{ ...scope, order, offset, limit:50 });
      assert.equal(result.rows.length, offset===550 ? 50 : 51);
      for (const [i,row] of result.rows.slice(0,50).entries()) {
        if (order !== 'down') assert.equal(row.price_per_unit, order.endsWith('Asc') ? offset+i+1 : 600-offset-i);
        assert.ok(!seen.has(row.id), row.id);
        seen.add(row.id);
      }
    }
    assert.equal(seen.size,600);
  }
  assert.deepEqual(ids(await page('bm','down',{ location:'shop', categories:['Despensa › Pan'] })), ['bm1']);
  assert.deepEqual(ids(await page('plusfresc','down',{ location:'3' })), ['plus']);
  await db.exec(`
    insert into aldi_products(id,display_name_norm,unit_price,prev_unit_price,price_delta_pct,gluten_free_label)
      select 'sku'||n, case when n=599 then 'pan' else 'otro' end, n,n+1,-1,n=599 from generate_series(1,600) n;
    insert into froiz_products(id,unit_price,is_new) values ('new',2,true),('old',1,false);
  `);
  assert.deepEqual(ids(await page('aldi','down',{ query:'pan',gluten:true,limit:10 })), ['sku599']);
  assert.deepEqual(ids(await page('aldi','new',{ query:'pan',gluten:true,limit:10 })), []);
  assert.deepEqual(ids(await page('froiz','new')), ['new']);
  await db.exec("update aldi_products set first_seen_at = now() - interval '10 days' where id not in ('sku599','sku1')");
  assert.deepEqual(ids(await page('aldi','new',{ query:'pan',gluten:true,limit:1,order:'relevance' })), ['sku599']);
  await assert.rejects(page('unknown','new'), {code:'22023'});
  await assert.rejects(page('consum','browse',{ cursor:{ id:'x' } }), {code:'22023'});
  console.log('OK · histórico de 600 productos en 12 páginas, sin duplicados en los tres órdenes y con filtros previos');
}


async function verifyClient() {
  let count = 0;
  let received = 0;
  const supabase = { async rpc(rpc, params) {
    assert.equal(rpc,'catalog_effective_page_v1');
    count++;
    const dbParams = Object.fromEntries(Object.entries(params).map(([k,v])=>[k.slice(2),v]));
    const data = await page(params.p_store,params.p_feed,dbParams);
    received += data.rows?.length ?? 0;
    return { data, error:null };
  }};
  const { catalog, browse } = loadCatalogClient(supabase);
  await db.exec('set role authenticated');
  const bonarea = await catalog.fetchStoreOffers('bonarea',null,null,null,50,{sort:'asc'});
  assert.deepEqual(bonarea.items.map(o=>[o.product.id,o.promoName]),[['reduced','Bajada precio']]);
  const first = await browse.loadBrowsePage('consum', null, 'ES-VC','46001',null,undefined,'priceAsc',1);
  assert.deepEqual(first.items.map(item => [item.id,item.priceLabel]),[['b','1,00 €']]);
  const second = await browse.loadBrowsePage('consum', first.nextCursor, 'ES-VC','46001',null,undefined,'priceAsc',1);
  assert.deepEqual(second.items.map(item=>item.id),['c']);
  assert.deepEqual((await catalog.searchConsumProducts('pan','ES-CT','08001',1,undefined,0,'priceAsc')).map(p=>p.id),['a']);
  const regional = await catalog.fetchWeeklyNewProducts('consum','ES-VC','46001',50,0,{ sort:'asc',priceMax:2,search:'pan' });
  assert.deepEqual(regional.items.map(p=>[p.id,p.unitPrice,p.pricePerUnit]),[['b',1,1.5],['c',1,1.5]]);
  const offers = await catalog.fetchStoreOffers('consum',null,'ES-VC','46001',1,{ sort:'asc',priceMax:2 });
  assert.equal(offers.items[0].product.priceLabel,'1,00 €');
  assert.equal(offers.items[0].prevPrice,5);
  const next = await catalog.fetchStoreOffers('consum',offers.nextCursor,'ES-VC','46001',1,{ sort:'asc',priceMax:2 });
  assert.deepEqual(next.items.map(offer=>offer.product.id),['c']);
  assert.equal(next.nextCursor,null);
  const plus = await catalog.fetchStoreOffers('plusfresc',null,'ES-CT','08006',50,{ sort:'asc',priceMax:1.50 });
  assert.deepEqual(plus.items.map(offer=>[offer.product.priceLabel,offer.prevPrice]),[['1,20 €',3]]);
  const dia = await catalog.fetchStoreOffers('dia',null,'ES-MD','28008',50,{ sort:'asc',priceMax:2 });
  assert.deepEqual(dia.items.map(offer=>offer.product.unitPrice),[2]);
  const diaBrowse = await browse.loadBrowsePage('dia',null,'ES-MD','28008',null,undefined,'priceAsc');
  assert.deepEqual(diaBrowse.items.map(p=>[p.id,p.offerTag]),[['outside',null],['local','Promo'],['weekly','Promo']]);
  const lidl = await catalog.fetchStoreOffers('lidl',null,null,null,50,{ sort:'asc' },'ES01');
  assert.deepEqual(lidl.items.map(offer=>[offer.product.unitPrice,offer.product.pricePerUnit]),[[1,2],[2,4],[3,6]]);
  const carrefour = await browse.loadBrowsePage('carrefour',null,'ES-MD',null,null);
  assert.deepEqual(carrefour.items.map(p=>[p.id,p.unitPrice]),[['c2',1],['c1',4]]);
  const gluten = await catalog.fetchGlutenFreePage('consum', null,'ES-VC','46001',null,'pan','priceAsc',1);
  assert.deepEqual(gluten.items.map(p=>p.id),['b']);
  assert.equal(gluten.items[0].glutenFreeByTag,true);
  assert.deepEqual(await catalog.fetchFeedCategories('down','consum','ES-VC','46001',null),['Otros','Panes']);
  count = received = 0;
  const prices = [];
  let offset = 0;
  do {
    const changes = await catalog.fetchPriceChanges('consum','down','ES-VC','46001',50,offset,'asc');
    prices.push(...changes.items.map(item => item.product.pricePerUnit));
    offset = changes.nextOffset;
  } while (offset != null);
  assert.deepEqual(prices,Array.from({ length:600 },(_,i)=>i+1));
  assert.equal(count,12);
  assert.equal(received,611);
  await db.exec('reset role');
  console.log('OK · cliente TypeScript y SQL, 600 fichas en 12 peticiones y 11 filas de anticipación');
}

try {
  await prepare();
  await verifyNewArrivals();
  await verifyPrices();
  await verifyChanges();
  await verifyClient();
} catch (error) {
  console.error(error.stack, error.where ?? '', error.internalQuery ?? '', error.hint ?? '');
  process.exitCode = 1;
} finally {
  await db.close();
}
