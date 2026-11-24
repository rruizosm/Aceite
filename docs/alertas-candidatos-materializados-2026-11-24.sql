-- Solo SELECT experimental para diagnóstico; NO despliega una corrección.
-- Generado a partir de la migración vigente 20261118135601.
-- Materializa coincidencias antes de consultar el índice único de entregas.
-- No ejecuta la RPC, INSERT, UPDATE, triggers ni envíos de notificaciones.
-- Medición del 24-11: 5.702,534 ms, cero candidatos nuevos.
  with suppressed_arrival_batches as materialized (
    select e.batch_key
    from price_alerts_internal.catalog_events e
    where e.event_type = 'new_arrival'
      and e.detected_at >= now() - interval '90 days'
    group by e.batch_key
    having count(*) > 400
  ), matched_candidates as materialized (
  select r.id as rule_id, r.user_id, e.id as event_id,
         case
           when not public.paywall_enabled()
             or p.premium_until > now()
             or r.id = price_alerts_internal.free_rule_id(r.user_id)
           then 'pending'
           else 'paused'
         end as status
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

)
 select c.rule_id,c.user_id,c.event_id,c.status from matched_candidates c where not exists (select 1 from public.price_alert_deliveries existing where existing.rule_id=c.rule_id and existing.event_id=c.event_id);
