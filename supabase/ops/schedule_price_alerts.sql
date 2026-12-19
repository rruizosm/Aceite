-- Ejecutar una vez después de aplicar la migración y desplegar la función.
-- Reutiliza el secreto interno ya compartido por Vault y Edge Secrets con el
-- worker de embeddings; ningún valor secreto queda en cron.job ni en el repo.
-- Legacy only: the event-driven migration owns scheduling after 2026-11-24.
do $event_driven_guard$
begin
  if to_regclass('price_alerts_internal.sync_evaluations') is not null then
    raise exception 'event_driven_price_alerts_active: keep recover-price-alert-work; do not restore the 15-minute history scan';
  end if;
end
$event_driven_guard$;

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

do $checks$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'catalog_embed_project_url' and decrypted_secret <> ''
  ) then
    raise exception 'missing_catalog_embed_project_url';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'catalog_embed_worker_token' and decrypted_secret <> ''
  ) then
    raise exception 'missing_catalog_embed_worker_token';
  end if;
end
$checks$;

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

-- Verificación:
-- select jobid, jobname, schedule, active from cron.job
-- where jobname = 'process-price-alerts-every-15-minutes';
