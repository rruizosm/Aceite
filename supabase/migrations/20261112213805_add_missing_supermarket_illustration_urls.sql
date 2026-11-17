-- La ilustración pertenece a la ficha de catálogo, con independencia de la tienda.
set local lock_timeout = '3s';

alter table public.ahorramas_products
  add column if not exists illustration_url text;

alter table public.alcampo_products
  add column if not exists illustration_url text;

alter table public.bm_products
  add column if not exists illustration_url text;

alter table public.bonpreu_products
  add column if not exists illustration_url text;

alter table public.caprabo_products
  add column if not exists illustration_url text;

alter table public.condis_products
  add column if not exists illustration_url text;

alter table public.consum_products
  add column if not exists illustration_url text;

alter table public.dia_products
  add column if not exists illustration_url text;

alter table public.eljamon_products
  add column if not exists illustration_url text;

alter table public.eroski_products
  add column if not exists illustration_url text;

alter table public.gadis_products
  add column if not exists illustration_url text;

alter table public.hipercor_product_master
  add column if not exists illustration_url text;

alter table public.hiperdino_products
  add column if not exists illustration_url text;

alter table public.plusfresc_products
  add column if not exists illustration_url text;

alter table public.sorli_products
  add column if not exists illustration_url text;
