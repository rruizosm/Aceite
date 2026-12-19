-- Lectura aditiva para el cliente móvil. No cambia vistas, datos, triggers ni las RPC anteriores.
-- Las expresiones y proyecciones salen exclusivamente de esta lista cerrada.
-- Todos los valores procedentes del dispositivo se envían como parámetros de EXECUTE.
create or replace function public.catalog_effective_page_v1(
  p_store text,
  p_feed text,
  p_region text default null,
  p_location text default null,
  p_lang text default 'es',
  p_today date default current_date,
  p_query text default '',
  p_categories text[] default null,
  p_gluten boolean default false,
  p_min numeric default null,
  p_max numeric default null,
  p_order text default 'priceAsc',
  p_limit integer default 50,
  p_offset integer default 0,
  p_cursor jsonb default null,
  p_facets boolean default false
) returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $fn$
declare
  rel text;
  cols text := 'p.id, p.display_name, p.thumbnail, p.unit_price, p.price_per_unit,
      p.price_per_unit_unit, p.gluten_free_label, p.category_name';
  name_col text := 'p.display_name_norm';
  category_col text := 'p.category_name';
  scope text := 'p.published';
  scope_join text := '';
  price text := 'p.unit_price';
  ppu text := 'p.price_per_unit';
  ppu_unit text := 'p.price_per_unit_unit';
  regional text;
  offer text;
  history_join text := '';
  extra text := '';
  predicate text := 'true';
  metric text;
  ordering text;
  after_cursor text := 'true';
  sql_text text;
  result jsonb;
  normalized text := public.catalog_search_normalize(p_query);
  since_at timestamptz := now() - interval '8 days';
  size_limit integer := least(200, greatest(1, coalesce(p_limit, 50)));
  descending boolean := p_order in ('priceDesc', 'pricePerUnitDesc', 'recent', 'relevance', 'up');
  is_change boolean := p_feed in ('up','down');
  by_location boolean := p_location is not null and p_store in ('consum','plusfresc','bm');
  bilingual boolean := p_store in ('mercadona','esclat','bonarea','sorli','condis','ametller','plusfresc');
begin
  if p_feed is null or p_feed not in ('browse','offer','new','up','down') or
     p_order is null or p_order not in ('priceAsc','priceDesc','pricePerUnitAsc','pricePerUnitDesc',
                                        'recent','relevance','up','down','name') then
    raise exception 'Unsupported catalog feed or order' using errcode = '22023';
  end if;
  rel := case
    when p_store = 'esclat' then 'bonpreu_products'
    when p_store = 'bm' then 'bm_product_locations'
    when p_store = 'lidl' then 'lidl_product_stores'
    when p_store in ('mercadona','carrefour','bonarea','consum','dia','sorli','eroski','caprabo',
      'condis','ametller','aldi','hiperber','eljamon','hiperdino','alcampo','plusfresc','gadis','froiz','ahorramas')
      then p_store || '_products'
  end;
  if rel is null then raise exception 'Unsupported catalog store' using errcode = '22023'; end if;
  if (p_store in ('lidl','bm','hiperber') and nullif(p_location,'') is null)
      or (is_change and p_store = 'hiperber') then
    return '{"rows":[],"categories":[]}'::jsonb;
  end if;

  -- $1 comunidad, $2 zona/centro/tienda, $3 fecha local, $4 comienzo de la semana.
  if p_store in ('mercadona','carrefour','consum','dia') then
    scope := scope || ' and ($1 is null or coalesce(cardinality(p.regions),0) = 0 or $1 = any(p.regions))';
  elsif p_store = 'plusfresc' then
    scope := scope || ' and ($2 is null or coalesce(cardinality(p.centers),0) = 0 or $2 = any(p.centers))';
  elsif p_store = 'lidl' then
    scope_join := ' and p.store_id = $2';
  elsif p_store in ('bm','hiperber') then
    scope_join := ' and p.location_id = $2 and p.available';
    category_col := 'coalesce(p.cart_category_name, p.category_name)';
  end if;
  scope := scope || scope_join;

  if bilingual then
    cols := cols || ', p.display_name_ca';
    if p_lang = 'ca' then name_col := 'p.display_name_ca_norm'; end if;
  end if;
  if p_store <> 'mercadona' then cols := cols || ', p.price_format'; end if;
  if p_store in ('consum','dia','sorli','condis','ametller','eroski','caprabo','aldi','lidl','bm',
                 'hiperber','eljamon','hiperdino','alcampo','plusfresc','gadis','froiz','ahorramas') then
    cols := cols || ', p.brand';
  end if;
  if p_store in ('mercadona','esclat','consum','aldi','lidl','bm','hiperber','eljamon','hiperdino',
                 'alcampo','gadis','ahorramas') then
    cols := cols || ', p.packaging';
  end if;

  -- Mantener el contrato de los adaptadores. Solo sale el fragmento JSON de la ubicación seleccionada.
  case p_store
    when 'mercadona' then cols := cols || ', p.slug, p.category_id';
    when 'bonarea' then
      if p_feed = 'offer' then
        cols := cols || ', p.raw -> ''caracteristiques'' as offer_characteristics';
        offer := $q$p.raw @> '{"caracteristiques":[{"descripcio":"BAIXADA_PREU"}]}'::jsonb$q$;
      end if;
    when 'carrefour' then
      regional := '(p.regional_prices -> $1)';
      cols := cols || ', p.regional_prices -> $1 as regional_price, p.promo_name, p.promo_text,
        p.promo_start, p.promo_end, p.strikethrough_price, p.raw -> ''quefalta_offers'' as quefalta_offers';
    when 'consum' then
      regional := '(p.regional_prices -> $2)';
      cols := cols || ', p.promo_base_price, p.regional_prices -> $2 as regional_price';
      offer := '$2 = any(p.offer_zones) and coalesce((p.regional_prices -> $2 ->> ''pb'')::numeric,
        p.promo_base_price) > coalesce((p.regional_prices -> $2 ->> ''p'')::numeric, p.unit_price)';
    when 'dia' then
      regional := '(p.regional_offers -> $1)';
      cols := cols || $q$, p.promo_name, p.promo_text, p.promo_base_price, p.offer_regions,
        p.regional_offers -> $1 as regional_price,
        coalesce(p.regional_offers, '{}'::jsonb) <> '{}'::jsonb as has_regional_offers$q$;
      offer := $q$ p.promo_name is not null and ($1 is null or p.regional_offers -> $1 is not null
        or (coalesce(p.regional_offers, '{}'::jsonb) = '{}'::jsonb
            and (p.offer_regions is null or $1 = any(p.offer_regions)))) $q$;
    when 'plusfresc' then
      regional := '(p.center_prices -> $2)';
      cols := cols || ', p.center_prices -> $2 as regional_price, p.promo_name, p.promo_name_ca,
        p.promo_offer_price, p.promo_base_price, p.promo_end';
      offer := $q$ $2 = any(p.offer_centers)
        and coalesce((p.center_prices -> $2 ->> 'po')::numeric, p.promo_offer_price) is not null
        and coalesce((p.center_prices -> $2 ->> 'pe')::date, p.promo_end, $3) >= $3 $q$;
    when 'esclat' then
      cols := cols || ', p.promo_name, p.promo_name_ca, p.promo_text, p.promo_price, p.promo_base_price';
      offer := 'p.promo_name is not null';
      price := format($q$ case when %s ~* '(rebaj|rebaix)' and p.promo_base_price > p.promo_price
        then p.promo_price else p.unit_price end $q$,
        case when p_lang = 'ca' then 'coalesce(nullif(p.promo_name_ca, ''''), p.promo_name)' else 'p.promo_name' end);
    when 'lidl' then
      cols := cols || ', p.store_id, p.promo_name, p.promo_text, p.promo_price, p.promo_base_price,
        p.promo_start, p.promo_end, p.is_lidl_plus_offer';
      offer := 'p.promo_name is not null and (p.promo_start is null or p.promo_start <= $3)
                and (p.promo_end is null or p.promo_end >= $3)';
      -- Los lotes y las compras mínimas no cambian el precio de una unidad.
      price := format($q$ case when %s and p.promo_price > 0
        and concat_ws(' ', p.promo_name, p.promo_text) !~*
        '\m[0-9]+\s*[x×]\s*[0-9]+|\mcompra\s+m[ií]n(imo|\.)?\s*[0-9]+\s*(uds?\.?|unidades?)\M'
        then p.promo_price else p.unit_price end $q$, offer);
      ppu := format('case when p.unit_price > 0 then p.price_per_unit * (%s) / p.unit_price
                     else p.price_per_unit end', price);
    when 'bm','hiperber' then
      cols := cols || ', p.location_id, p.cart_category_name, p.promo_name, p.promo_text,
        p.promo_type, p.promo_price, p.promo_base_price, p.promo_start, p.promo_end, p.available, p.is_new';
      offer := 'p.promo_type is not null and (p.promo_end is null or p.promo_end >= $3)';
    when 'sorli' then
      offer := 'p.promo_name is not null and (p.promo_end is null or p.promo_end >= $3)';
      cols := cols || ', p.nutri_score, p.promo_name, p.promo_name_ca, p.promo_text,
        p.promo_text_ca, p.promo_base_price, p.promo_start, p.promo_end';
    when 'eroski','caprabo','condis','ametller','alcampo','ahorramas' then
      if p_feed = 'offer' then
        cols := cols || ', p.promo_name, p.promo_text, p.promo_price, p.promo_base_price, p.promo_start, p.promo_end';
        offer := 'p.promo_name is not null and (p.promo_end is null or p.promo_end >= $3)';
        price := 'case when p.promo_price > 0 then p.promo_price else p.unit_price end';
      elsif p_store = 'ahorramas' then cols := cols || ', p.promo_name';
      end if;
    when 'eljamon' then
      cols := cols || ', p.promo_name, p.promo_text, p.promo_start, p.promo_end, p.promo_base_price';
      offer := 'p.promo_name is not null and (p.promo_end is null or p.promo_end >= $3)';
    when 'gadis' then
      cols := cols || ', p.promo_name, p.promo_end';
      offer := 'p.promo_name is not null and not p.promo_is_coupon and (p.promo_end is null or p.promo_end >= $3)';
    when 'froiz' then cols := cols || ', p.promo_name';
    when 'aldi' then
      if p_feed = 'offer' then cols := cols || ', p.promo_name, p.promo_end, p.promo_base_price'; end if;
      offer := 'p.promo_base_price > p.unit_price and (p.promo_end is null or p.promo_end >= $3)';
    when 'hiperdino' then
      if p_feed = 'offer' then cols := cols || ', p.promo_base_price'; end if;
      offer := 'p.promo_base_price > p.unit_price';
    else null;
  end case;
  if regional is not null then
    price := format('coalesce((%s ->> ''p'')::numeric, p.unit_price)', regional);
    ppu := format('coalesce((%s ->> ''ppu'')::numeric, p.price_per_unit)', regional);
    ppu_unit := format('case when %s ->> ''ppu'' is not null then %s ->> ''ppuu'' else p.price_per_unit_unit end', regional, regional);
    if p_store = 'plusfresc' and p_feed = 'offer' then
      price := 'coalesce((p.center_prices -> $2 ->> ''po'')::numeric, p.promo_offer_price)';
    end if;
  end if;
  if p_store <> 'mercadona' then
    ppu := format('case when nullif(%s, '''') is not null then %s end', ppu_unit, ppu);
  end if;

  if p_feed = 'offer' then
    if offer is null then raise exception 'Unsupported offer feed' using errcode = '22023'; end if;
    predicate := offer;
  elsif p_feed = 'new' then
    -- El lote inicial se reconoce antes de aplicar búsqueda, precio, categorías o gluten.
    if p_store = 'eljamon' then predicate := 'p.is_new';
    elsif p_store = 'gadis' then predicate := '(p.is_new or p.first_seen_at >= $4)';
    else
      predicate := format('p.first_seen_at >= $4 and not (select count(*) > %3$s
        and count(*) >= .75 * (select count(*) from public.%1$I p where %2$s)
        from public.%1$I p where %2$s and p.first_seen_at >= $4)', rel, scope,
        case when p_store = 'froiz' then 0 else 400 end);
      if p_store in ('froiz','bm','hiperber') then
        predicate := '(p.is_new or (' || predicate || '))';
      end if;
    end if;
  elsif is_change then
    -- Una ficha por producto y dirección en toda la ventana. Primero la mayor
    -- variación y después el evento más reciente, con desempate determinista.
    if by_location then
      history_join := format($q$
        join (select distinct on (h.product_id) h.product_id, h.prev_unit_price, h.new_unit_price, h.price_delta_pct
              from public.catalog_location_price_changes h
              where h.store = $5 and h.location_id = $2 and h.changed_at >= $4
                and h.price_delta_pct %s 0
              order by h.product_id, h.price_delta_pct %s, h.changed_at desc, h.id desc) e on e.product_id = p.id
      $q$, case when p_feed = 'down' then '<' else '>' end,
            case when p_feed = 'down' then 'asc' else 'desc' end);
      if p_store <> 'bm' then
        history_join := history_join || ' join public.catalog_location_prices l on l.store = $5
          and l.location_id = $2 and l.product_id = p.id and l.published and l.available';
      end if;
      extra := ', e.prev_unit_price, e.new_unit_price, e.price_delta_pct';
    else
      predicate := 'p.price_changed_at >= $4 and p.prev_unit_price is not null and p.unit_price is not null
        and p.price_delta_pct ' || case when p_feed = 'down' then '<' else '>' end || ' 0';
      extra := ', p.prev_unit_price, p.unit_price as new_unit_price, p.price_delta_pct';
    end if;
  end if;

  if p_facets then
    execute format('select jsonb_build_object(''categories'', coalesce(jsonb_agg(distinct %1$s)
       filter (where %1$s is not null), ''[]''::jsonb)) from public.%2$I p %3$s where %4$s and (%5$s)',
       category_col, rel, history_join, scope, predicate)
      into result using p_region, p_location, p_today, since_at, p_store;
    return result;
  end if;

  -- $6 categorías, $7 texto, $8/$9 extremos (mínimo exclusivo, máximo inclusivo).
  if p_gluten then predicate := predicate || ' and p.gluten_free_label'; end if;
  if cardinality(p_categories) > 0 then predicate := predicate || ' and ' || category_col || ' = any($6)'; end if;
  if length(normalized) >= 2 then
    if is_change then
      predicate := predicate || format(' and not exists (select from unnest(public.catalog_search_words($7)) word
        where strpos(%s, word) = 0)', name_col);
    else
      predicate := predicate || format($q$ and (to_tsvector('simple'::regconfig, %1$s) @@ public.catalog_search_tsquery($7)
        or (length($7) >= 3 and $7 operator(public.<%%) %1$s)) $q$, name_col);
    end if;
  end if;
  metric := case
    when p_order in ('pricePerUnitAsc','pricePerUnitDesc') then 'c.ppu'
    when is_change then 'c.price_delta_pct'
    when p_order = 'recent' then 'extract(epoch from c.first_seen_at)'
    when p_order = 'relevance' and length(normalized) >= 2 then
      'public.catalog_search_rank(c.search_name, $7, public.catalog_search_words($7), public.catalog_search_tsquery($7))::numeric'
    when p_order = 'name' then 'null::numeric'
    else 'c.price'
  end;
  ordering := 'sort_value ' || case when descending then 'desc' else 'asc' end
    || ' nulls last, ' || case when p_order in ('relevance','name') then 'search_name, ' else '' end || 'id';
  if p_cursor is not null then
    if p_order not in ('priceAsc','priceDesc','pricePerUnitAsc','pricePerUnitDesc')
       or not (p_cursor ? 'name') or p_cursor ->> 'id' is null then
      raise exception 'Invalid catalog cursor' using errcode = '22023';
    end if;
    -- Última fase de la navegación: precios nulos por ID. No se pierde el empate en la frontera.
    after_cursor := format($q$ (sort_value %s ($10->>'name')::numeric
        or (sort_value is null and $10->>'name' is not null)
        or (sort_value is not distinct from ($10->>'name')::numeric and id > $10->>'id')) $q$,
        case when descending then '<' else '>' end);
  end if;
  -- Ordenar claves ligeras. Proyectar los datos de las tarjetas solo después del límite.
  sql_text := format($q$
    with candidates as (
      select p.id, %1$s as price, %2$s as ppu, %3$s as search_name, p.first_seen_at %4$s
      from public.%5$I p %6$s where %7$s and (%8$s)
    ), ranked as (
      select c.*, %9$s as sort_value from candidates c
      where ($8 is null or %10$s > $8) and ($9 is null or %10$s <= $9)
    ), page as materialized (
      select * from ranked where %11$s order by %12$s limit $11 + 1 offset $12
    ), cards as (
      select k.*, to_jsonb(card) as product
      from page k join public.%5$I p on p.id = k.id %13$s
      cross join lateral (select %14$s) as card
    )
    select jsonb_build_object('rows', coalesce(jsonb_agg(product || jsonb_build_object(
      'sort_value', sort_value::text %15$s) order by %12$s), '[]'::jsonb)) from cards
  $q$, price, ppu, name_col, extra, rel, history_join, scope, predicate, metric,
    case when is_change then 'abs(c.price_delta_pct)' else 'c.price' end,
    after_cursor, ordering, scope_join, cols,
    case when is_change then ', ''prev_unit_price'', prev_unit_price, ''new_unit_price'', new_unit_price,
      ''price_delta_pct'', price_delta_pct' else '' end);
  execute sql_text into result using p_region, p_location, p_today, since_at, p_store, p_categories,
      normalized, p_min, p_max, p_cursor, size_limit, greatest(p_offset, 0);
  return result;
end;
$fn$;

revoke all on function public.catalog_effective_page_v1(text,text,text,text,text,date,text,text[],boolean,numeric,numeric,text,integer,integer,jsonb,boolean)
  from public;
grant execute on function public.catalog_effective_page_v1(text,text,text,text,text,date,text,text[],boolean,numeric,numeric,text,integer,integer,jsonb,boolean)
  to anon, authenticated, service_role;
