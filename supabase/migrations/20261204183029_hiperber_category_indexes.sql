-- Complete indexes on the center-scoped category foreign keys.
create index hiperber_products_root_category_idx on public.hiperber_products(location_id,root_category_id);
create index hiperber_products_subcategory_fk_idx on public.hiperber_products(location_id,category_id,root_category_id);
create index hiperber_categories_parent_fk_idx on public.hiperber_categories(location_id,parent_id);
