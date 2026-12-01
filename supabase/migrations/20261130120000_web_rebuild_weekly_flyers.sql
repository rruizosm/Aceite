-- Los folletos de Aldi y Lidl cambian los lunes y quefalta.es lee sus fechas al
-- compilar. La recompilación tras cada sync (20261104150000) llega cuando
-- terminan los syncs del lunes; esta la adelanta a primera hora y no depende de
-- ellos. Usa el mismo secreto de Vault (`amplify_rebuild_webhook`); sin él no
-- hace nada.

create or replace function private.dispatch_web_rebuild_weekly()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  webhook text;
begin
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
  -- Cuenta para la separación mínima entre compilaciones, sin tocar los campos
  -- que siguen la petición pendiente del cron de catálogos.
  update private.web_rebuild_state set triggered_at = now() where id and request_id is null;
  return 'triggered';
end;
$$;

revoke all on function private.dispatch_web_rebuild_weekly() from public, anon, authenticated;

-- Lunes 05:15 UTC (06:15 en invierno y 07:15 en verano, hora de España).
select cron.schedule(
  'web-rebuild-weekly-flyers',
  '15 5 * * 1',
  $$select private.dispatch_web_rebuild_weekly();$$
);
