-- Evaluate durable catalog events once, after an explicit publication marker.
-- HTTP dispatch is asynchronous; catalog publication never runs the matcher.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table price_alerts_internal.catalog_events
  add column alerts_evaluated_at timestamptz;
create index price_alert_events_unevaluated_idx
  on price_alerts_internal.catalog_events (store, detected_at, id)
  where alerts_evaluated_at is null;

create table price_alerts_internal.sync_evaluations (
  id bigint generated always as identity primary key,
  store text not null,
  published_through timestamptz not null,
  queued_at timestamptz not null default now(),
  completed_at timestamptz,
  evaluated_events integer,
  created_deliveries integer,
  elapsed_ms numeric,
  unique (store, published_through)
);
create index price_alert_sync_evaluations_pending_idx
  on price_alerts_internal.sync_evaluations (queued_at, id)
  where completed_at is null;

create table price_alerts_internal.worker_dispatch (
  singleton boolean primary key default true check (singleton),
  requested_at timestamptz not null default '-infinity'
);
insert into price_alerts_internal.worker_dispatch default values;

alter table price_alerts_internal.sync_evaluations enable row level security;
alter table price_alerts_internal.worker_dispatch enable row level security;
create policy service_worker_only on price_alerts_internal.sync_evaluations
  for all to service_role using (true) with check (true);
create policy service_worker_only on price_alerts_internal.worker_dispatch
  for all to service_role using (true) with check (true);
revoke all on price_alerts_internal.sync_evaluations,
  price_alerts_internal.worker_dispatch from public, anon, authenticated;
grant all on price_alerts_internal.sync_evaluations,
  price_alerts_internal.worker_dispatch to service_role;
grant usage, select on sequence price_alerts_internal.sync_evaluations_id_seq to service_role;

create function price_alerts_internal.evaluate_next_sync()
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  job price_alerts_internal.sync_evaluations%rowtype;
  started_at timestamptz := clock_timestamp();
  evaluated integer;
  inserted integer;
  finished boolean;
begin
  select q.* into job from price_alerts_internal.sync_evaluations q
  where q.completed_at is null order by q.queued_at, q.id
  for update skip locked limit 1;
  if not found then return jsonb_build_object('processed', false); end if;
  -- Serialize overlapping publications of a retailer, without blocking others.
  if not pg_try_advisory_xact_lock(hashtextextended('price-alert-sync:' || job.store, 0)) then
    return jsonb_build_object('processed', false);
  end if;

  with next_batch as materialized (
    select e.batch_key from price_alerts_internal.catalog_events e
    where e.store = job.store and e.alerts_evaluated_at is null
      and e.detected_at <= job.published_through
    order by e.detected_at, e.id limit 1
  ), ready_events as materialized (
    select e.* from price_alerts_internal.catalog_events e
    where e.store = job.store and e.alerts_evaluated_at is null
      and e.detected_at <= job.published_through
      and e.batch_key = (select b.batch_key from next_batch b)
  ), active_rules as materialized (
    select r.*, price_alerts_internal.region_name(p.region) as community,
      case when not public.paywall_enabled() or p.premium_until > now()
        or r.id = price_alerts_internal.free_rule_id(r.user_id)
        then 'pending' else 'paused' end as delivery_status
    from public.price_alert_rules r join public.profiles p on p.id = r.user_id
    where r.active and job.store = any(r.stores)
  ), suppressed as materialized (
    -- Count the complete batch, including events evaluated by an earlier publication.
    select e.batch_key from price_alerts_internal.catalog_events e
    where e.event_type = 'new_arrival'
      and e.batch_key in (select b.batch_key from ready_events b where b.event_type = 'new_arrival')
      and e.detected_at >= now() - interval '90 days'
    group by e.batch_key having count(*) > 400
  ), matches as materialized (
    select r.id as rule_id, r.user_id, r.delivery_status, e.*
    from ready_events e join active_rules r
      on e.detected_at >= greatest(r.created_at, r.active_since)
      and (
        (r.kind = 'exact' and r.exact_store = e.store and r.exact_product_id = e.product_id
          and ((e.event_type = 'price_drop' and r.notify_price_drop
            and abs(coalesce(e.price_delta_pct, 0)) >= r.min_drop_pct)
            or (e.event_type = 'new_offer' and r.notify_new_offer)))
        or (r.kind = 'keyword'
          and coalesce(e.display_name_norm, '') like all(string_to_array(
            '%' || replace(coalesce(r.query_norm, ''), ' ', '% %') || '%', ' '))
          and ((e.event_type = 'price_drop' and r.notify_price_drop
            and abs(coalesce(e.price_delta_pct, 0)) >= r.min_drop_pct)
            or (e.event_type = 'new_offer' and r.notify_new_offer)))
        or (r.kind = 'new_arrival' and e.event_type = 'new_arrival'
          and coalesce(e.display_name_norm, '') like all(string_to_array(
            '%' || replace(coalesce(r.query_norm, ''), ' ', '% %') || '%', ' ')))
      )
    where e.detected_at >= now() - interval '90 days'
      and (r.community is null or e.regions is null or cardinality(e.regions) = 0
        or r.community = any(e.regions))
      and not exists (select 1 from suppressed s
        where e.event_type = 'new_arrival' and s.batch_key = e.batch_key)
      and (
        (e.event_type = 'price_drop' and (
          (e.location_id is null and not (r.location_ids ? e.store))
          or e.location_id = r.location_ids ->> e.store))
        or (e.event_type in ('new_offer', 'new_arrival') and (
          e.locations is null or cardinality(e.locations) = 0
          or not (r.location_ids ? e.store)
          or (r.location_ids ->> e.store) = any(e.locations)))
      )
  ), new_deliveries as (
    insert into public.price_alert_deliveries (rule_id, user_id, event_id, status)
    select m.rule_id, m.user_id, m.id, m.delivery_status from matches m
    where not exists (select 1 from public.price_alert_deliveries d
      where d.rule_id = m.rule_id and d.event_id = m.id)
    on conflict on constraint price_alert_deliveries_rule_id_event_id_key do nothing
    returning 1
  ), evaluated_events as (
    update price_alerts_internal.catalog_events e set alerts_evaluated_at = now()
    from ready_events b where e.id = b.id returning 1
  )
  select (select count(*)::integer from evaluated_events),
    (select count(*)::integer from new_deliveries) into evaluated, inserted;

  finished := not exists (select 1 from price_alerts_internal.catalog_events e
    where e.store = job.store and e.alerts_evaluated_at is null
      and e.detected_at <= job.published_through);
  update price_alerts_internal.sync_evaluations q
  set completed_at = case when finished then now() else null end,
    evaluated_events = coalesce(q.evaluated_events, 0) + evaluated,
    created_deliveries = coalesce(q.created_deliveries, 0) + inserted,
    elapsed_ms = coalesce(q.elapsed_ms, 0) + extract(epoch from (clock_timestamp() - started_at)) * 1000
  where q.id = job.id;
  return jsonb_build_object('processed', true, 'job_id', job.id, 'store', job.store,
    'evaluated_events', evaluated, 'created_deliveries', inserted, 'completed', finished);
end
$function$;

-- Public RPC wrappers are invokers; only the existing service worker may call them.
create function public.evaluate_price_alert_sync()
returns jsonb language sql security invoker set search_path = '' as $function$
  select price_alerts_internal.evaluate_next_sync()
$function$;

create function price_alerts_internal.dispatch_worker(p_force boolean default false)
returns bigint language plpgsql security definer set search_path = '' as $function$
declare
  available_job bigint;
  project_url text;
  worker_token text;
  request_id bigint;
begin
  -- Skip jobs locked by another evaluator. No catalog/history scan on idle ticks.
  select q.id into available_job from price_alerts_internal.sync_evaluations q
    where q.completed_at is null order by q.queued_at, q.id
    for update skip locked limit 1;
  if available_job is null and not exists (
    select 1 from public.price_alert_deliveries d
    where d.attempt_count < 5 and (
      d.status = 'pending'
      or (d.status = 'failed' and coalesce(d.next_retry_at, now()) <= now())
      or (d.status = 'processing' and d.claimed_at < now() - interval '15 minutes')
    )
  ) then return null; end if;
  update price_alerts_internal.worker_dispatch set requested_at = clock_timestamp()
    where singleton and (p_force or requested_at < clock_timestamp() - interval '30 seconds');
  if not found then return null; end if;
  select decrypted_secret into project_url from vault.decrypted_secrets
    where name = 'catalog_embed_project_url';
  select decrypted_secret into worker_token from vault.decrypted_secrets
    where name = 'catalog_embed_worker_token';
  if coalesce(project_url, '') = '' or coalesce(worker_token, '') = '' then
    raise exception 'price_alert_worker_configuration_missing';
  end if;
  select net.http_post(url := project_url || '/functions/v1/process-price-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-alert-secret', worker_token),
    body := '{}'::jsonb, timeout_milliseconds := 120000) into request_id;
  return request_id;
end
$function$;

create function public.dispatch_price_alert_work(p_force boolean default false)
returns bigint language sql security invoker set search_path = '' as $function$
  select price_alerts_internal.dispatch_worker(p_force)
$function$;

create function price_alerts_internal.enqueue_published_sync()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  -- Repeated markers are harmless; also recover late events from a resumed publication.
  if exists (select 1 from price_alerts_internal.catalog_events e
    where e.store = new.store and e.alerts_evaluated_at is null
      and e.detected_at <= new.synced_at) then
    insert into price_alerts_internal.sync_evaluations (store, published_through)
    values (new.store, new.synced_at)
    on conflict (store, published_through) do update set completed_at = null,
      queued_at = now(), evaluated_events = null, created_deliveries = null, elapsed_ms = null;
    -- A failed HTTP enqueue must not roll back an otherwise valid catalog publication.
    begin
      perform price_alerts_internal.dispatch_worker();
    exception when others then
      raise warning 'price_alert_dispatch_failed: %', sqlstate;
    end;
  end if;
  return new;
end
$function$;

create trigger enqueue_price_alert_sync after insert or update on public.catalog_sync_status
  for each row execute function price_alerts_internal.enqueue_published_sync();

revoke all on function price_alerts_internal.evaluate_next_sync(),
  price_alerts_internal.dispatch_worker(boolean), price_alerts_internal.enqueue_published_sync(),
  public.evaluate_price_alert_sync(), public.dispatch_price_alert_work(boolean)
  from public, anon, authenticated;
grant execute on function price_alerts_internal.evaluate_next_sync(),
  price_alerts_internal.dispatch_worker(boolean), public.evaluate_price_alert_sync(),
  public.dispatch_price_alert_work(boolean) to service_role;

-- Recover pre-deployment events once, preserving the existing 90-day eligibility guard.
insert into price_alerts_internal.sync_evaluations (store, published_through)
  select s.store, s.synced_at from public.catalog_sync_status s
  where exists (select 1 from price_alerts_internal.catalog_events e
    where e.store = s.store and e.alerts_evaluated_at is null and e.detected_at <= s.synced_at)
  on conflict do nothing;

-- Claiming/retrying deliveries never evaluates catalog events.
CREATE OR REPLACE FUNCTION public.claim_price_alert_deliveries(p_limit integer DEFAULT 200)
 RETURNS TABLE(delivery_id uuid, user_id uuid, rule_id uuid, rule_label text, event_id uuid, batch_key text, event_type text, store text, product_id text, display_name text, thumbnail text, previous_price numeric, current_price numeric, price_delta_pct numeric, promo_name text, promo_price numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.price_alert_deliveries
    set status = 'pending', claimed_at = null
    where status = 'processing' and claimed_at < now() - interval '15 minutes';

  return query
  with picked_groups as (
    select d.rule_id, e.batch_key, min(d.created_at) as first_created
    from public.price_alert_deliveries d
    join price_alerts_internal.catalog_events e on e.id = d.event_id
    where (d.status = 'pending' or (d.status = 'failed' and coalesce(d.next_retry_at, now()) <= now()))
      and d.attempt_count < 5
    group by d.rule_id, e.batch_key
    order by min(d.created_at), d.rule_id, e.batch_key
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ), picked as (
    select d.id
    from public.price_alert_deliveries d
    join price_alerts_internal.catalog_events e on e.id = d.event_id
    join picked_groups g on g.rule_id = d.rule_id and g.batch_key = e.batch_key
    where (d.status = 'pending' or (d.status = 'failed' and coalesce(d.next_retry_at, now()) <= now()))
      and d.attempt_count < 5
    for update of d skip locked
  ), claimed as (
    update public.price_alert_deliveries d
      set status = 'processing', claimed_at = now(), attempt_count = attempt_count + 1
    from picked where d.id = picked.id
    returning d.*
  )
  select c.id, c.user_id, c.rule_id, r.label, e.id, e.batch_key, e.event_type,
         e.store, e.product_id, e.display_name, e.thumbnail, e.previous_price,
         e.current_price, e.price_delta_pct, e.promo_name, e.promo_price
  from claimed c
  join public.price_alert_rules r on r.id = c.rule_id
  join price_alerts_internal.catalog_events e on e.id = c.event_id
  order by c.created_at, c.id;
end
$function$
;

revoke all on function public.claim_price_alert_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_price_alert_deliveries(integer) to service_role;

-- Production activation: replace the unconditional history-scanning schedule.
do $activation$
begin
  if not exists (select 1 from vault.decrypted_secrets where name='catalog_embed_project_url' and decrypted_secret<>'')
    or not exists (select 1 from vault.decrypted_secrets where name='catalog_embed_worker_token' and decrypted_secret<>'') then
    raise exception 'price_alert_worker_configuration_missing';
  end if;
  perform cron.unschedule(jobid) from cron.job
    where jobname='process-price-alerts-every-15-minutes';
  perform cron.schedule('recover-price-alert-work', '* * * * *',
    'select price_alerts_internal.dispatch_worker();');
end
$activation$;
