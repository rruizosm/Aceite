-- Pendiente de aplicar: cada miembro puede borrar una compra compartida.
-- purchase_items.purchase_id tiene ON DELETE CASCADE.
grant delete on public.purchases to authenticated;
drop policy if exists "purchases delete: group members" on public.purchases;
create policy "purchases delete: group members"
on public.purchases for delete to authenticated
using (public.is_group_member(group_id));
