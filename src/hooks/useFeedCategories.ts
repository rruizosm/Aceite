import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchFeedCategories } from '../api/catalog';
import type { FilterGroup } from '../components/ProductFilterSheet';
import type { CatalogStore } from '../constants/stores';
import type { RegionValue } from '../constants/regions';
import { sortNames } from '../lib/sort';
import { useCatalogSearchGeneration } from './useCatalogSearchGeneration';

const SEPARATOR = '\u001f';

export function storeCategories(values: string[], store: CatalogStore) {
  const prefix = store + SEPARATOR;
  return values.filter((value) => value.startsWith(prefix)).map((value) => value.slice(prefix.length));
}

/** Las opciones no deben desaparecer al filtrar o depender de las primeras 50 tarjetas. */
export function useFeedCategories(
  feed: 'new' | 'offer' | 'up' | 'down', store: CatalogStore | 'all', stores: { key: CatalogStore; name: string }[],
  region: RegionValue | null, postalCode: string | null, lidlStoreId: string | null,
  visible: boolean, selected: string[],
) {
  const generation = useCatalogSearchGeneration();
  const context = JSON.stringify([generation, feed, region, postalCode, lidlStoreId]);
  const [results, setResults] = useState<Record<string, string[] | null | undefined>>({});
  const load = useCallback((key: CatalogStore) => {
    const id = context + key;
    setResults((current) => current[id] === null ? { ...current, [id]: undefined } : current);
    void fetchFeedCategories(feed, key, region, postalCode, lidlStoreId)
      .then((names) => setResults((current) => ({ ...current, [id]: names })))
      .catch(() => setResults((current) => ({ ...current, [id]: null })));
  }, [feed, region, postalCode, lidlStoreId, context]);
  useEffect(() => {
    if (visible && store !== 'all' && stores.some(({ key }) => key === store)) load(store);
  }, [visible, store, stores, load]);

  const categories = useMemo(() => store === 'all' ? [] :
    sortNames(new Set([...(results[context + store] ?? []), ...selected])), [store, context, results, selected]);
  const categoryGroups = useMemo<FilterGroup[]>(() => store !== 'all' ? [] : stores.map(({ key, name }) => {
    const names = results[context + key];
    const options = sortNames(new Set([...(names ?? []), ...storeCategories(selected, key)]));
    return {
      key, label: name, loading: names === undefined,
      onRetry: names === null ? () => load(key) : undefined,
      options: options.map((label) => ({ value: key + SEPARATOR + label, label })),
    };
  }), [store, stores, context, results, selected, load]);
  return {
    categories, categoryGroups,
    onRetryCategories: store !== 'all' && results[context + store] === null ? () => load(store) : undefined,
    onCategoryGroupOpen: (key: string) => load(key as CatalogStore),
  };
}
