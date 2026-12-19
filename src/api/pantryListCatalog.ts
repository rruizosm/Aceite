import * as catalog from './catalog';
import type { CatalogStore } from '../constants/stores';
import type { RegionValue } from '../constants/regions';

type Category = { id: string; name: string; children?: Category[] };
type Product = { id: string; displayName: string; categoryName: string | null; unitPrice: number | null; thumbnail: string | null };

export function fetchPantryListCategories(store: CatalogStore, signal?: AbortSignal, postalCode: string | null = null): Promise<Category[]> {
  if (store === 'hiperber') return catalog.fetchHiperberCategoryTree(signal, postalCode);
  const fetchers: Partial<Record<CatalogStore, (signal?: AbortSignal) => Promise<Category[]>>> = {
    consum: catalog.fetchConsumCategoryTree,
    dia: catalog.fetchDiaCategoryTree,
    sorli: catalog.fetchSorliCategoryTree,
    eroski: catalog.fetchEroskiCategoryTree,
    caprabo: catalog.fetchCapraboCategoryTree,
    condis: catalog.fetchCondisCategoryTree,
    aldi: catalog.fetchAldiCategoryTree,
    bm: catalog.fetchBmCategoryTree,
    eljamon: catalog.fetchEljamonCategoryTree,
    hiperdino: catalog.fetchHiperdinoCategoryTree,
    alcampo: catalog.fetchAlcampoCategoryTree,
    plusfresc: catalog.fetchPlusfrescCategoryTree,
    gadis: catalog.fetchGadisCategoryTree,
    froiz: catalog.fetchFroizCategoryTree,
    ahorramas: catalog.fetchAhorramasCategoryTree,
  };
  const fetcher = fetchers[store];
  if (!fetcher) throw new Error(`Unsupported pantry category store: ${store}`);
  return fetcher(signal);
}

export function fetchPantryListProduct(store: CatalogStore, id: string, region: RegionValue | null, postalCode: string | null): Promise<Product | null> {
  if (store === 'consum') return catalog.fetchConsumProduct(id, region, postalCode);
  if (store === 'dia') return catalog.fetchDiaProduct(id, region);
  if (store === 'hiperber') return catalog.fetchHiperberProduct(id, postalCode);
  if (store === 'bm') return catalog.fetchBmProduct(id, postalCode);
  if (store === 'plusfresc') return catalog.fetchPlusfrescProduct(id, postalCode);
  const fetchers: Partial<Record<CatalogStore, (id: string) => Promise<Product | null>>> = {
    sorli: catalog.fetchSorliProduct,
    eroski: catalog.fetchEroskiProduct,
    caprabo: catalog.fetchCapraboProduct,
    condis: catalog.fetchCondisProduct,
    aldi: catalog.fetchAldiProduct,
    eljamon: catalog.fetchEljamonProduct,
    hiperdino: catalog.fetchHiperdinoProduct,
    alcampo: catalog.fetchAlcampoProduct,
    gadis: catalog.fetchGadisProduct,
    froiz: catalog.fetchFroizProduct,
    ahorramas: catalog.fetchAhorramasProduct,
  };
  const fetcher = fetchers[store];
  if (!fetcher) throw new Error(`Unsupported pantry product store: ${store}`);
  return fetcher(id);
}
