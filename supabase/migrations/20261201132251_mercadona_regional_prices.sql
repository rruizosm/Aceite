-- Precio de Mercadona por zona. Aditiva; no cambia permisos ni políticas.
-- Ejecutar ANTES de desplegar la web o la app que lean la columna.
--
-- Mercadona fija precios por almacén. Las columnas base (unit_price,
-- price_per_unit…) siguen siendo las del almacén `source_wh` (Madrid, mad1, en
-- los productos nacionales). `regional_prices` guarda SOLO las provincias cuyo
-- precio difiere de ese base:
--   { "<provincia 01-52, 2 primeras cifras del CP>":
--       {"p": unit_price, "ppu": price_per_unit, "ppuu": unidad, "us": tamaño} }
-- NULL = mismo precio en todas las provincias barridas.
-- En productos de peso variable se compara el precio por kilo/litro: una pieza de
-- otro tamaño al mismo precio por kilo no cuenta como diferencia.
-- Lo rellena scripts/sync-catalog.mjs (un almacén por provincia).

alter table public.mercadona_products
  add column if not exists regional_prices jsonb;
