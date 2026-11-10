import { supabase } from '../lib/supabase';
import { isPantryImageUrl, type PantryProduct } from '../lib/pantryLayout';
import type { NewListItem } from './lists';
import type { AppLanguage } from '../i18n';
import type { UIProduct } from '../lib/productAdapters';
import { REGION_ALL, REGION_MERCADONA_NAME, type RegionValue } from '../constants/regions';

export const PANTRY_SEARCH_PAGE_SIZE = 30;
export const PANTRY_STORES = ['mercadona', 'esclat', 'lidl', 'bonarea', 'carrefour', 'ametller', 'consum', 'dia', 'sorli', 'eroski', 'caprabo', 'condis', 'aldi', 'bm', 'eljamon', 'hiperdino', 'alcampo', 'plusfresc', 'gadis', 'froiz', 'ahorramas'] as const;
export type PantryStore = typeof PANTRY_STORES[number];
const pantryTables: Record<PantryStore, string> = {
  mercadona: 'mercadona_products', esclat: 'bonpreu_products', lidl: 'lidl_product_master', bonarea: 'bonarea_products', carrefour: 'carrefour_products', ametller: 'ametller_products',
  consum: 'consum_products', dia: 'dia_products', sorli: 'sorli_products', eroski: 'eroski_products', caprabo: 'caprabo_products', condis: 'condis_products', aldi: 'aldi_products', bm: 'bm_products', eljamon: 'eljamon_products', hiperdino: 'hiperdino_products', alcampo: 'alcampo_products', plusfresc: 'plusfresc_products', gadis: 'gadis_products', froiz: 'froiz_products', ahorramas: 'ahorramas_products',
};
interface PantryImageRow {
  id: string;
  illustration_url?: string | null;
  thumbnail?: string | null;
  packaging?: string | null;
  size_instructions?: { unit_size?: unknown; size_format?: unknown } | null;
  category_id?: string | null;
  category_name?: string | null;
  category_ids?: string[] | null;
}
/** Mercadona packaging names the container; the actual contents live in raw price instructions. */
export function pantryPackageContents(store: PantryStore, row: Pick<PantryImageRow, 'packaging' | 'size_instructions'>): string | null {
  if (store === 'mercadona') {
    const value = row.size_instructions?.unit_size;
    const unit = row.size_instructions?.size_format;
    if ((typeof value !== 'number' && typeof value !== 'string') || typeof unit !== 'string') return null;
    let amount = Number(value);
    let measure = unit.trim();
    if (!Number.isFinite(amount) || amount <= 0 || !measure) return null;
    if (amount < 1 && measure.toLowerCase() === 'kg') { amount *= 1000; measure = 'g'; }
    else if (amount < 1 && measure.toLowerCase() === 'l') { amount *= 1000; measure = 'ml'; }
    return `${Number(amount.toFixed(3)).toString().replace('.', ',')} ${measure}`;
  }
  const packaging = row.packaging?.trim();
  return packaging && /\d\s*(?:kg|mg|g|gr|ml|cl|l|ud|uds|unidades?)\b/i.test(packaging) ? packaging : null;
}

export interface PantryCatalogProduct extends UIProduct {
  store: PantryStore;
  illustrationUrl: string;
  shelfEligible?: boolean;
}
interface PantrySearchOptions {
  postalCode?: string | null;
  store?: PantryStore;
  lidlStoreId?: string | null;
  region?: RegionValue | null;
  categoryIds?: readonly string[];
  productIds?: readonly string[];
  glutenOnly?: boolean;
}

/** Saved stock can outlive availability; refresh by identity without catalogue filters. */
export async function fetchPantryImageUrls(
  products: readonly PantryProduct[], signal?: AbortSignal, contents?: Map<string, string | null>,
  originals?: Map<string, string>, eligibility?: Map<string, boolean>,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  await Promise.all(PANTRY_STORES.map(async (store) => {
    const ids = [...new Set(products.filter((product) => (product.store ?? 'mercadona') === store)
      .map((product) => product.id))];
    for (let start = 0; start < ids.length; start += 100) {
      const columns = !['mercadona', 'lidl', 'bonarea', 'carrefour', 'ametller', 'aldi'].includes(store) ? 'id, thumbnail'
        : store === 'carrefour' ? 'id, illustration_url, thumbnail, category_id, category_name, category_ids'
        : store === 'mercadona' ? 'id, illustration_url, thumbnail, size_instructions:raw->price_instructions'
          : store === 'lidl' ? 'id, illustration_url, thumbnail, packaging' : 'id, illustration_url, thumbnail';
      let request = supabase.from(pantryTables[store]).select(columns).in('id', ids.slice(start, start + 100)).returns<PantryImageRow[]>();
      if (signal) request = request.abortSignal(signal);
      const { data, error } = await request;
      if (error) throw error;
      for (const row of data ?? []) {
        if (isPantryImageUrl(row.thumbnail)) originals?.set(`${store}:${row.id}`, row.thumbnail);
        if (store === 'mercadona' || store === 'lidl') contents?.set(`${store}:${row.id}`, pantryPackageContents(store, row));
        const shelfEligible = isPantryImageUrl(row.illustration_url);
        eligibility?.set(`${store}:${row.id}`, shelfEligible);
        const imageUrl = shelfEligible ? row.illustration_url : row.thumbnail;
        if (isPantryImageUrl(imageUrl)) urls.set(`${store}:${row.id}`, imageUrl);
      }
    }
  }));
  return urls;
}

/** Resolve archived products by retailer/id, retaining row order and duplicates.
 * Stock already bought may be discontinued or outside the current store/region.
 * Original photos are accepted when shelf artwork is unavailable. */
export async function resolvePantryPurchaseProducts(
  items: readonly NewListItem[], signal?: AbortSignal,
): Promise<(PantryProduct | null)[]> {
  const refs = items.map((item) => {
    const store = item.storeKey;
    if (!store || !PANTRY_STORES.includes(store as PantryStore)) return null;
    const pantryStore = store as PantryStore;
    const id = store === 'mercadona' ? item.mercadonaProductId || item.storeProductId : item.storeProductId;
    return id ? { store: pantryStore, id } : null;
  });
  const illustrations = new Map<string, string>();
  await Promise.all(PANTRY_STORES.map(async (store) => {
    const ids = [...new Set(refs.filter((ref) => ref?.store === store).map((ref) => ref!.id))];
    for (let start = 0; start < ids.length; start += 100) {
      const columns = !['mercadona', 'lidl', 'bonarea', 'carrefour', 'ametller', 'aldi'].includes(store) ? 'id, thumbnail'
        : store === 'carrefour'
        ? 'id, illustration_url, thumbnail, category_id, category_name, category_ids'
        : store === 'mercadona' ? 'id, illustration_url, thumbnail, size_instructions:raw->price_instructions'
          : store === 'lidl' ? 'id, illustration_url, thumbnail, packaging'
          : 'id, illustration_url, thumbnail';
      let request = supabase.from(pantryTables[store])
        .select(columns)
        .in('id', ids.slice(start, start + 100)).returns<PantryImageRow[]>();
      if (signal) request = request.abortSignal(signal);
      const { data, error } = await request;
      if (error) throw error;
      for (const row of data ?? []) {
        const imageUrl = isPantryImageUrl(row.illustration_url) ? row.illustration_url : row.thumbnail;
        if (isPantryImageUrl(imageUrl)) illustrations.set(`${store}:${row.id}`, JSON.stringify({
          illustrationUrl: imageUrl,
          shelfEligible: isPantryImageUrl(row.illustration_url),
          ...(pantryPackageContents(store, row) ? { metaLabel: pantryPackageContents(store, row) } : {}),
          ...(isPantryImageUrl(row.thumbnail) ? { originalImageUrl: row.thumbnail } : {}),
        }));
      }
    }
  }));
  return refs.map((ref, index) => {
    const imageData = ref && illustrations.get(`${ref.store}:${ref.id}`);
    if (!ref || !imageData) return null;
    const { illustrationUrl, originalImageUrl, metaLabel, shelfEligible } = JSON.parse(imageData) as {
      illustrationUrl: string; originalImageUrl?: string; metaLabel?: string; shelfEligible?: boolean;
    };
    return { id: ref.id, store: ref.store, name: items[index].productName, illustrationUrl,
      ...(shelfEligible !== undefined ? { shelfEligible } : {}),
      ...(metaLabel ? { metaLabel } : {}),
      ...(originalImageUrl ? { originalImageUrl } : {}) };
  });
}

/** Shared catalogue for every pantry view; artwork only controls shelf placement. */
export async function searchPantryProducts(
  query: string,
  language: AppLanguage,
  offset = 0,
  signal?: AbortSignal,
  { store = 'mercadona', lidlStoreId, region, categoryIds, productIds, postalCode, glutenOnly = false }: PantrySearchOptions = {},
): Promise<{ products: PantryCatalogProduct[]; hasMore: boolean }> {
  if (store === 'lidl' && !lidlStoreId) return { products: [], hasMore: false };
  const lidl = store === 'lidl';
  const bilingual = ['mercadona', 'esclat', 'bonarea', 'sorli', 'condis', 'ametller', 'plusfresc'].includes(store);
  const nameColumn = lidl ? 'master.display_name_norm'
    : language === 'ca' && bilingual ? 'display_name_ca_norm' : 'display_name_norm';
  const table = lidl ? 'lidl_store_products' : store === 'bm' ? 'bm_product_locations' : pantryTables[store];
  let request = supabase.from(table).select(lidl ? '*, master:lidl_product_master!inner(*)' : '*').eq('published', true);
  if (lidl) request = request.eq('store_id', lidlStoreId!).eq('master.published', true);
  else if (!['mercadona', 'gadis', 'ahorramas'].includes(store)) request = request.eq('available', true);
  if (glutenOnly) request = request.eq(lidl ? 'master.gluten_free_label' : 'gluten_free_label', true);
  if (store === 'bm') {
    const location = await import('./catalog').then(api => api.resolveBmLocationId(postalCode ?? null));
    if (!location) return { products: [], hasMore: false };
    request = request.eq('location_id', location);
  }
  if (categoryIds?.length) request = store === 'mercadona'
    ? request.in('category_id', categoryIds.map(Number)) : request.overlaps('category_ids', [...categoryIds]);
  if (productIds?.length) request = request.in(lidl ? 'product_id' : 'id', [...productIds]);
  if (['mercadona', 'carrefour', 'dia'].includes(store) && region && region !== REGION_ALL) {
    const community = REGION_MERCADONA_NAME[region];
    if (community) request = request.or(`regions.is.null,regions.eq.{},regions.cs.{"${community}"}`);
  }
  const words = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const word of words) request = request.ilike(nameColumn, `%${word}%`);
  request = request.order(lidl ? 'master(display_name_norm)' : nameColumn)
    .order(lidl ? 'product_id' : 'id').range(offset, offset + PANTRY_SEARCH_PAGE_SIZE);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const rows = data ?? [];
  return { hasMore: rows.length > PANTRY_SEARCH_PAGE_SIZE,
    products: rows.slice(0, PANTRY_SEARCH_PAGE_SIZE).flatMap((row: any): PantryCatalogProduct[] => {
      const product = lidl ? row.master : row;
      if (!product || !isPantryImageUrl(product.thumbnail)) return [];
      const shelfEligible = isPantryImageUrl(product.illustration_url);
      return [{ id: String(product.id), store,
        name: language === 'ca' && product.display_name_ca ? product.display_name_ca : product.display_name,
        imageUrl: product.thumbnail, illustrationUrl: shelfEligible ? product.illustration_url : product.thumbnail,
        shelfEligible, metaLabel: pantryPackageContents(store, { ...product, size_instructions: product.size_instructions ?? product.raw?.price_instructions }), categoryName: row.category_name ?? null,
        unitPrice: null, priceLabel: '', pricePerUnit: null, pricePerUnitLabel: null }];
    }) };
}
