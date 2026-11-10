-- La web escribe los precios de /precios/ al compilar, así que debe recompilarse
-- cuando cambia un catálogo. Todos los syncs (GitHub Actions y locales) anotan su
-- final en catalog_sync_status: vigilar esa tabla evita tocar cada script.
--
-- Agrupa: los lunes terminan unos 20 syncs. Espera a que pasen QUIET sin syncs
-- nuevos y deja MIN_GAP entre compilaciones, pero el último cambio siempre acaba
-- publicándose. Sin el secreto `amplify_rebuild_webhook` en Vault no hace nada.

create table if not exists private.web_rebuild_state (
  id boolean primary key default true check (id),
  handled_change_at timestamptz,  -- último cambio de catálogo ya enviado
  sent_change_at timestamptz,     -- cambio que cubre la petición en curso
  triggered_at timestamptz,       -- última llamada al webhook
  request_id bigint,              -- petición pg_net pendiente de confirmar
  last_error text
);

alter table private.web_rebuild_state enable row level security;
revoke all on table private.web_rebuild_state from public, anon, authenticated;

-- Los catálogos actuales ya están publicados: solo cuentan los cambios desde hoy.
insert into private.web_rebuild_state (id, handled_change_at)
select true, max(updated_at) from public.catalog_sync_status
on conflict (id) do nothing;

create or replace function private.dispatch_web_rebuild()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  quiet constant interval := interval '30 minutes';
  min_gap constant interval := interval '2 hours';
  state private.web_rebuild_state;
  last_change timestamptz;
  webhook text;
  response record;
begin
  select * into state from private.web_rebuild_state where id for update;

  -- Si la última llamada falló, el cambio sigue pendiente y se reintenta.
  if state.request_id is not null then
    select status_code, timed_out, error_msg into response
    from net._http_response where id = state.request_id;
    if found then
      if response.status_code between 200 and 299 then
        update private.web_rebuild_state
        set handled_change_at = sent_change_at, request_id = null, last_error = null
        where id;
        state.handled_change_at := state.sent_change_at;
      else
        update private.web_rebuild_state
        set request_id = null,
            last_error = coalesce(response.error_msg, 'HTTP ' || response.status_code::text)
        where id;
      end if;
      state.request_id := null;
    elsif state.triggered_at > now() - interval '15 minutes' then
      return 'waiting_response';
    else
      -- pg_net purga sus respuestas: sin rastro, se da por perdida y se reintenta.
      update private.web_rebuild_state
      set request_id = null, last_error = 'Sin respuesta del webhook' where id;
      state.request_id := null;
    end if;
  end if;

  select max(updated_at) into last_change from public.catalog_sync_status;

  if last_change is null or last_change <= coalesce(state.handled_change_at, '-infinity') then
    return 'up_to_date';
  end if;
  if last_change > now() - quiet then
    return 'waiting_quiet';
  end if;
  if state.triggered_at > now() - min_gap then
    return 'waiting_gap';
  end if;

  select decrypted_secret into webhook
  from vault.decrypted_secrets where name = 'amplify_rebuild_webhook';
  if webhook is null then
    return 'no_webhook';
  end if;

  update private.web_rebuild_state
  set request_id = net.http_post(
        url := webhook,
        body := '{}'::jsonb,
        headers := '{"Content-Type": "application/json"}'::jsonb
      ),
      sent_change_at = last_change,
      triggered_at = now()
  where id;
  return 'triggered';
end;
$$;

revoke all on function private.dispatch_web_rebuild() from public, anon, authenticated;

select cron.schedule(
  'web-rebuild-after-catalog-sync',
  '*/15 * * * *',
  $$select private.dispatch_web_rebuild();$$
);
