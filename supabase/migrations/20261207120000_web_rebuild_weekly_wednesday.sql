-- La web se recompila una sola vez por semana: miércoles a las 09:00 (hora de
-- España). Sustituye la recompilación tras cada sync de catálogo
-- (20261104150000) y la del lunes por los folletos (20261130120000).
-- Usa el mismo secreto de Vault (`amplify_rebuild_webhook`); sin él no hace nada.

-- Fuera las dos programaciones anteriores (si existen).
select cron.unschedule(jobid) from cron.job
where jobname in ('web-rebuild-after-catalog-sync', 'web-rebuild-weekly-flyers');

-- pg_cron trabaja en UTC. Las 09:00 de España son las 08:00 UTC en invierno y las
-- 07:00 UTC en verano: el cron se lanza a ambas horas y la función solo actúa
-- cuando en Madrid son las 09.
create or replace function private.dispatch_web_rebuild_weekly()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  webhook text;
begin
  if extract(hour from (now() at time zone 'Europe/Madrid')) <> 9 then
    return 'not_9am_madrid';
  end if;

  select decrypted_secret into webhook
  from vault.decrypted_secrets where name = 'amplify_rebuild_webhook';
  if webhook is null then
    return 'no_webhook';
  end if;

  perform net.http_post(
    url := webhook,
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  -- Los cambios de catálogo anteriores quedan cubiertos por esta compilación.
  update private.web_rebuild_state
  set triggered_at = now(),
      handled_change_at = (select max(updated_at) from public.catalog_sync_status)
  where id and request_id is null;
  return 'triggered';
end;
$$;

revoke all on function private.dispatch_web_rebuild_weekly() from public, anon, authenticated;

select cron.schedule(
  'web-rebuild-weekly-wednesday',
  '0 7,8 * * 3',
  $$select private.dispatch_web_rebuild_weekly();$$
);
