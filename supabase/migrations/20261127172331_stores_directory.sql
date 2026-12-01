-- Public store directory shared by every chain, plus one row per store and date.
create table public.stores (
  chain text not null check (chain ~ '^[a-z0-9_]+$'),
  external_id text not null,
  country text not null default 'ES',
  address text not null,
  postal_code text not null,
  city text not null,
  province text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  phone text,
  has_parking boolean,
  has_ready_meals boolean,
  opened_on date,
  published boolean not null default true,
  retired_at timestamptz,
  source_url text not null,
  source_date date not null,
  first_seen_at timestamptz not null default now(),
  synced_at timestamptz not null,
  primary key (chain, external_id)
);
create index stores_chain_postal_idx on public.stores (chain, postal_code) where published;
create index stores_location_idx on public.stores (latitude, longitude) where published;

create table public.store_hours (
  chain text not null,
  external_id text not null,
  date date not null,
  status text not null check (status in ('open', 'closed', 'renovation')),
  opens time,
  closes time,
  -- Raw special-date code announced by the chain (C, FA, FM, CR).
  special_code text,
  source_date date not null,
  synced_at timestamptz not null,
  primary key (chain, external_id, date),
  foreign key (chain, external_id) references public.stores (chain, external_id) on delete cascade,
  check (status = 'open' or (opens is null and closes is null)),
  check ((opens is null) = (closes is null))
);
create index store_hours_date_idx on public.store_hours (chain, date);

alter table public.stores enable row level security;
alter table public.store_hours enable row level security;
revoke all on public.stores, public.store_hours from public, anon, authenticated;
grant select on public.stores, public.store_hours to anon, authenticated;
grant all on public.stores, public.store_hours to service_role;
create policy "Public read stores" on public.stores for select to anon, authenticated using (true);
create policy "Public read store hours" on public.store_hours for select to anon, authenticated using (true);

comment on table public.stores is 'Official store directory per chain. Written by scripts/sync-*-stores.mjs.';
comment on column public.store_hours.opens is 'Null on open days means the chain announced the date without hours.';
