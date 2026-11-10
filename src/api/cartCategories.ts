import { categoryPath, indexCategoryRoots, type CatalogCategory } from '../constants/zones';
import { groupByStore, type CatalogStore, type Store } from '../constants/stores';
import type { AppLanguage } from '../i18n';
import { cacheCatalogRequest, catalogRequestKey } from '../lib/catalogRequestCache';
import { supabase } from '../lib/supabase';

type CartCategoryItem = {
  id: string;
  storeKey: Store;
  categoryName: string | null;
  mercadonaProductId: string | null;
  storeProductId: string | null;
  rootCategoryName?: string | null;
};

const BILINGUAL_CATEGORIES = new Set<CatalogStore>([
  'esclat', 'bonarea', 'sorli', 'condis', 'ametller', 'plusfresc',
]);

function productIdOf(item: CartCategoryItem) {
  return item.storeKey === 'mercadona' ? item.mercadonaProductId : item.storeProductId;
}

export function hasGroupedCartCategories(items: readonly CartCategoryItem[]): boolean {
  return items.every((item) => {
    if (item.storeKey === 'otros' || item.rootCategoryName !== undefined) return true;
    const path = categoryPath(item.categoryName);
    return path.length > 1 || (path.length === 0 && !productIdOf(item));
  });
}

async function fetchCategoryRoots(store: CatalogStore) {
  const prefix = store === 'esclat' ? 'bonpreu' : store;
  const columns = BILINGUAL_CATEGORIES.has(store) ? 'id, parent_id, name, name_ca' : 'id, parent_id, name';
  const pageSize = 1000;
  const rows: CatalogCategory[] = [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase.from(`${prefix}_categories`)
        .select(columns).order('id').range(offset, offset + pageSize - 1)
        .abortSignal(controller.signal).overrideTypes<CatalogCategory[], { merge: false }>();
      if (error) throw error;
      rows.push(...data);
      if (data.length < pageSize) return indexCategoryRoots(rows);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchProductCategoryIds(store: CatalogStore, ids: string[], lidlStoreId: string | null) {
  const categories = new Map<string, string>();
  if (!ids.length || (store === 'lidl' && !lidlStoreId)) return categories;

  const prefix = store === 'esclat' ? 'bonpreu' : store;
  const table = store === 'lidl' ? 'lidl_product_stores' : `${prefix}_products`;
  const batchSize = 100;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    await Promise.all(Array.from({ length: Math.ceil(ids.length / batchSize) }, async (_, index) => {
      const batch = ids.slice(index * batchSize, (index + 1) * batchSize);
      const query = supabase.from(table).select('id, category_id').in('id', batch);
      if (store === 'lidl') query.eq('store_id', lidlStoreId);
      const { data, error } = await query.abortSignal(controller.signal);
      if (error) throw error;
      for (const row of data ?? []) {
        if (row.category_id != null) categories.set(String(row.id), String(row.category_id));
      }
    }));
    return categories;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

/** Añade la categoría principal para la presentación. Conserva el dato guardado. */
export async function resolveCartCategories<T extends CartCategoryItem>(
  items: T[],
  lidlStoreId: string | null,
  language: AppLanguage,
  previousItems: readonly CartCategoryItem[] = [],
): Promise<T[]> {
  const resolved = new Map<T, string | null>();
  const previousById = new Map(previousItems.map((item) => [item.id, item]));
  const labelOf = (root: CatalogCategory) => (language === 'ca' && root.name_ca) || root.name;
  await Promise.all(groupByStore(items).map(async ({ store, data }) => {
    if (store === 'otros') return;
    const entries = data.map((item) => ({ item, path: categoryPath(item.categoryName), id: productIdOf(item) }));
    if (!entries.some(({ path, id }) => path.length === 1 || (path.length === 0 && id))) return;

    const roots = await cacheCatalogRequest(catalogRequestKey('cartCategoryRoots', store), () => fetchCategoryRoots(store))
      .catch(() => null);
    if (!roots) return;

    // Solo consulta productos si el nombre falta, ha cambiado o se repite
    // bajo distintas raíces. Una ruta guardada ya identifica su primer nivel.
    const missingIds = new Set<string>();
    for (const { item, path, id } of entries) {
      if (path.length > 1) continue;
      const root = path[0] ? roots.byName(path[0]) : null;
      if (root) resolved.set(item, labelOf(root));
      else if (id) missingIds.add(id);
      else if (path.length) resolved.set(item, null);
    }
    const categories = await fetchProductCategoryIds(store, [...missingIds], lidlStoreId)
      .catch(() => null);
    if (!categories) return;
    for (const { item, id, path } of entries) {
      if (!id || path.length > 1 || resolved.has(item)) continue;
      const root = roots.byId.get(categories.get(id) ?? '');
      resolved.set(item, root ? labelOf(root) : null);
    }
  }));

  return items.map((item) => {
    const previous = previousById.get(item.id);
    const sameProduct = previous?.storeKey === item.storeKey
      && previous.categoryName === item.categoryName && productIdOf(previous) === productIdOf(item);
    const rootCategoryName = resolved.has(item)
      ? resolved.get(item)
      : sameProduct && previous.rootCategoryName !== undefined ? previous.rootCategoryName : item.rootCategoryName;
    return rootCategoryName === undefined ? item : { ...item, rootCategoryName };
  });
}
