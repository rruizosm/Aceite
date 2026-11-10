-- Lidl declara estas tres pastas Combino como «Pasta sin gluten.» en la
-- descripción de su ficha (verificado el 2026-11-06), no en el título. Marcar
-- solo estos IDs: el sync conserva y revalida después la etiqueta desde la ficha.
update public.lidl_product_master
set gluten_free_label = true
where id in ('8814560683883_ES', '8814560716651_ES', '8814560749419_ES')
  and gluten_free_label is distinct from true;

update public.lidl_products
set gluten_free_label = true
where id in ('8814560683883_ES', '8814560716651_ES', '8814560749419_ES')
  and gluten_free_label is distinct from true;
