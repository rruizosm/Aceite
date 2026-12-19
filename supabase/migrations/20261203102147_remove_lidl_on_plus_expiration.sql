-- Una pérdida de Plus puede afectar al usuario y a quienes compartían grupo con
-- él. Solo se examinan las listas de esas personas, no se hace un barrido global.
create or replace function private.remove_lidl_after_plus_loss(lost_user uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare removed integer;
begin
  if exists (select 1 from public.profiles p where p.id = lost_user and p.premium_until > clock_timestamp()) then
    return 0;
  end if;

  with affected as (
    select lost_user as id
    union
    select peer.user_id
    from public.group_members mine
    join public.group_members peer on peer.group_id = mine.group_id
    where mine.user_id = lost_user
  ), eligible as (
    select p.id
    from affected a join public.profiles p on p.id = a.id
    where (p.premium_until is null or p.premium_until <= clock_timestamp())
      and not exists (
        select 1 from public.group_members mine
        join public.group_members peer on peer.group_id = mine.group_id
        left join public.profiles other on other.id = peer.user_id
        where mine.user_id = p.id
          and (other.id is null or other.premium_until > clock_timestamp())
      )
  )
  delete from public.list_items li using public.shopping_lists sl
  where li.list_id = sl.id and li.store_key = 'lidl'
    and exists (
      select 1 from eligible e
      where (sl.group_id is null and sl.created_by = e.id)
         or exists (select 1 from public.group_members member
                    where member.group_id = sl.group_id and member.user_id = e.id)
    );
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- El trabajo programado se protege frente a renovaciones o reemplazos. Si el
-- año aún no ha llegado, no hace cambios: cron no admite año en su expresión.
create or replace function private.run_lidl_plus_expiration(lost_user uuid, expected_until timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare current_until timestamptz; removed integer; job_name text := 'lidl-plus-' || lost_user::text;
begin
  select premium_until into current_until from public.profiles where id = lost_user for update;
  if not found or current_until is distinct from expected_until then
    return 0;
  end if;
  if current_until > clock_timestamp() then
    return 0;
  end if;
  removed := private.remove_lidl_after_plus_loss(lost_user);
  if exists (select 1 from cron.job where jobname = job_name and username = current_user) then
    perform cron.unschedule(job_name);
  end if;
  return removed;
end;
$$;

create or replace function private.schedule_lidl_plus_expiration(profile_id uuid, expires_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  job_name text := 'lidl-plus-' || profile_id::text;
  due_minute timestamptz;
  local_due timestamp;
  expression text;
begin
  if expires_at is null or not isfinite(expires_at) or expires_at <= clock_timestamp()
     or extract(year from expires_at) >= 9999 then
    if exists (select 1 from cron.job where jobname = job_name and username = current_user) then
      perform cron.unschedule(job_name);
    end if;
    return;
  end if;
  -- La expresión cron tiene precisión de minuto: redondear hacia arriba para
  -- que nunca se elimine un producto antes de que haya vencido Plus.
  due_minute := date_trunc('minute', expires_at + interval '59.999999 seconds');
  local_due := due_minute at time zone coalesce(nullif(current_setting('cron.timezone', true), ''), 'UTC');
  expression := format('%s %s %s %s *', extract(minute from local_due)::int,
    extract(hour from local_due)::int, extract(day from local_due)::int,
    extract(month from local_due)::int);
  perform cron.schedule(job_name, expression,
    format('select private.run_lidl_plus_expiration(%L::uuid, %L::timestamptz)', profile_id, expires_at));
end;
$$;

create or replace function private.on_lidl_plus_expiration_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.schedule_lidl_plus_expiration(old.id, null);
    return old;
  end if;
  if tg_op = 'UPDATE' and new.premium_until is not distinct from old.premium_until then
    -- Un webhook de vencimiento puede repetir la misma fecha, ya caducada.
    if new.premium_until is not null and new.premium_until <= clock_timestamp() then
      perform private.remove_lidl_after_plus_loss(new.id);
      perform private.schedule_lidl_plus_expiration(new.id, null);
    end if;
    return new;
  end if;
  if new.premium_until is not null and new.premium_until > clock_timestamp() then
    perform private.schedule_lidl_plus_expiration(new.id, new.premium_until);
  else
    perform private.schedule_lidl_plus_expiration(new.id, null);
    if tg_op = 'UPDATE' and old.premium_until is not null then
      perform private.remove_lidl_after_plus_loss(new.id);
    end if;
  end if;
  return new;
exception when others then
  -- Una incidencia del automatismo nunca debe impedir renovar o revocar Plus.
  raise warning 'Lidl Plus expiration automation failed for %: %', coalesce(new.id, old.id), sqlerrm;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function private.remove_lidl_after_plus_loss(uuid) from public, anon, authenticated;
revoke all on function private.run_lidl_plus_expiration(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.schedule_lidl_plus_expiration(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.on_lidl_plus_expiration_change() from public, anon, authenticated;

create trigger profiles_lidl_plus_expiration_insert
  after insert on public.profiles for each row execute function private.on_lidl_plus_expiration_change();
create trigger profiles_lidl_plus_expiration_update
  after update of premium_until on public.profiles for each row execute function private.on_lidl_plus_expiration_change();
create trigger profiles_lidl_plus_expiration_delete
  after delete on public.profiles for each row execute function private.on_lidl_plus_expiration_change();

-- Eliminar la revisión periódica anterior y programar los Plus ya activos.
do $$
declare r record;
begin
  if exists (select 1 from cron.job where jobname = 'remove-lidl-without-plus' and username = current_user) then
    perform cron.unschedule('remove-lidl-without-plus');
  end if;
  for r in select id, premium_until from public.profiles where premium_until > now() for update loop
    perform private.schedule_lidl_plus_expiration(r.id, r.premium_until);
  end loop;
end;
$$;
