import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ImageStyle, StyleProp } from 'react-native';
import { productImageSource } from '../lib/productImageSource';
import ProductImage from './ProductImage';
import { useDetailPhotoReady } from './ProductDetailPresentation';

const PHOTO_TIMEOUT_MS = 4500;

/** Report readiness after the native view has displayed the photo or settled on its fallback. */
export default function ProductDetailPhoto({
  uri, style, fallback,
}: {
  uri: string | null | undefined;
  style: StyleProp<ImageStyle>;
  fallback: ReactNode;
}) {
  const hasImage = !!uri && !!productImageSource(uri);
  const [status, setStatus] = useState<'loading' | 'settled' | 'timedOut'>('loading');
  useDetailPhotoReady(!hasImage || status !== 'loading');
  const markSettled = useCallback(() => {
    setStatus((current) => current === 'loading' ? 'settled' : current);
  }, []);

  useEffect(() => {
    if (!hasImage || status !== 'loading') return;
    const timeout = setTimeout(() => {
      setStatus((current) => current === 'loading' ? 'timedOut' : current);
    }, PHOTO_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [hasImage, status]);

  if (!uri || !hasImage || status === 'timedOut') return fallback;
  return <ProductImage uri={uri} style={style} fallback={fallback} onSettled={markSettled} />;
}
