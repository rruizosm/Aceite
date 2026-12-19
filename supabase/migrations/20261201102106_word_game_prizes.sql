-- Palabra de hoy: adjudicación de periodos cerrados, en hora de Madrid.
-- El registro es privado y la concesión, bandeja y cierre son atómicos.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.word_prize_periods (
  period_type text not null check (period_type in ('monthly','yearly')),
  period_start date not null,
  processed_at timestamptz not null default now(),
  primary key (period_type, period_start)
);
alter table private.word_prize_periods enable row level security;
revoke all on private.word_prize_periods from public, anon, authenticated;

create table private.word_prizes (
  period_type text not null,
  period_start date not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  position integer not null check (position between 1 and 3),
  score integer not null,
  months integer not null check (months in (1,3,6,12)),
  premium_until timestamptz not null,
  notification_id uuid references public.notifications(id) on delete set null,
  push_request_id bigint,
  created_at timestamptz not null default now(),
  primary key (period_type, period_start, user_id),
  foreign key (period_type, period_start) references private.word_prize_periods(period_type, period_start)
);
alter table private.word_prizes enable row level security;
revoke all on private.word_prizes from public, anon, authenticated;
create index word_prizes_user_until_idx on private.word_prizes(user_id, premium_until desc);

-- RevenueCat actualiza premium_until: nunca debe recortar un premio vigente.
-- Se ejecuta después de profiles_protect_premium y antes de sync_plus_verified.
create function private.word_prize_premium_floor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prize_until timestamptz;
begin
  select max(wp.premium_until) into prize_until from private.word_prizes wp
    where wp.user_id = new.id and wp.premium_until > now();
  if prize_until is not null then
    new.premium_until := greatest(new.premium_until, prize_until);
  end if;
  return new;
end;
$$;
revoke all on function private.word_prize_premium_floor() from public, anon, authenticated;
create trigger profiles_r_word_prize_floor before update of premium_until on public.profiles
  for each row execute function private.word_prize_premium_floor();

create function private.award_word_game_period(p_type text, p_start date) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  period_end date; local_today date := (now() at time zone 'Europe/Madrid')::date;
  r record; prior_until timestamptz; awarded_until timestamptz; base_time timestamptz;
  title_text text; body_text text; notification uuid; messages jsonb; request_id bigint;
  awarded integer := 0; cutover date;
begin
  if p_type not in ('monthly','yearly') or p_start is null or
     (p_type = 'monthly' and p_start <> date_trunc('month', p_start::timestamp)::date) or
     (p_type = 'yearly' and p_start <> date_trunc('year', p_start::timestamp)::date) then
    raise exception 'invalid prize period';
  end if;
  period_end := (p_start + case when p_type = 'monthly' then interval '1 month' else interval '1 year' end)::date;
  if period_end > local_today then raise exception 'period is not closed'; end if;
  select start_day into cutover from private.word_scoring_cutover where id;
  if cutover is null then raise exception 'missing scoring cutover'; end if;
  if period_end <= cutover then raise exception 'period precedes scoring cutover'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('word_game_prizes', 0));
  insert into private.word_prize_periods(period_type,period_start) values (p_type,p_start)
    on conflict do nothing;
  if not found then return 0; end if;
  for r in
    with scores as (
      select wp.user_id, sum(wp.score)::integer as score
      from private.word_plays wp
      where wp.language = 'es' and wp.day >= greatest(p_start,cutover) and wp.day < period_end
        and wp.finished_at is not null and wp.scoring_version = 2
      group by wp.user_id
    ), ranked as (
      select user_id,score,rank() over (order by score desc)::integer as position from scores
    )
    select user_id,score,position,
      case when p_type = 'monthly' then 1 when position = 1 then 12 when position = 2 then 6 else 3 end as months
    from ranked where (p_type = 'monthly' and position = 1) or (p_type = 'yearly' and position <= 3)
    order by position,user_id
  loop
    select premium_until into strict prior_until from public.profiles where id = r.user_id for update;
    -- Un premio mensual recién cerrado cubre el siguiente mes natural. Si el
    -- usuario ya es Plus se añade a su vencimiento; tras una interrupción larga
    -- se empieza como mínimo al inicio del día de recuperación en Madrid.
    base_time := greatest(period_end::timestamp at time zone 'Europe/Madrid',
      local_today::timestamp at time zone 'Europe/Madrid', prior_until);
    if prior_until >= '9999-12-31 23:59:59+00'::timestamptz then
      awarded_until := prior_until;
    else
      awarded_until := ((base_time at time zone 'Europe/Madrid') + make_interval(months => r.months)) at time zone 'Europe/Madrid';
    end if;
    title_text := '¡Has ganado QuéFalta Plus!';
    body_text := case when p_type = 'monthly' then
      '¡Enhorabuena! Has terminado en primera posición en Palabra de hoy y has ganado 1 mes gratis de QuéFalta Plus.'
    else format('¡Enhorabuena! Has terminado el año en el puesto %s de Palabra de hoy y has ganado %s %s gratis de QuéFalta Plus.',
      r.position, r.months, case when r.months = 1 then 'mes' else 'meses' end) end;
    insert into public.notifications(user_id,type,title,body,data)
      values(r.user_id,'general',title_text,body_text,jsonb_build_object('source','word_game_prize','period',p_type,'periodStart',p_start,'position',r.position,'months',r.months))
      returning id into notification;
    insert into private.word_prizes(period_type,period_start,user_id,position,score,months,premium_until,notification_id)
      values(p_type,p_start,r.user_id,r.position,r.score,r.months,awarded_until,notification);
    update public.profiles set premium_until = awarded_until where id = r.user_id;
    -- Push best effort: la bandeja y el premio no dependen de Expo ni del token.
    select jsonb_agg(jsonb_build_object('to',t.token,'sound','default',
      'title',case when t.lang = 'ca' then 'Has guanyat QuéFalta Plus!' else title_text end,
      'body',case when t.lang = 'ca' then
        case when p_type = 'monthly' then 'Enhorabona! Has acabat en primera posició a Paraula d’avui i has guanyat 1 mes gratis de QuéFalta Plus.'
        else format('Enhorabona! Has acabat l’any en la posició %s de Paraula d’avui i has guanyat %s mesos gratis de QuéFalta Plus.',r.position,r.months) end
        else body_text end)) into messages from public.push_tokens t where t.user_id = r.user_id;
    if messages is not null then
      begin
        select net.http_post(url := 'https://exp.host/--/api/v2/push/send', body := messages,
          headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 10000) into request_id;
        update private.word_prizes set push_request_id = request_id
          where period_type = p_type and period_start = p_start and user_id = r.user_id;
      exception when others then
        raise warning 'Word prize push enqueue failed: %', sqlerrm;
      end;
    end if;
    awarded := awarded + 1;
  end loop;
  return awarded;
end;
$$;
revoke all on function private.award_word_game_period(text,date) from public, anon, authenticated;

-- Se comprueban todos los periodos cerrados desde el inicio del automatismo,
-- por lo que un fallo temporal no pierde meses ni adjudica dos veces.
create function private.process_word_game_prizes() returns void
language plpgsql security definer set search_path = '' as $$
declare m date := date '2026-11-01'; y date := date '2026-01-01';
  today date := (now() at time zone 'Europe/Madrid')::date;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('word_game_prizes', 0));
  while (m + interval '1 month')::date <= today loop
    perform private.award_word_game_period('monthly',m);
    -- Cerrar el año inmediatamente después de diciembre, antes del mes siguiente.
    if extract(month from m) = 12 and (y + interval '1 year')::date <= today then
      perform private.award_word_game_period('yearly',y);
      y := (y + interval '1 year')::date;
    end if;
    m := (m + interval '1 month')::date;
  end loop;
end;
$$;
revoke all on function private.process_word_game_prizes() from public, anon, authenticated;
select cron.schedule('award-word-game-prizes', '15 * * * *', 'select private.process_word_game_prizes()');
