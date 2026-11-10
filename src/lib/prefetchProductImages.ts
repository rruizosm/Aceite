import { Image } from 'expo-image';
import { productImageSource } from './productImageSource';
import { loadProductThumbnail, peekProductThumbnail, usesDecodedProductThumbnails } from './productThumbnailCache';
import { createImagePrefetchQueue, type ImagePrefetchHandle } from './imagePrefetchQueue';

// Both prefetch paths share two slots. Web warms the decoded thumbnail
// cache; Android and iOS warm expo-image's URL cache.
const THUMBNAIL_PREFIX = 'thumbnail:';
const enqueue = createImagePrefetchQueue(
  (source) => source.startsWith(THUMBNAIL_PREFIX)
    ? loadProductThumbnail(source.slice(THUMBNAIL_PREFIX.length)).then(() => true)
    : Image.prefetch(source, { cachePolicy: 'memory-disk' }),
  2,
  24,
  (source) => !source.startsWith(THUMBNAIL_PREFIX)
    || !!peekProductThumbnail(source.slice(THUMBNAIL_PREFIX.length)),
);

const displaySources = (uris: (string | null)[]) => (
  uris
    .slice(0, 12)
    .filter((uri): uri is string => !!uri)
    .map((uri) => productImageSource(uri, true))
    .filter(Boolean)
    .map((source) => usesDecodedProductThumbnails ? THUMBNAIL_PREFIX + source : source)
);

/** Reuse the exact display URLs with two speculative downloads globally at most. */
export function prefetchProductImages(uris: (string | null)[]): () => void {
  return enqueue(displaySources(uris)).cancel;
}

/** Shelf photos use the original URL: warm those exact bytes in the shared queue. */
export function prefetchPantryImages(uris: string[]): () => void {
  return enqueue([...new Set(uris)].slice(0, 12)).cancel;
}

/** Same bounded prefetch, exposing when the first visible image batch has settled. */
export function prepareProductImages(uris: (string | null)[]): ImagePrefetchHandle {
  return enqueue(displaySources(uris));
}

/** Detail photos use the same source as the native image, including Dia originals. */
export function prefetchProductDetailPhoto(uri: string): () => void {
  return enqueue([productImageSource(uri)]).cancel;
}
