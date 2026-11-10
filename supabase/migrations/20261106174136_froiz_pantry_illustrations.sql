alter table public.froiz_products
  add column if not exists illustration_url text;

comment on column public.froiz_products.illustration_url is
  'Fotografía con fondo retirado para Despensa/Nevera; solo imágenes revisadas. Thumbnail conserva la foto original del catálogo.';

create index if not exists froiz_products_pantry_illustrated_idx
  on public.froiz_products (display_name_norm, id)
  where published and available and illustration_url is not null and illustration_url <> '';
