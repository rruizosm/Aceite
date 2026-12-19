import { cacheCatalogRequest, catalogRequestKey } from '../lib/catalogRequestCache';
import type { CatalogStore } from '../constants/stores';
import type { RegionValue } from '../constants/regions';
import type { MercadonaProductDetail } from '../types';
import { fetchProduct } from './mercadona';
import { fetchProductMirror } from './catalog';
import {
  fetchBonpreuProduct, fetchCarrefourProduct, fetchBonareaProduct, fetchConsumProduct, fetchDiaProduct, fetchSorliProduct,
  fetchEroskiProduct, fetchCapraboProduct, fetchCondisProduct, fetchAmetllerProduct, fetchAldiProduct, fetchLidlProduct, fetchGadisProduct, fetchFroizProduct, fetchAhorramasProduct, fetchHiperdinoProduct, fetchAlcampoProduct,
  fetchPlusfrescProduct,
  fetchBmProduct,
  fetchHiperberProduct,
  fetchEljamonProduct,
  type BonpreuProduct, type CarrefourProduct, type BonareaProduct, type ConsumProduct, type DiaProduct, type SorliProduct,
  type CondisProduct, type AmetllerProduct, type AldiProduct, type LidlProduct, type BmProduct, type EljamonProduct, type GadisProduct, type FroizProduct, type AhorramasProduct, type HiperdinoProduct, type AlcampoProduct, type PlusfrescProduct, type TapestryProduct,
} from './catalog';

export type MirrorProduct = BonpreuProduct | CarrefourProduct | BonareaProduct | ConsumProduct
  | DiaProduct | SorliProduct | CondisProduct | AmetllerProduct | AldiProduct
  | LidlProduct
  | BmProduct
  | EljamonProduct
  | GadisProduct | FroizProduct | AhorramasProduct | HiperdinoProduct
  | AlcampoProduct | PlusfrescProduct | TapestryProduct;

const LOCATION_FILTERED_STORES = new Set<CatalogStore>(['carrefour', 'consum', 'dia', 'plusfresc', 'bm']);

function fetchMirrorProduct(
  store: Exclude<CatalogStore, 'mercadona'>,
  id: string,
  region: RegionValue | null,
  postalCode: string | null,
  ignoreLocation = false,
  lidlStoreId: string | null = null,
): Promise<MirrorProduct | null> {
  const activeRegion = ignoreLocation ? null : region;
  const activePostalCode = ignoreLocation ? null : postalCode;
  const fetcher =
    store === 'esclat' ? fetchBonpreuProduct
    : store === 'carrefour' ? (productId: string) => fetchCarrefourProduct(productId, activeRegion)
    : store === 'consum' ? (productId: string) => fetchConsumProduct(productId, activeRegion, activePostalCode)
    : store === 'dia' ? (productId: string) => fetchDiaProduct(productId, activeRegion)
    : store === 'sorli' ? fetchSorliProduct
    : store === 'eroski' ? fetchEroskiProduct
    : store === 'caprabo' ? fetchCapraboProduct
    : store === 'condis' ? fetchCondisProduct
    : store === 'ametller' ? fetchAmetllerProduct
    : store === 'aldi' ? fetchAldiProduct
    : store === 'lidl' ? (productId: string) => fetchLidlProduct(productId, lidlStoreId)
    : store === 'hiperber' ? (productId: string) => fetchHiperberProduct(productId, activePostalCode)
    : store === 'bm' ? (productId: string) => fetchBmProduct(productId, activePostalCode)
    : store === 'eljamon' ? fetchEljamonProduct
    : store === 'gadis' ? fetchGadisProduct
    : store === 'froiz' ? fetchFroizProduct
    : store === 'ahorramas' ? fetchAhorramasProduct
    : store === 'hiperdino' ? fetchHiperdinoProduct
    : store === 'alcampo' ? fetchAlcampoProduct
    : store === 'plusfresc' ? (productId: string) => fetchPlusfrescProduct(productId, activePostalCode)
    : fetchBonareaProduct;
  return fetcher(id);
}

export function mirrorDetailKey(
  store: CatalogStore, id: string, region: RegionValue | null, postalCode: string | null,
  lidlStoreId: string | null, lang: string, fallbackToGlobalCatalog = false,
) {
  return catalogRequestKey('mirrorDetail', [store, id, region, postalCode, lidlStoreId, lang, fallbackToGlobalCatalog]);
}

export function fetchMirrorDetail(
  key: string, store: Exclude<CatalogStore, 'mercadona'>, id: string,
  region: RegionValue | null, postalCode: string | null, lidlStoreId: string | null,
  fallbackToGlobalCatalog = false,
): Promise<MirrorProduct> {
  return cacheCatalogRequest(key, async () => {
    let product = await fetchMirrorProduct(store, id, region, postalCode, false, lidlStoreId);
    if (!product && fallbackToGlobalCatalog && LOCATION_FILTERED_STORES.has(store)) {
      product = await fetchMirrorProduct(store, id, region, postalCode, true);
    }
    if (!product) throw new Error('Product detail unavailable');
    return product;
  });
}

export type MercadonaDetail = {
  product: MercadonaProductDetail;
  mirror: Awaited<ReturnType<typeof fetchProductMirror>>;
};

export const mercadonaDetailKey = (id: string | null, lang: string) => catalogRequestKey('mercadonaDetail', [id, lang]);

export function fetchMercadonaDetail(id: string, key: string): Promise<MercadonaDetail> {
  return cacheCatalogRequest(key, async () => {
    const mirrorRequest = fetchProductMirror(id);
    const productRequest = fetchProduct(id).catch(async (error: unknown) => {
      const mirror = await mirrorRequest;
      if (!mirror.wh) throw error;
      return fetchProduct(id, mirror.wh);
    });
    const [product, mirror] = await Promise.all([productRequest, mirrorRequest]);
    return { product, mirror };
  });
}

export const mercadonaDetailPhoto = (product: MercadonaProductDetail | null) =>
  product?.photos?.[0]?.regular ?? product?.photos?.[0]?.zoom ?? product?.thumbnail ?? null;
