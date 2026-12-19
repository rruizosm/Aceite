-- Hiperber: catálogo y categorías independientes por centro de reparto.
set lock_timeout = '5s';
set statement_timeout = '120s';
create table public.hiperber_locations (
 id text primary key, zone_id text not null unique, store_code text,
 name text not null, city text, region text,
 enabled boolean not null default true, published boolean not null default true,
 synced_at timestamptz not null default now()
);
create table public.hiperber_categories (
  location_id   text not null references public.hiperber_locations(id),
  id            text not null,
  name          text not null,
  parent_id     text,
  level         smallint generated always as (
                  case when parent_id is null then 1 else 2 end
                ) stored,
  product_count integer not null default 0 check (product_count >= 0),
  published     boolean not null default true,
  synced_at     timestamptz not null default now(),
  primary key (location_id,id),
  unique (location_id,id,parent_id),
  foreign key (location_id,parent_id) references public.hiperber_categories(location_id,id) deferrable initially deferred
);

create or replace function public.hiperber_validate_category_depth()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if new.parent_id is not null and not exists (
    select 1
    from public.hiperber_categories as parent
    where parent.location_id = new.location_id and parent.id = new.parent_id
      and parent.parent_id is null
  ) then
    raise exception using
      errcode = '23514',
      message = 'hiperber_categories only accepts Category -> Subcategory';
  end if;

  if new.parent_id is not null and exists (
    select 1
    from public.hiperber_categories as child
    where child.location_id = new.location_id and child.parent_id = new.id
  ) then
    raise exception using
      errcode = '23514',
      message = 'a Hiperber subcategory cannot have children';
  end if;

  return new;
end;
$function$;

create constraint trigger hiperber_categories_two_levels
after insert or update of id, parent_id on public.hiperber_categories
deferrable initially deferred
for each row execute function public.hiperber_validate_category_depth();

create table public.hiperber_products (
  location_id         text not null references public.hiperber_locations(id),
  id                  text not null, -- product.code
  retailer_product_id text,             -- product.id interno de Hiperber
  ean                 text,
  global_gtin         text,
  display_name        text not null,
  brand               text,
  packaging           text,
  thumbnail           text,
  product_url         text,
  root_category_id    text,
  category_id         text,
  category_name       text,
  category_ids        text[] generated always as (
                        case
                          when category_id is null then '{}'::text[]
                          else array[root_category_id, category_id]
                        end
                      ) stored,
  unit_price          numeric,
  base_unit_price     numeric,
  price_format        text,
  price_per_unit      numeric,
  price_per_unit_unit text,
  price_unit_type     text,
  minimum_unit        numeric,
  interval_unit       numeric,
  promo_type          text,
  promo_name          text,
  promo_text          text,
  promo_price         numeric,
  promo_base_price    numeric,
  promo_start         date,
  promo_end           date,
  offer_id            text,
  promotion_id        text,
  promo_discount      numeric,
  available           boolean not null default true,
  is_new              boolean not null default false,
  published           boolean not null default true,
  raw                 jsonb not null,
  synced_at           timestamptz not null default now(),
  first_seen_at       timestamptz not null default now(),
  display_name_norm   text generated always as (
                        lower(public.f_unaccent(display_name))
                      ) stored,
  primary key (location_id,id),
  cart_category_name text,
  gluten_free_label boolean not null default false,
  nutrition text, ingredients text, allergens text, conservation text,
  illustration_url text,
  constraint hiperber_products_name_check check (btrim(display_name) <> ''),
  constraint hiperber_products_category_pair_check check (
    (root_category_id is null and category_id is null)
    or (root_category_id is not null and category_id is not null)
  ),
  constraint hiperber_products_root_category_fk
    foreign key (location_id,root_category_id)
    references public.hiperber_categories(location_id,id)
    deferrable initially deferred,
  constraint hiperber_products_subcategory_fk
    foreign key (location_id,category_id, root_category_id)
    references public.hiperber_categories(location_id,id, parent_id)
    deferrable initially deferred
);


create index hiperber_categories_parent_idx on public.hiperber_categories(location_id,parent_id,name) where published;
create index hiperber_products_name_idx on public.hiperber_products(location_id,display_name_norm,id) where published;
create index hiperber_products_category_idx on public.hiperber_products(location_id,category_id) where published;
create index hiperber_products_categories_idx on public.hiperber_products using gin(category_ids);
create index hiperber_products_search_idx on public.hiperber_products using gin(to_tsvector('simple'::regconfig,display_name_norm)) where published;
create index hiperber_products_trgm_idx on public.hiperber_products using gin(display_name_norm gin_trgm_ops) where published;
create or replace function public.search_hiperber_products(
  p_query text,
  p_location_id text,
  p_order text default 'relevance',
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof public.hiperber_products
language sql
stable
parallel safe
security invoker
set search_path = ''
as $function$
  with search as (
    select
      query_norm,
      public.catalog_search_words(query_norm) as words,
      public.catalog_search_tsquery(query_norm) as parsed_query
    from (
      select public.catalog_search_normalize(p_query) as query_norm
    ) as normalized
  ), candidates as (
    select product.id, product.display_name_norm
    from public.hiperber_products as product
    cross join search
    where product.location_id = p_location_id
      and product.published
      and product.available
      and length(search.query_norm) >= 2
      and to_tsvector('simple'::regconfig, product.display_name_norm) @@ search.parsed_query

    union

    select product.id, product.display_name_norm
    from public.hiperber_products as product
    cross join search
    where product.location_id = p_location_id
      and product.published
      and product.available
      and length(search.query_norm) >= 3
      and search.query_norm operator(public.<%) product.display_name_norm
  )
  select product
  from candidates
  join public.hiperber_products as product
    on product.location_id = p_location_id
   and product.id = candidates.id
  cross join search
  order by
    case when lower(coalesce(p_order, 'relevance')) = 'priceasc'
      then product.unit_price end asc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'pricedesc'
      then product.unit_price end desc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'priceperunitasc'
      then product.price_per_unit end asc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'priceperunitdesc'
      then product.price_per_unit end desc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'relevance'
      then public.catalog_search_rank(
        candidates.display_name_norm,
        search.query_norm,
        search.words,
        search.parsed_query
      ) end desc nulls last,
    candidates.display_name_norm,
    product.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$function$;

create or replace function public.search_hiperber_feed_products(
  p_query text,
  p_location_id text,
  p_feed text default 'new',
  p_since timestamptz default (now() - interval '8 days'),
  p_today date default current_date,
  p_categories text[] default null,
  p_price_min numeric default null,
  p_price_max numeric default null,
  p_order text default 'relevance',
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof public.hiperber_products
language sql
stable
parallel safe
security invoker
set search_path = ''
as $function$
  with search as (
    select
      query_norm,
      public.catalog_search_words(query_norm) as words,
      public.catalog_search_tsquery(query_norm) as parsed_query
    from (
      select public.catalog_search_normalize(p_query) as query_norm
    ) as normalized
    where length(query_norm) >= 2
  ), feed_counts as (
    select
      count(*) filter (where product.first_seen_at >= p_since) as recent_count,
      count(*) as published_count
    from public.hiperber_products as product
    where product.location_id = p_location_id
      and product.published
      and product.available
  ), feed_stats as (
    select
      recent_count > 400
      and recent_count::numeric / nullif(published_count, 0) >= 0.75
        as initial_fill
    from feed_counts
  ), candidates as (
    select product.id, product.display_name_norm
    from public.hiperber_products as product
    cross join search
    cross join feed_stats
    where product.location_id = p_location_id
      and product.published
      and product.available
      and (
        (lower(coalesce(p_feed, '')) = 'new'
          and (product.is_new
            or (product.first_seen_at >= p_since and not feed_stats.initial_fill)))
        or
        (lower(coalesce(p_feed, '')) = 'offer'
          and product.promo_type is not null
          and (product.promo_end is null or product.promo_end >= p_today))
      )
      and (p_categories is null or cardinality(p_categories) = 0
        or product.category_name = any(p_categories))
      and (p_price_min is null or product.unit_price > p_price_min)
      and (p_price_max is null or product.unit_price <= p_price_max)
      and to_tsvector('simple'::regconfig, product.display_name_norm) @@ search.parsed_query

    union

    select product.id, product.display_name_norm
    from public.hiperber_products as product
    cross join search
    cross join feed_stats
    where product.location_id = p_location_id
      and product.published
      and product.available
      and length(search.query_norm) >= 3
      and (
        (lower(coalesce(p_feed, '')) = 'new'
          and (product.is_new
            or (product.first_seen_at >= p_since and not feed_stats.initial_fill)))
        or
        (lower(coalesce(p_feed, '')) = 'offer'
          and product.promo_type is not null
          and (product.promo_end is null or product.promo_end >= p_today))
      )
      and (p_categories is null or cardinality(p_categories) = 0
        or product.category_name = any(p_categories))
      and (p_price_min is null or product.unit_price > p_price_min)
      and (p_price_max is null or product.unit_price <= p_price_max)
      and search.query_norm operator(public.<%) product.display_name_norm
  )
  select product
  from candidates
  join public.hiperber_products as product
    on product.location_id = p_location_id
   and product.id = candidates.id
  cross join search
  order by
    case when lower(coalesce(p_order, 'relevance')) = 'priceasc'
      then product.unit_price end asc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'pricedesc'
      then product.unit_price end desc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'priceperunitasc'
      then product.price_per_unit end asc nulls last,
    case when lower(coalesce(p_order, 'relevance')) = 'priceperunitdesc'
      then product.price_per_unit end desc nulls last,
    case when lower(coalesce(p_order, 'relevance')) not in (
      'priceasc', 'pricedesc', 'priceperunitasc', 'priceperunitdesc'
    ) then public.catalog_search_rank(
      candidates.display_name_norm,
      search.query_norm,
      search.words,
      search.parsed_query
    ) end desc nulls last,
    case when lower(coalesce(p_feed, '')) = 'new'
      then product.first_seen_at end desc nulls last,
    candidates.display_name_norm,
    product.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$function$;


alter table public.hiperber_locations enable row level security;
alter table public.hiperber_categories enable row level security;
alter table public.hiperber_products enable row level security;
create policy hiperber_locations_read on public.hiperber_locations for select to anon,authenticated using (published and enabled);
create policy hiperber_categories_read on public.hiperber_categories for select to anon,authenticated using (published);
create policy hiperber_products_read on public.hiperber_products for select to anon,authenticated using (published);
revoke all on table public.hiperber_locations,public.hiperber_categories,public.hiperber_products from public,anon,authenticated;
grant select on table public.hiperber_locations,public.hiperber_categories,public.hiperber_products to anon,authenticated;
grant all on table public.hiperber_locations,public.hiperber_categories,public.hiperber_products to service_role;
revoke all on function public.hiperber_validate_category_depth() from public,anon,authenticated;
grant execute on function public.hiperber_validate_category_depth() to service_role;
revoke all on function public.search_hiperber_products(text,text,text,integer,integer) from public;
grant execute on function public.search_hiperber_products(text,text,text,integer,integer) to anon,authenticated,service_role;
revoke all on function public.search_hiperber_feed_products(text,text,text,timestamptz,date,text[],numeric,numeric,text,integer,integer) from public;
grant execute on function public.search_hiperber_feed_products(text,text,text,timestamptz,date,text[],numeric,numeric,text,integer,integer) to anon,authenticated,service_role;
-- Conservar las restricciones actuales del carrito e historial, ampliando solo la tienda permitida.
do $block$
declare item record; definition text;
begin
 for item in select conrelid::regclass as relation, conname, pg_get_constraintdef(oid) as def
   from pg_constraint where connamespace='public'::regnamespace
   and conname in ('list_items_store_key_allowed','purchase_items_store_key_allowed','list_items_note_product_shape','purchase_items_note_product_shape')
 loop
   if position('hiperber' in item.def)>0 then continue; end if;
   definition := replace(item.def, '''ahorramas''::text', '''ahorramas''::text, ''hiperber''::text');
   if definition = item.def then raise exception 'Unexpected store constraint %', item.conname; end if;
   execute format('alter table %s drop constraint %I',item.relation,item.conname);
   execute format('alter table %s add constraint %I %s not valid',item.relation,item.conname,definition);
   execute format('alter table %s validate constraint %I',item.relation,item.conname);
 end loop;
end
$block$;
notify pgrst,'reload schema';
