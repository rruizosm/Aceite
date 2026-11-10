import { Image, type ImageRef } from 'expo-image';
import { Platform } from 'react-native';

// Native views use URL sources so Android can load via Glide as soon as a
// cell mounts or is recycled, and iOS applies contentFit before drawing.
export const usesDecodedProductThumbnails = Platform.OS === 'web';

const THUMBNAIL_SIZE = 384;
const MAX_ENTRIES = 48;
const MAX_ACTIVE_LOADS = 6;
const TTL_MS = 5 * 60 * 1000;
const thumbnails = new Map<string, { image: ImageRef; expiresAt: number }>();

interface ThumbnailRequest {
  promise: Promise<ImageRef>;
  readers: (() => boolean)[];
  start: () => void;
}

const pending = new Map<string, ThumbnailRequest>();
const queued: ThumbnailRequest[] = [];
let activeLoads = 0;

export function peekProductThumbnail(source: string): ImageRef | undefined {
  const entry = thumbnails.get(source);
  return entry && entry.expiresAt > Date.now() ? entry.image : undefined;
}

function startQueuedLoads() {
  while (activeLoads < MAX_ACTIVE_LOADS && queued.length > 0) {
    queued.shift()!.start();
  }
}

export function loadProductThumbnail(source: string, isNeeded = () => true): Promise<ImageRef> {
  const cached = thumbnails.get(source);
  if (cached && cached.expiresAt > Date.now()) {
    thumbnails.delete(source);
    thumbnails.set(source, cached);
    return Promise.resolve(cached.image);
  }

  const inFlight = pending.get(source);
  if (inFlight) {
    inFlight.readers.push(isNeeded);
    return inFlight.promise;
  }

  const readers = [isNeeded];
  let start!: () => void;
  const promise = new Promise<ImageRef>((resolve, reject) => {
    start = () => {
      if (!readers.some((needsImage) => needsImage())) {
        pending.delete(source);
        reject(new Error('Thumbnail no longer needed'));
        return;
      }

      activeLoads++;
      void Image.loadAsync(source, { maxWidth: THUMBNAIL_SIZE, maxHeight: THUMBNAIL_SIZE }).then((image) => {
        thumbnails.delete(source);
        thumbnails.set(source, { image, expiresAt: Date.now() + TTL_MS });
        while (thumbnails.size > MAX_ENTRIES) thumbnails.delete(thumbnails.keys().next().value!);
        resolve(image);
      }, reject).finally(() => {
        pending.delete(source);
        activeLoads--;
        startQueuedLoads();
      });
    };
  });

  const request = { promise, readers, start };
  pending.set(source, request);
  queued.push(request);
  startQueuedLoads();
  return promise;
}
