alter table public.ametller_products
  add column if not exists illustration_url text;

comment on column public.ametller_products.illustration_url is
  'Fotografía con fondo retirado para Despensa/Nevera; solo imágenes revisadas. Thumbnail conserva la foto original del catálogo.';

create index if not exists ametller_products_pantry_illustrated_idx
  on public.ametller_products (display_name_norm, id)
  where published and available and illustration_url is not null and illustration_url <> '';
