import { fetchProductPriceChange } from '../api/catalog';
import { prefetchOpenFoodFactsNutrition } from '../api/openFoodFacts';
import { fetchMercadonaDetail, fetchMirrorDetail, mercadonaDetailKey, mercadonaDetailPhoto, mirrorDetailKey } from '../api/productDetail';
import type { RegionValue } from '../constants/regions';
import type { UIProduct } from './productAdapters';
import { peekLidlDetail } from './productDetailLoading';
import { prefetchProductDetailPhoto } from './prefetchProductImages';

const MAX_VISIBLE_PRODUCTS = 6;
const MIRRORS_WITH_OFF = new Set(['alcampo', 'ametller', 'carrefour', 'consum']);
const VIEWPORT_SETTLE_MS = 80;
const workers = [Promise.resolve(), Promise.resolve()];

/** Detail requests share two workers across all mounted lists. */
export function prefetchProductDetails(
  products: UIProduct[],
  region: RegionValue | null,
  postalCode: string | null,
  lidlStoreId: string | null,
  lang: string,
): () => void {
  let active = true;
  const cancelImages: (() => void)[] = [];
  const timer = setTimeout(() => {
    products.slice(0, MAX_VISIBLE_PRODUCTS).forEach(({ store, id, lidlDetail, imageUrl }, index) => {
      const previewPhoto = store === 'mercadona' ? null : imageUrl;
      if (previewPhoto) cancelImages.push(prefetchProductDetailPhoto(previewPhoto));
      const worker = index % workers.length;
      workers[worker] = workers[worker].then(async () => {
        if (!active) return;

        const price = fetchProductPriceChange(store, id, postalCode, lidlStoreId);
        const photo = store === 'mercadona'
          ? fetchMercadonaDetail(id, mercadonaDetailKey(id, lang)).then(({ product, mirror }) => {
            if (active) prefetchOpenFoodFactsNutrition(mirror.ean ?? product.ean);
            return mercadonaDetailPhoto(product);
          })
          : Promise.resolve(
            (store === 'lidl' && peekLidlDetail(lidlDetail, id, lidlStoreId))
            || fetchMirrorDetail(mirrorDetailKey(store, id, region, postalCode, lidlStoreId, lang), store, id, region, postalCode, lidlStoreId),
          ).then((product) => {
            if (active && MIRRORS_WITH_OFF.has(store) && 'ean' in product) prefetchOpenFoodFactsNutrition(product.ean);
            return product.thumbnail;
          });
        await Promise.allSettled([
          price,
          photo.then((uri) => {
            if (active && uri && uri !== previewPhoto) cancelImages.push(prefetchProductDetailPhoto(uri));
          }),
        ]);
      });
    });
  }, VIEWPORT_SETTLE_MS);

  return () => {
    active = false;
    clearTimeout(timer);
    for (const cancel of cancelImages) cancel();
  };
}
