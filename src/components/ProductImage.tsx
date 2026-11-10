import { productImageSource } from '../lib/productImageSource';
import { loadProductThumbnail, peekProductThumbnail, usesDecodedProductThumbnails } from '../lib/productThumbnailCache';
import { useCallback, useEffect, useState } from 'react';
import { Image, type ImageRef } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';


/**
 * Imagen de producto con caché en memoria+disco (expo-image). Sustituye al
 * <Image> de react-native, que apenas cachea en disco y obliga a re-descargar
 * cada miniatura al reentrar en una subcategoría (la causa del "tarda en cargar
 * las imágenes"). Las miniaturas dejan ver la superficie de la tarjeta durante
 * la carga y detrás de la foto. El icono aparece si falta la foto o falla la
 * descarga. Dia pide la variante CDN pequeña en lista/cuadrícula; su ficha
 * conserva el original. Lidl comparte su variante publicada de 384 px.
 * Android e iOS entregan la URL directamente a la vista y usan su caché
 * nativa. En web se reutilizan referencias decodificadas. La ficha conserva
 * su fuente habitual.
 */
export default function ProductImage({
  uri,
  style,
  fallback,
  transparentBackground = false,
  thumbnail = false,
  onSettled,
}: {
  uri: string;
  style: StyleProp<ImageStyle>;
  fallback?: ReactNode;
  transparentBackground?: boolean;
  /** Miniatura de listado; la ficha y el visor conservan la foto original. */
  thumbnail?: boolean;
  /** Fires once the native image is displayed or every source has failed. */
  onSettled?: () => void;
}) {
  const optimizedUri = productImageSource(uri, thumbnail);
  const [failure, setFailure] = useState<{ request: string; source: string } | null>(null);
  const failedSource = failure?.request === optimizedUri ? failure.source : null;
  const source = failedSource === optimizedUri ? uri : optimizedUri;
  const failed = !source || failedSource === uri;

  const useDecoded = thumbnail && usesDecodedProductThumbnails;
  const thumbnailSource = useDecoded && !failed ? source : null;
  const [decoded, setDecoded] = useState<{ source: string; image: ImageRef } | null>(null);
  const decodedImage = thumbnailSource
    ? decoded?.source === thumbnailSource ? decoded.image : peekProductThumbnail(thumbnailSource)
    : undefined;

  const handleError = useCallback(() => {
    setFailure({ request: optimizedUri, source });
    if (source === uri) onSettled?.();
  }, [optimizedUri, source, uri, onSettled]);

  useEffect(() => {
    if (!thumbnailSource) return;
    let active = true;
    void loadProductThumbnail(thumbnailSource, () => active).then(
      (image) => { if (active) setDecoded({ source: thumbnailSource, image }); },
      () => { if (active) handleError(); },
    );
    return () => { active = false; };
  }, [thumbnailSource, handleError]);

  const imageSource = useDecoded ? decodedImage : source;
  return (
    <View style={[styles.frame, style as StyleProp<ViewStyle>]}>
      {(failed || !thumbnail) && (
        <View style={[styles.placeholder, transparentBackground && styles.transparent]} pointerEvents="none">
          {failed ? (fallback ?? (
            <Ionicons name="basket-outline" size={20} color="rgba(105,96,88,0.38)" />
          )) : null}
        </View>
      )}
      {!!imageSource && !failed && (
        <Image
          key={thumbnailSource ?? undefined}
          source={imageSource}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={0}
          recyclingKey={useDecoded ? undefined : source}
          onDisplay={onSettled}
          onError={handleError}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: 'transparent' },
  frame: { overflow: 'hidden' },
  placeholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(150,132,114,0.10)',
  },
});
