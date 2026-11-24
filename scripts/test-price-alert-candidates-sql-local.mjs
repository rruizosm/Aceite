// Synthetic PostgreSQL regression for the real claim RPC; no remote connection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2] || !isAbsolute(process.argv[2])) throw Error('Absolute PGlite module path required');
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const migration = await readFile(new URL('../supabase/migrations/20261118135601_split_price_alert_candidate_queries.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../supabase/ops/rollback_price_alert_candidate_queries.sql', import.meta.url), 'utf8');
const rows = async sql => (await db.query(sql)).rows;
const snapshot = () => rows('select rule_id,user_id,event_id,status,attempt_count from public.price_alert_deliveries order by rule_id,event_id');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema price_alerts_internal;
    create table public.profiles(id uuid primary key, region text, premium_until timestamptz);
    create table public.catalog_sync_status(store text primary key, synced_at timestamptz);
    create table public.price_alert_rules(id uuid primary key, user_id uuid, active boolean,
      created_at timestamptz, active_since timestamptz, stores text[], kind text,
      query_norm text, exact_store text, exact_product_id text, notify_price_drop boolean,
      notify_new_offer boolean, min_drop_pct numeric, location_ids jsonb, label text);
    create table price_alerts_internal.catalog_events(id uuid primary key, batch_key text,
      event_type text, detected_at timestamptz, store text, product_id text,
      display_name text, display_name_norm text, thumbnail text, previous_price numeric,
      current_price numeric, price_delta_pct numeric, promo_name text, promo_price numeric,
      regions text[], locations text[], location_id text);
    create table public.price_alert_deliveries(id uuid primary key default gen_random_uuid(),
      rule_id uuid, user_id uuid, event_id uuid, status text,
      created_at timestamptz default now(), claimed_at timestamptz, attempt_count int default 0,
      next_retry_at timestamptz,
      constraint price_alert_deliveries_rule_id_event_id_key unique(rule_id,event_id));
    create table public.test_insert_attempts(n int); insert into public.test_insert_attempts values(0);
    create function public.test_count_insert() returns trigger language plpgsql as $$begin
      update public.test_insert_attempts set n=n+1; return new; end$$;
    create trigger test_count_insert before insert on public.price_alert_deliveries
      for each row execute function public.test_count_insert();
    create function public.paywall_enabled() returns boolean language sql stable as
      $$select coalesce(nullif(current_setting('test.paywall',true),''),'false')::boolean$$;
    create function price_alerts_internal.free_rule_id(uid uuid) returns uuid language sql stable as
      $$select id from public.price_alert_rules where user_id=uid order by id limit 1$$;
    create function public.is_premium(uid uuid) returns boolean language sql stable as
      $$select not public.paywall_enabled() or exists(select 1 from public.profiles
        where id=uid and premium_until>now())$$;
    create function price_alerts_internal.enforce_free_delivery_limit() returns trigger
      language plpgsql security definer set search_path='' as $$begin
      if new.status='pending' and not public.is_premium(new.user_id)
        and new.rule_id is distinct from price_alerts_internal.free_rule_id(new.user_id)
      then new.status:='paused'; end if; return new; end$$;
    create trigger enforce_free_price_alert_delivery before insert on public.price_alert_deliveries
      for each row execute function price_alerts_internal.enforce_free_delivery_limit();
    create function price_alerts_internal.region_name(v text) returns text language sql immutable as $$select v$$;
    create function price_alerts_internal.keyword_tokens_match(q text, name text)
      returns boolean language sql immutable set search_path='' as $$
      select q is null or not exists (select 1 from unnest(string_to_array(q,' ')) token
        where token<>'' and coalesce(name,'') not like '%'||token||'%')$$;
    insert into public.profiles values ('${id(1)}','A',null),('${id(2)}','B',now()+interval '1 day'),('${id(3)}',null,null);
    insert into public.catalog_sync_status values ('s1',now()),('s2',now()-interval '3 days');
  `);
  for (let n = 0; n < 30; n++) {
    const kind = ['exact', 'keyword', 'new_arrival'][n % 3];
    const query = [null, '', 'leche', 'leche entera', ' leche  entera ', '%', '_', 'a\\b', 'no coincide', 'leche %'][n % 10];
    await db.query(`insert into public.price_alert_rules values
      ($1,$2,$3,now()-interval '7 days',now()-interval '6 days',$4,$5,$6,'s1','p1',$7,$8,$9,$10,$11)`,
    [id(100+n),id(1+n%3),n!==29,n%4===0?['s1']:['s1','s2'],kind,query,n%5!==0,n%4!==0,n%2?5:15,
      n%4===0?{s1:'shopA'}:{},'Synthetic']);
  }
  await db.exec(`
    insert into price_alerts_internal.catalog_events
    select md5('event'||n)::uuid,
      case when n<=401 then 'bulk' else 'batch'||(n/10)::text end,
      case when n<=401 then 'new_arrival' else (array['price_drop','new_offer','new_arrival'])[1+n%3] end,
      now()-(case when n%19=0 then 100 when n%17=0 then 8 when n%13=0 then 2 else 4 end)*interval '1 day',
      case when n%4=0 then 's2' else 's1' end,
      case when n%2=0 then 'p1' else 'p2' end,
      'Synthetic', (array['leche entera','leche semi','entera leche','a\\b',null,''])[1+n%6],
      null,2,1,case when n%4=0 then null else -10 end,null,1,
      case n%4 when 0 then null when 1 then array[]::text[] when 2 then array['A'] else array['B'] end,
      case n%4 when 0 then null when 1 then array[]::text[] when 2 then array['shopA'] else array['shopB'] end,
      case n%3 when 0 then null when 1 then 'shopA' else 'shopB' end
    from generate_series(1,1500) n;
    -- A genuinely large arrival batch must be suppressed, including keyword rules.
    insert into price_alerts_internal.catalog_events
    select md5('bulk'||n)::uuid,'large','new_arrival',now()-interval '4 days',
      's1','p1','Synthetic','leche entera',null,null,null,null,null,null,null,null,null
    from generate_series(1,401) n;
  `);
  await db.exec(rollback);
  for (const paywall of ['false','true']) {
    // Keep the session setting outside the transaction being rolled back.
    await db.exec(`set test.paywall='${paywall}';`);
    await db.exec('begin;');
    await rows('select * from public.claim_price_alert_deliveries(100)');
    const before = await snapshot();
    assert.ok(before.length > 0, 'Fixtures must produce matches');
    await db.exec('rollback');
    await db.exec(`begin; ${migration} commit; begin;`);
    await rows('select * from public.claim_price_alert_deliveries(100)');
    assert.deepEqual(await snapshot(), before, `RPC output changed, paywall=${paywall}`);
    assert.equal((await rows(`select count(*)::int as n from public.price_alert_deliveries d
      join price_alerts_internal.catalog_events e on e.id=d.event_id where e.batch_key='large'`))[0].n,0);
    const attempts = await rows('select n from public.test_insert_attempts');
    let page;
    for (let i = 0; i < 20; i++) {
      page = await rows('select * from public.claim_price_alert_deliveries(100)');
      assert.deepEqual(await rows('select n from public.test_insert_attempts'),attempts,'No duplicate BEFORE INSERT work');
      if (!page.length) break;
    }
    assert.equal(page.length,0,'Bounded batches eventually exhaust pending deliveries');
    await db.exec(`update public.price_alert_deliveries set claimed_at=now()-interval '16 minutes'
      where status='processing';`);
    assert.ok((await rows('select * from public.claim_price_alert_deliveries(100)')).length>0,'Stale claims are retried');
    await db.exec('rollback');
    await db.exec(rollback);
  }
  // New migration keeps the function private to the existing service worker.
  await db.exec(`begin; ${migration} commit;`);
  assert.deepEqual(await rows(`select has_function_privilege('anon','public.claim_price_alert_deliveries(integer)','execute') as anon,
    has_function_privilege('authenticated','public.claim_price_alert_deliveries(integer)','execute') as authenticated,
    has_function_privilege('service_role','public.claim_price_alert_deliveries(integer)','execute') as service_role`),
  [{anon:false,authenticated:false,service_role:true}]);
  console.log('OK: 1,901 synthetic events, 30 rules, exact/keyword/arrival, token order/spacing/wildcards/nulls, regions, stores, locations, sync and activation dates, 90-day window, bulk suppression, free/Plus status, duplicate attempts, stale claims and RPC privileges.');
} finally { await db.close(); }
