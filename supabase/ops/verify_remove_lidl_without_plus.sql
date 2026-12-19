-- Prueba transaccional: todas las cuentas, listas y cambios se revierten.
begin;
do $$
declare
  free_a uuid := gen_random_uuid();
  free_b uuid := gen_random_uuid();
  premium uuid := gen_random_uuid();
  cross_user uuid := gen_random_uuid();
  shared_user uuid := gen_random_uuid();
  free_group uuid := gen_random_uuid();
  premium_group uuid := gen_random_uuid();
  cross_group uuid := gen_random_uuid();
  connection_group uuid := gen_random_uuid();
  empty_group uuid := gen_random_uuid();
  free_list uuid := gen_random_uuid();
  premium_list uuid := gen_random_uuid();
  cross_list uuid := gen_random_uuid();
  empty_list uuid := gen_random_uuid();
  personal_free uuid := gen_random_uuid();
  personal_premium uuid := gen_random_uuid();
  personal_cross uuid := gen_random_uuid();
  lidl_free uuid := gen_random_uuid();
  lidl_picked uuid := gen_random_uuid();
  lidl_premium uuid := gen_random_uuid();
  lidl_cross uuid := gen_random_uuid();
  lidl_empty uuid := gen_random_uuid();
  lidl_personal_free uuid := gen_random_uuid();
  lidl_personal_premium uuid := gen_random_uuid();
  lidl_personal_cross uuid := gen_random_uuid();
  other_store uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data)
  select id, id::text || '@example.invalid', '{"name":"Prueba"}'::jsonb
  from unnest(array[free_a,free_b,premium,cross_user,shared_user]) as id;
  update public.profiles set premium_until = now() - interval '1 day' where id = free_b;
  update public.profiles set premium_until = now() + interval '1 day' where id = premium;

  insert into public.groups (id, name, created_by) values
    (free_group, 'Prueba libre', free_a),
    (premium_group, 'Prueba Plus', premium),
    (cross_group, 'Prueba otro grupo', cross_user),
    (connection_group, 'Prueba conexión Plus', premium),
    (empty_group, 'Prueba sin miembros', free_a);
  insert into public.group_members (group_id, user_id) values
    (free_group, free_a), (free_group, free_b),
    (premium_group, premium), (premium_group, shared_user),
    (cross_group, cross_user),
    (connection_group, cross_user), (connection_group, premium);
  insert into public.shopping_lists (id, name, group_id, created_by) values
    (free_list, 'Prueba', free_group, free_a),
    (premium_list, 'Prueba', premium_group, premium),
    (cross_list, 'Prueba', cross_group, cross_user),
    (empty_list, 'Prueba', empty_group, free_a),
    (personal_free, 'Prueba', null, free_a),
    (personal_premium, 'Prueba', null, premium),
    (personal_cross, 'Prueba', null, cross_user);
  insert into public.list_items (id, list_id, product_name, store_key, in_cart) values
    (lidl_free, free_list, 'Prueba', 'lidl', false),
    (lidl_picked, free_list, 'Prueba', 'lidl', true),
    (lidl_premium, premium_list, 'Prueba', 'lidl', false),
    (lidl_cross, cross_list, 'Prueba', 'lidl', false),
    (lidl_empty, empty_list, 'Prueba', 'lidl', false),
    (lidl_personal_free, personal_free, 'Prueba', 'lidl', false),
    (lidl_personal_premium, personal_premium, 'Prueba', 'lidl', false),
    (lidl_personal_cross, personal_cross, 'Prueba', 'lidl', false),
    (other_store, free_list, 'Prueba', 'carrefour', false);

  perform private.remove_lidl_without_plus();
  if exists (select 1 from public.list_items where id = any(array[lidl_free,lidl_picked,lidl_personal_free])) then
    raise exception 'No se retiraron todos los artículos Lidl de usuarios sin Plus';
  end if;
  if (select count(*) from public.list_items where id = any(array[lidl_premium,lidl_cross,lidl_empty,lidl_personal_premium,lidl_personal_cross,other_store])) <> 6 then
    raise exception 'Se retiró un artículo protegido o de otro supermercado';
  end if;

  update public.profiles set premium_until = now() - interval '1 second' where id = premium;
  perform private.remove_lidl_without_plus();
  if exists (select 1 from public.list_items where id = any(array[lidl_premium,lidl_cross,lidl_personal_premium,lidl_personal_cross])) then
    raise exception 'No se retiraron los artículos después del vencimiento';
  end if;
  perform private.remove_lidl_without_plus();
  if (select count(*) from public.list_items where id = any(array[lidl_empty,other_store])) <> 2 then
    raise exception 'La repetición alteró artículos protegidos';
  end if;
end;
$$;
rollback;
select 'all assertions passed; transaction rolled back' as result;
