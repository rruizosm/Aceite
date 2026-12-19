-- Retira únicamente Lidl cuando al menos un miembro de la lista no tiene Plus
-- ni comparte ningún grupo con una cuenta que tenga Plus. Las listas personales
-- usan a su creador; las listas sin propietario o miembros quedan intactas.
create or replace function private.remove_lidl_without_plus()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.list_items li
  using public.shopping_lists sl
  where li.list_id = sl.id
    and li.store_key = 'lidl'
    and exists (
      select 1
      from public.profiles p
      where (p.premium_until is null or p.premium_until <= now())
        and (
          (sl.group_id is null and p.id = sl.created_by)
          or exists (
            select 1 from public.group_members member
            where member.group_id = sl.group_id and member.user_id = p.id
          )
        )
        and not exists (
          select 1
          from public.group_members mine
          join public.group_members peer on peer.group_id = mine.group_id
          left join public.profiles other on other.id = peer.user_id
          where mine.user_id = p.id
            and (other.id is null or other.premium_until > now())
        )
    );
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function private.remove_lidl_without_plus() from public, anon, authenticated;
