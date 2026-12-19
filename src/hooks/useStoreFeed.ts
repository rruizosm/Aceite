import { useLayoutEffect, useState } from 'react';
import type { CatalogStore } from '../constants/stores';
import { createMultiStorePager } from '../lib/multiStorePager';
import { assertCatalogSearchGeneration } from '../lib/catalogSearchScope';
import { useCatalogSearchGeneration } from './useCatalogSearchGeneration';

type Page<T, C> = { items: T[]; nextCursor: C | null };

export interface StoreFeed<T, C> {
  stores: CatalogStore[];
  maxItems?: number;
  compare: (a: T, b: T) => number;
  key: (item: T) => string;
  peek?: (store: CatalogStore, limit: number) => Page<T, C> | undefined;
  load: (store: CatalogStore, cursor: C | null, limit: number, signal?: AbortSignal) => Promise<Page<T, C>>;
}

interface Snapshot<T> {
  items: T[];
  loading: boolean;
  loadingMore: boolean;
  failedStores: CatalogStore[];
  loadMore: () => void;
  retry: () => void;
}

const PAGE_SIZE = 50;
const noop = () => {};

/**
 * Cada consulta memoizada tiene su propio paginador y cerrojo. Un cambio de
 * contexto invalida también los callbacks de la lista nativa anterior.
 */
export function useStoreFeed<T, C>(feed: StoreFeed<T, C>, language: string) {
  const generation = useCatalogSearchGeneration();
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({
    items: [], loading: true, loadingMore: false, failedStores: [], loadMore: noop, retry: noop,
  });

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const cached = feed.stores.length === 1 ? feed.peek?.(feed.stores[0], PAGE_SIZE) : undefined;
    // Los filtros locales pueden dejar una página parcial con cursor. Pasarla
    // por el paginador permite completarla y conservar cualquier sobrante.
    const first = cached && (cached.items.length === PAGE_SIZE
      || (cached.items.length < PAGE_SIZE && cached.nextCursor == null)) ? cached : undefined;
    const pager = createMultiStorePager<T, CatalogStore, C>({
      stores: first && first.nextCursor == null ? [] : feed.stores,
      pageSize: feed.stores.length > 1 ? 12 : PAGE_SIZE,
      compare: feed.compare,
      assertContext: () => assertCatalogSearchGeneration(generation),
      loadPage: async (store, cursor, limit, pageSignal) => {
        if (cached && !first && cursor == null) return cached;
        return feed.load(store, cursor ?? first?.nextCursor ?? null, limit, pageSignal);
      },
    });

    const seen = new Set<string>();
    const unique = (item: T) => {
      const id = feed.key(item);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    };
    let items = first?.items.filter(unique) ?? [];
    let busy = false;
    let recovered = false;
    const read = async (retry: boolean) => {
      if (busy || signal.aborted || (retry ? !pager.failedStores().length : !pager.hasMore())) return;
      const remaining = feed.maxItems == null || retry ? PAGE_SIZE : Math.min(PAGE_SIZE, feed.maxItems - items.length);
      if (remaining <= 0) return;
      busy = true;
      const failedStores = pager.failedStores();
      setSnapshot({ items, loading: !items.length, loadingMore: !!items.length, failedStores, loadMore, retry: retryFailed });
      try {
        const batch = await (retry ? pager.retryFailed : pager.nextPage)(remaining, signal);
        if (signal.aborted) return;
        items = items.concat(batch.filter(unique));
        // Al volver una tienda, sus primeras filas pueden preceder a las ya visibles.
        recovered ||= retry;
        if (recovered && feed.stores.length > 1) items.sort(feed.compare);
        if (feed.maxItems != null && items.length > feed.maxItems) items.length = feed.maxItems;
      } catch {
        // El paginador conserva el cursor y las tiendas fallidas. Solo el usuario
        // las reactiva, incluso con una búsqueda o el filtro sin gluten activos.
      } finally {
        busy = false;
        if (!signal.aborted) {
          setSnapshot({ items, loading: false, loadingMore: false, failedStores: pager.failedStores(), loadMore, retry: retryFailed });
        }
      }
    };
    const loadMore = () => { void read(false); };
    const retryFailed = () => { void read(true); };
    if (first || !feed.stores.length) {
      setSnapshot({ items, loading: false, loadingMore: false, failedStores: [], loadMore, retry: retryFailed });
    } else {
      loadMore();
    }
    return () => controller.abort();
  }, [feed, generation, language]);

  return { ...snapshot, error: snapshot.failedStores.length > 0 && snapshot.items.length === 0 };
}

export function offsetPage<T>(page: { items: T[]; nextOffset: number | null }): Page<T, number> {
  return { items: page.items, nextCursor: page.nextOffset };
}
