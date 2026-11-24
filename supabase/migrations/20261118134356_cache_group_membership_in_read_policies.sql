-- Avoid a SECURITY DEFINER membership lookup for every candidate row.
-- Resolve only the caller's memberships once per uncorrelated subquery.
-- Write policies and profile visibility deliberately retain their semantics.
set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if (select count(*) from pg_policies
      where schemaname = 'public' and cmd = 'SELECT'
        and (tablename, policyname) in (
          ('groups', 'groups: ver si eres miembro'),
          ('group_members', 'group_members: ver si eres miembro'),
          ('shopping_lists', 'shopping_lists: ver propias o del grupo'),
          ('list_items', 'list_items: ver si tienes acceso a la lista'),
          ('purchases', 'purchases select: group members')
        )) <> 5 then
    raise exception 'group_read_policies_preflight_failed';
  end if;
end
$preflight$;

-- private is not exposed by PostgREST. Definer is required to avoid recursing
-- through group_members RLS; the identity always comes from the caller's JWT.
create function private.current_user_group_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select gm.group_id
  from public.group_members gm
  where gm.user_id = (select auth.uid());
$$;

revoke all on function private.current_user_group_ids()
  from public, anon, authenticated, service_role;
grant execute on function private.current_user_group_ids()
  to authenticated, service_role;

alter policy "groups: ver si eres miembro" on public.groups
  using (id in (select private.current_user_group_ids()));

alter policy "group_members: ver si eres miembro" on public.group_members
  using (group_id in (select private.current_user_group_ids()));

alter policy "shopping_lists: ver propias o del grupo" on public.shopping_lists
  using (created_by = (select auth.uid())
    or group_id in (select private.current_user_group_ids()));

-- The SELECT policy on shopping_lists already enforces creator OR membership.
-- An uncorrelated IN builds the accessible list set once, rather than applying
-- nested membership policies again for each list item.
alter policy "list_items: ver si tienes acceso a la lista" on public.list_items
  using (list_id in (select sl.id from public.shopping_lists sl));

alter policy "purchases select: group members" on public.purchases
  using (group_id in (select private.current_user_group_ids()));

comment on function private.current_user_group_ids() is
  'Caller-only memberships for uncorrelated RLS subqueries; not a public RPC.';
