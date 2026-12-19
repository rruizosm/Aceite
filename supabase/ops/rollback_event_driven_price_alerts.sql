-- Stops new dispatch, restores the pre-change claim RPC and original timer.
-- Keep queue/event markers for diagnosis; no catalog or delivery data is deleted.
set local lock_timeout='3s';
drop trigger if exists enqueue_price_alert_sync on public.catalog_sync_status;
select cron.unschedule(jobid) from cron.job where jobname='recover-price-alert-work';
-- The v7 Edge worker remains compatible while the old timer/claim are restored.
create or replace function public.evaluate_price_alert_sync()
returns jsonb language sql security invoker set search_path='' as $$
  select '{"processed":false}'::jsonb
$$;
create or replace function public.dispatch_price_alert_work(p_force boolean default false)
returns bigint language sql security invoker set search_path='' as $$select null::bigint$$;
-- Separate disjoint rule/event branches so existing indexes can be used.
-- Native LIKE ALL preserves keyword semantics without per-row SQL function calls.
-- Skip delivered pairs before INSERT; retain ON CONFLICT for concurrent workers.
set local lock_timeout = '3s';
set local statement_timeout = '15s';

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

  with suppressed_arrival_batches as materialized (
    select e.batch_key
    from price_alerts_internal.catalog_events e
    where e.event_type = 'new_arrival'
      and e.detected_at >= now() - interval '90 days'
    group by e.batch_key
    having count(*) > 400
  )
  insert into public.price_alert_deliveries (rule_id, user_id, event_id, status)
  select r.id, r.user_id, e.id,
         case
           when not public.paywall_enabled()
             or p.premium_until > now()
             or r.id = price_alerts_internal.free_rule_id(r.user_id)
           then 'pending'
           else 'paused'
         end
  from public.price_alert_rules r
  join lateral (
    select e.* from price_alerts_internal.catalog_events e
    where r.kind = 'exact' and e.event_type = 'price_drop'
      and r.notify_price_drop
      and e.detected_at >= now() - interval '90 days'
      and e.detected_at >= greatest(r.created_at, r.active_since)
      and e.store = any(r.stores)
      and e.store = r.exact_store and e.product_id = r.exact_product_id
      and abs(coalesce(e.price_delta_pct, 0)) >= r.min_drop_pct
    union all
    select e.* from price_alerts_internal.catalog_events e
    where r.kind = 'exact' and e.event_type = 'new_offer'
      and r.notify_new_offer
      and e.detected_at >= now() - interval '90 days'
      and e.detected_at >= greatest(r.created_at, r.active_since)
      and e.store = any(r.stores)
      and e.store = r.exact_store and e.product_id = r.exact_product_id

    union all
    select e.* from price_alerts_internal.catalog_events e
    where r.kind = 'keyword' and e.event_type = 'price_drop'
      and r.notify_price_drop
      and e.detected_at >= now() - interval '90 days'
      and e.detected_at >= greatest(r.created_at, r.active_since)
      and e.store = any(r.stores)
      and (coalesce(e.display_name_norm, '') like all(string_to_array('%' || replace(coalesce(r.query_norm, ''), ' ', '% %') || '%', ' ')))
      and abs(coalesce(e.price_delta_pct, 0)) >= r.min_drop_pct
    union all
    select e.* from price_alerts_internal.catalog_events e
    where r.kind = 'keyword' and e.event_type = 'new_offer'
      and r.notify_new_offer
      and e.detected_at >= now() - interval '90 days'
      and e.detected_at >= greatest(r.created_at, r.active_since)
      and e.store = any(r.stores)
      and (coalesce(e.display_name_norm, '') like all(string_to_array('%' || replace(coalesce(r.query_norm, ''), ' ', '% %') || '%', ' ')))

    union all
    select e.* from price_alerts_internal.catalog_events e
    where r.kind = 'new_arrival' and e.event_type = 'new_arrival'
      and e.detected_at >= now() - interval '90 days'
      and e.detected_at >= greatest(r.created_at, r.active_since)
      and e.store = any(r.stores) and (coalesce(e.display_name_norm, '') like all(string_to_array('%' || replace(coalesce(r.query_norm, ''), ' ', '% %') || '%', ' ')))
  ) e on r.active
  join public.catalog_sync_status sync
    on sync.store = e.store and sync.synced_at >= e.detected_at
  join public.profiles p on p.id = r.user_id
    and (
      price_alerts_internal.region_name(p.region) is null
      or e.regions is null or cardinality(e.regions) = 0
      or price_alerts_internal.region_name(p.region) = any(e.regions)
    )
  left join suppressed_arrival_batches suppressed
    on suppressed.batch_key = e.batch_key and e.event_type = 'new_arrival'
  where e.detected_at >= now() - interval '90 days'
    and suppressed.batch_key is null
    and not exists (select 1 from public.price_alert_deliveries existing where existing.rule_id=r.id and existing.event_id=e.id)
    and (
      (e.event_type = 'price_drop' and (
        (e.location_id is null and not (r.location_ids ? e.store))
        or e.location_id = r.location_ids ->> e.store
      ))
      or
      (e.event_type in ('new_offer', 'new_arrival') and (
        e.locations is null or cardinality(e.locations) = 0
        or not (r.location_ids ? e.store)
        or (r.location_ids ->> e.store) = any(e.locations)
      ))
    )
  on conflict on constraint price_alert_deliveries_rule_id_event_id_key do nothing;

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

select cron.schedule(
  'process-price-alerts-every-15-minutes',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'catalog_embed_project_url') || '/functions/v1/process-price-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-alert-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'catalog_embed_worker_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

