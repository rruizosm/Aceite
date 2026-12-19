import { useEffect, useMemo, useState } from 'react';
import { fetchGlutenFreePage, type BrowseCursor, type CatalogSearchOrder } from '../api/catalog';
import type { RegionValue } from '../constants/regions';
import { CATALOG_STORE_KEYS, type CatalogStore } from '../constants/stores';
import type { AppLanguage } from '../i18n';
import { searchCatalogStore } from '../lib/catalogSearch';
import type { UIProduct } from '../lib/productAdapters';
import { compareByName, relevanceScore } from '../lib/sort';
import { useStoreFeed, type StoreFeed } from './useStoreFeed';

const ALL_SEARCH_MAX_RESULTS = 200;

interface SearchOptions {
  store: CatalogStore | 'all';
  accessibleStores: CatalogStore[];
  language: AppLanguage;
  region: RegionValue | null;
  postalCode: string | null;
  lidlStoreId: string | null;
  query: string;
  glutenOnly: boolean;
  order: CatalogSearchOrder;
  comparePrice: ((a: UIProduct, b: UIProduct) => number) | null;
}

/** Misma consulta y adaptador para la primera página, las siguientes y el reintento.
 * El catálogo sin gluten usa cursor por precio. Las búsquedas normales usan offset. */
export function useCatalogProductSearch({
  store, accessibleStores, language, region, postalCode, lidlStoreId, query, glutenOnly, order, comparePrice,
}: SearchOptions) {
  const text = query.trim().length >= 2 ? query.trim() : '';
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    if (!text) { setDebounced(''); return; }
    const timer = setTimeout(() => setDebounced(text), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const waiting = text !== debounced;
  const feed = useMemo<StoreFeed<UIProduct, BrowseCursor | number>>(() => ({
    stores: waiting || (!glutenOnly && !text) ? [] : store === 'all'
      ? accessibleStores : accessibleStores.includes(store) ? [store] : [],
    maxItems: store === 'all' ? ALL_SEARCH_MAX_RESULTS : undefined,
    key: (item) => `${item.store}:${item.id}`,
    compare: comparePrice ?? ((a, b) => relevanceScore(b.name, text) - relevanceScore(a.name, text)
      || compareByName(a.name, b.name)
      || CATALOG_STORE_KEYS.indexOf(a.store) - CATALOG_STORE_KEYS.indexOf(b.store)
      || a.id.localeCompare(b.id)),
    load: async (key, cursor, limit, signal) => {
      if (glutenOnly) {
        return fetchGlutenFreePage(key, typeof cursor === 'number' ? null : cursor,
          region, postalCode, lidlStoreId, text, order, limit);
      }
      const offset = typeof cursor === 'number' ? cursor : 0;
      const items = await searchCatalogStore(
        key, text, region, postalCode, signal, limit, offset, order, language, lidlStoreId,
      );
      return { items, nextCursor: items.length < limit ? null : offset + items.length };
    },
  }), [store, accessibleStores, language, region, postalCode, lidlStoreId, text, waiting, glutenOnly, order, comparePrice]);
  const result = useStoreFeed(feed, language);
  return { ...result, loading: waiting || result.loading };
}
