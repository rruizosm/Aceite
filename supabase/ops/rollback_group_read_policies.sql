-- Revert only 20261118134356_cache_group_membership_in_read_policies.
-- Review against current policies before running if there have been later changes.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';
alter policy "groups: ver si eres miembro" on public.groups
  using (public.is_group_member(id));
alter policy "group_members: ver si eres miembro" on public.group_members
  using (public.is_group_member(group_id));
alter policy "shopping_lists: ver propias o del grupo" on public.shopping_lists
  using (created_by = (select auth.uid()) or public.is_group_member(group_id));
alter policy "list_items: ver si tienes acceso a la lista" on public.list_items
  using (exists (
    select 1 from public.shopping_lists sl
    where sl.id = list_items.list_id
      and (sl.created_by = (select auth.uid()) or exists (
        select 1 from public.group_members gm
        where gm.group_id = sl.group_id and gm.user_id = (select auth.uid())
      ))
  ));
alter policy "purchases select: group members" on public.purchases
  using (public.is_group_member(group_id));
drop function private.current_user_group_ids();
commit;
