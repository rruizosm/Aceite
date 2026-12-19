-- Pruebas sobre identidades ficticias: la transacción completa se revierte.
begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); other_plus uuid := gen_random_uuid();
  ab_group uuid := gen_random_uuid(); b_group uuid := gen_random_uuid(); bd_group uuid := gen_random_uuid();
  ab_list uuid := gen_random_uuid(); b_list uuid := gen_random_uuid();
  shared_lidl uuid := gen_random_uuid(); protected_lidl uuid := gen_random_uuid(); other_item uuid := gen_random_uuid();
  renewed_lidl uuid := gen_random_uuid(); expires timestamptz; renewed timestamptz;
  job_name text := 'lidl-plus-' || a::text;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  select id, id::text || '@example.invalid', '{"name":"Prueba"}'::jsonb from unnest(array[a,b,other_plus]) id;
  expires := clock_timestamp() + interval '4 seconds';
  update public.profiles set premium_until = expires where id = a;
  update public.profiles set premium_until = clock_timestamp() + interval '1 day' where id = other_plus;
  if not exists (select 1 from cron.job where jobname = job_name and active) then
    raise exception 'No se programó el vencimiento';
  end if;

  insert into public.groups (id, name, created_by) values
    (ab_group, 'Prueba', a), (b_group, 'Prueba', b), (bd_group, 'Prueba', b);
  insert into public.group_members (group_id, user_id) values
    (ab_group, a), (ab_group, b), (b_group, b), (bd_group, b), (bd_group, other_plus);
  insert into public.shopping_lists (id, name, group_id, created_by) values
    (ab_list, 'Prueba', ab_group, a), (b_list, 'Prueba', b_group, b);
  insert into public.list_items (id, list_id, product_name, store_key) values
    (shared_lidl, ab_list, 'Prueba', 'lidl'),
    (protected_lidl, b_list, 'Prueba', 'lidl'),
    (other_item, ab_list, 'Prueba', 'carrefour');

  perform private.run_lidl_plus_expiration(a, expires);
  if not exists (select 1 from public.list_items where id = shared_lidl) then
    raise exception 'Retirada antes de la expiración';
  end if;
  perform pg_sleep(greatest(0, extract(epoch from (expires - clock_timestamp())) + 0.1));
  perform private.run_lidl_plus_expiration(a, expires);
  if exists (select 1 from public.list_items where id = shared_lidl) then
    raise exception 'No se retiró Lidl al vencer Plus';
  end if;
  if (select count(*) from public.list_items where id = any(array[protected_lidl,other_item])) <> 2 then
    raise exception 'Se alteró una lista protegida u otro supermercado';
  end if;
  if exists (select 1 from cron.job where jobname = job_name) then
    raise exception 'El trabajo no se eliminó después de ejecutarse';
  end if;

  update public.profiles set premium_until = clock_timestamp() - interval '1 second' where id = other_plus;
  if exists (select 1 from public.list_items where id = protected_lidl) then
    raise exception 'No se procesó la pérdida anticipada de Plus';
  end if;
  renewed := clock_timestamp() + interval '10 minutes';
  update public.profiles set premium_until = renewed where id = a;
  insert into public.list_items (id, list_id, product_name, store_key) values (renewed_lidl, ab_list, 'Prueba', 'lidl');
  perform private.run_lidl_plus_expiration(a, expires);
  if not exists (select 1 from public.list_items where id = renewed_lidl)
     or not exists (select 1 from cron.job where jobname = job_name and active) then
    raise exception 'Un vencimiento antiguo afectó a una renovación';
  end if;
end;
$$;
rollback;
select 'all assertions passed; transaction rolled back' as result;
