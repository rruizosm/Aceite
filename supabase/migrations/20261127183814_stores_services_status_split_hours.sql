-- Store directory: services and opening state per store, and a second daily
-- time range. All columns are optional; chains that lack them leave them null.
alter table public.stores
  add column services text[],
  add column status text check (status ~ '^[a-z_]+$'),
  add column status_from date,
  add column status_to date;

alter table public.store_hours
  add column opens_2 time,
  add column closes_2 time,
  add constraint store_hours_second_range_check check (
    (opens_2 is null) = (closes_2 is null)
    and (opens_2 is null or (status = 'open' and opens is not null))
  );

comment on column public.stores.services is 'Services and assortment tags published by the chain, in snake_case.';
comment on column public.stores.status is 'Opening state as published by the chain (e.g. open, temp_closed, new_opening).';
comment on column public.stores.status_from is 'Date the published state starts, when announced.';
comment on column public.stores.status_to is 'Date the published state ends, when announced.';
comment on column public.store_hours.opens_2 is 'Second range of a split day; null on continuous days.';
