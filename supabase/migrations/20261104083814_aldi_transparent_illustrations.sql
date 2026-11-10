alter table public.aldi_products
  add column if not exists illustration_url text;

comment on column public.aldi_products.illustration_url is
  'Imagen oficial con transparencia real verificada. Thumbnail conserva la foto original. No se enlazan imágenes opacas por el mero hecho de solicitar fmt=webp-alpha.';

create index if not exists aldi_products_illustration_active_idx
  on public.aldi_products (id)
  where published and available and illustration_url is not null and illustration_url <> '';
