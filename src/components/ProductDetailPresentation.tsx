import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

const PhotoReadyContext = createContext<((ready: boolean) => void) | undefined>(undefined);
const NutritionReadyContext = createContext<((ready: boolean) => void) | undefined>(undefined);

export function useDetailPhotoReady(ready: boolean) {
  const markReady = useContext(PhotoReadyContext);
  useLayoutEffect(() => {
    if (ready) markReady?.(true);
  }, [ready, markReady]);
}

export function useDetailNutritionReady(ready: boolean) {
  const setReady = useContext(NutritionReadyContext);
  useLayoutEffect(() => { setReady?.(ready); }, [ready, setReady]);
}

/** Prepare the actual detail while hidden, then reveal that same mounted tree. */
export default function ProductDetailPresentation({
  children, loading, priceReady, failed,
}: {
  children: ReactNode;
  loading: ReactNode;
  priceReady: boolean;
  failed: boolean;
}) {
  const [photoReady, setPhotoReady] = useState(false);
  const [nutritionReady, setNutritionReady] = useState(true);
  const [revealed, setRevealed] = useState(false);
  useLayoutEffect(() => {
    if (photoReady && nutritionReady && priceReady) setRevealed(true);
  }, [photoReady, nutritionReady, priceReady]);
  const visible = revealed || failed;

  return (
    <>
      <View
        style={[StyleSheet.absoluteFill, !visible && styles.hidden]}
        pointerEvents={visible ? 'auto' : 'none'}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      >
        <PhotoReadyContext.Provider value={setPhotoReady}>
          <NutritionReadyContext.Provider value={setNutritionReady}>
            {children}
          </NutritionReadyContext.Provider>
        </PhotoReadyContext.Provider>
      </View>
      {visible ? null : loading}
    </>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
});
