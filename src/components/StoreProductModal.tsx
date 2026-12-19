import { peekLidlDetail } from '../lib/productDetailLoading';
import type { UIProduct } from '../lib/productAdapters';
import ProductDetailPresentation from './ProductDetailPresentation';
import { peekCatalogRequest } from '../lib/catalogRequestCache';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Platform, View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { fetchProductPriceChange, productPriceChangeKey, type ProductPriceChange } from '../api/catalog';
import { fetchMirrorDetail, mirrorDetailKey, type MirrorProduct } from '../api/productDetail';
import type { CatalogStore } from '../constants/stores';
import { useThemedStyles } from '../context/ThemeContext';
import { useTranslation } from '../context/LanguageContext';
import { useProfile } from '../context/ProfileContext';
import { useHeaderTopPadding } from '../hooks/useHeaderTopPadding';
import { useReducedMotion } from '../hooks/useReducedMotion';

/** Referencia a un producto de cualquier súper (lo que devuelve la comparativa). */
export interface ProductRef {
  store: CatalogStore;
  id: string;
  preview?: UIProduct;
}

interface Props {
  /** Producto a abrir encima del actual. null = oculto. */
  target: ProductRef | null;
  /** Vuelve al producto anterior (cierra solo este nivel). */
  onClose: () => void;
  /** Pantalla completa, sin borde ni sombra de hoja (cesta). */
  fullScreen?: boolean;
  /** Redondea y recorta las esquinas superiores de la hoja. */
  roundedTop?: boolean;
  /** Etiqueta contextual superpuesta en la imagen principal (p. ej. Novedad). */
  badgeLabel?: string;
  /** Si un resultado del comparador no existe en la zona activa, permite abrir
   *  su ficha desde el catálogo global que originó esa misma comparación. */
  fallbackToGlobalCatalog?: boolean;
}

/** Abre el detalle de un producto de CUALQUIER súper encima del modal actual
 *  (RN Modal → se apila sobre el detalle abierto y al cerrarse se vuelve a él).
 *  Mercadona delega en ProductDetailModal (que ya hace su propio fetch); para los
 *  espejos se carga el producto por id y se pinta su modal correspondiente. */
export default function StoreProductModal({
  target,
  onClose: dismiss,
  fullScreen = false,
  roundedTop = false,
  badgeLabel,
  fallbackToGlobalCatalog = false,
}: Props) {
  const styles = useThemedStyles(themedStyles);
  const reducedMotion = useReducedMotion();
  const { height: windowHeight } = useWindowDimensions();
  const fullScreenTop = useHeaderTopPadding(56);
  const sheetTop = useHeaderTopPadding(56);
  const { t, lang } = useTranslation();
  const { profile } = useProfile();
  const region = profile?.region ?? null;
  const postalCode = profile?.postalCode ?? null;
  const lidlStoreId = profile?.lidlStoreId ?? null;
  const targetStore = target?.store;
  const targetId = target?.id;
  // Keep the content mounted through the Android exit. A native window slide
  // can reveal the list before the content of the dialog has moved out.
  const animateContent = Platform.OS === 'android' && targetStore === 'mercadona' && !reducedMotion;
  const slide = useRef(new Animated.Value(1)).current;
  const closing = useRef(false);
  useEffect(() => {
    if (!animateContent) return;
    return () => {
      slide.stopAnimation();
      slide.setValue(1);
      closing.current = false;
    };
  }, [animateContent, slide, targetId]);
  const onShow = () => {
    if (!animateContent || closing.current) return;
    Animated.timing(slide, { toValue: 0, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  const onClose = () => {
    if (!animateContent) { dismiss(); return; }
    if (closing.current) return;
    closing.current = true;
    Animated.timing(slide, { toValue: 1, duration: 220, easing: Easing.inOut(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished) dismiss(); });
  };
  const [reloadToken, setReloadToken] = useState(0);
  const detailCacheKey = targetStore && targetId
    ? mirrorDetailKey(targetStore, targetId, region, postalCode, lidlStoreId, lang, fallbackToGlobalCatalog)
    : null;
  const requestKey = detailCacheKey && JSON.stringify([detailCacheKey, reloadToken]);
  const [mirrorResult, setMirrorResult] = useState<{ key: string; product: MirrorProduct } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const lidlSnapshot = targetStore === 'lidl'
    ? peekLidlDetail(target?.preview?.lidlDetail, targetId, lidlStoreId) : null;
  const mirror = requestKey && mirrorResult?.key === requestKey
    ? mirrorResult.product
    : (detailCacheKey ? peekCatalogRequest<MirrorProduct>(detailCacheKey) : undefined) ?? lidlSnapshot;
  const loadError = requestKey != null && errorKey === requestKey;
  const changeKey = targetStore && targetId
    ? productPriceChangeKey(targetStore, targetId, postalCode, lidlStoreId) : null;
  const [settledChangeKey, setSettledChangeKey] = useState<string | null>(null);
  const priceReady = changeKey != null && (settledChangeKey === changeKey
    || peekCatalogRequest<ProductPriceChange | null>(changeKey) !== undefined);
  useEffect(() => {
    if (!targetStore || !targetId || !changeKey) return;
    let active = true;
    void fetchProductPriceChange(targetStore, targetId, postalCode, lidlStoreId)
      .catch(() => null)
      .finally(() => { if (active) setSettledChangeKey(changeKey); });
    return () => { active = false; };
  }, [changeKey, targetStore, targetId, postalCode, lidlStoreId]);

  useEffect(() => {
    setErrorKey(null);
    if (!targetStore || !targetId || targetStore === 'mercadona' || !requestKey || !detailCacheKey) return;
    if (lidlSnapshot) { setMirrorResult({ key: requestKey, product: lidlSnapshot }); return; }
    let cancelled = false;
    (async () => {
      try {
        const product = await fetchMirrorDetail(
          detailCacheKey, targetStore, targetId, region, postalCode, lidlStoreId, fallbackToGlobalCatalog,
        );
        if (!cancelled) setMirrorResult({ key: requestKey, product });
      } catch {
        if (!cancelled) setErrorKey(requestKey);
      }
    })();
    return () => { cancelled = true; };
  }, [lidlSnapshot, detailCacheKey, fallbackToGlobalCatalog, requestKey, targetStore, targetId, region, postalCode, lidlStoreId]);

  if (!target) return null;

  // Inset superior de la cabecera del modal interno: a pantalla completa (cesta)
  // despeja la barra de estado/notch como el resto de cabeceras (56 en iOS); en
  // la hoja basta con poco, porque la propia hoja ya arranca bajo el notch.
  const topInset = fullScreen ? fullScreenTop : 16;

  // Los modales se cargan con require() EN render para romper el ciclo de módulos:
  // cada modal importa SimilarProductsSection, que importa este dispatcher.
  let content = null;
  if (target.store === 'mercadona') {
    const ProductDetailModal = require('./ProductDetailModal').default;
    content = <ProductDetailModal productId={target.id} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (loadError) {
    content = (
      <View style={styles.loadState}>
        <View style={[styles.loadHeader, { paddingTop: topInset }]}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            onPress={onClose}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={24} color={colors.ink} />
          </TouchableOpacity>
          <Text style={styles.loadHeaderTitle}>{t('product.detailTitle')}</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.errorState}>
          <Ionicons name="alert-circle-outline" size={44} color={colors.inkFaint} />
          <Text style={styles.errorText}>{t('product.detailLoadError')}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => setReloadToken((current) => current + 1)}
            activeOpacity={0.75}
            style={styles.retryButton}
          >
            <Ionicons name="refresh" size={17} color={colors.white} />
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  } else if (!mirror) {
    // The presentation keeps the loading indicator visible until a detail mounts.
  } else if (target.store === 'esclat') {
    const BonpreuProductModal = require('./BonpreuProductModal').default;
    content = <BonpreuProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'carrefour') {
    const CarrefourProductModal = require('./CarrefourProductModal').default;
    content = <CarrefourProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'consum') {
    const ConsumProductModal = require('./ConsumProductModal').default;
    content = <ConsumProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'dia') {
    const DiaProductModal = require('./DiaProductModal').default;
    content = <DiaProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'sorli') {
    const SorliProductModal = require('./SorliProductModal').default;
    content = <SorliProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'eroski' || target.store === 'caprabo') {
    const TapestryProductModal = require('./TapestryProductModal').default;
    const storeLabel = target.store === 'caprabo' ? 'Caprabo' : 'Eroski';
    content = <TapestryProductModal product={mirror} store={target.store} storeLabel={storeLabel} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'condis') {
    const CondisProductModal = require('./CondisProductModal').default;
    content = <CondisProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'ametller') {
    const AmetllerProductModal = require('./AmetllerProductModal').default;
    content = <AmetllerProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'aldi') {
    const AldiProductModal = require('./AldiProductModal').default;
    content = <AldiProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'lidl') {
    const LidlProductModal = require('./LidlProductModal').default;
    content = <LidlProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'hiperber') {
    const AldiProductModal = require('./AldiProductModal').default;
    content = <AldiProductModal product={mirror} store="hiperber" onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'bm') {
    const AldiProductModal = require('./AldiProductModal').default;
    content = <AldiProductModal product={mirror} store="bm" onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'eljamon') {
    const AldiProductModal = require('./AldiProductModal').default;
    content = <AldiProductModal product={mirror} store="eljamon" onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'gadis') {
    const GadisProductModal = require('./GadisProductModal').default;
    content = <GadisProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'froiz') {
    const AldiProductModal = require('./AldiProductModal').default;
    content = <AldiProductModal product={mirror} store="froiz" onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'ahorramas') {
    const AhorramasProductModal = require('./AhorramasProductModal').default;
    content = <AhorramasProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'hiperdino') {
    const HiperdinoProductModal = require('./HiperdinoProductModal').default;
    content = <HiperdinoProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'alcampo') {
    const AlcampoProductModal = require('./AlcampoProductModal').default;
    content = <AlcampoProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else if (target.store === 'plusfresc') {
    const PlusfrescProductModal = require('./PlusfrescProductModal').default;
    content = <PlusfrescProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  } else {
    const BonareaProductModal = require('./BonareaProductModal').default;
    content = <BonareaProductModal product={mirror} onClose={onClose} topInset={topInset} badgeLabel={badgeLabel} />;
  }

  const loading = <ProductDetailLoading onClose={onClose} topInset={topInset} />;

  const sheetStyle = fullScreen ? styles.sheetFull : [styles.sheet, { top: sheetTop }, roundedTop && styles.roundedSheet];
  return (
    <Modal visible transparent animationType={animateContent || reducedMotion ? 'none' : 'slide'}
      onShow={onShow} onRequestClose={onClose}>
      {/* fullScreen (cesta) cubre toda la pantalla. El detalle anidado conserva
          el formato de hoja y despeja la barra de estado. */}
      <Animated.View style={[sheetStyle, animateContent && { transform: [{ translateY: slide.interpolate({
        inputRange: [0, 1], outputRange: [0, windowHeight],
      }) }] }]}>
        <ProductDetailPresentation key={requestKey} loading={loading} priceReady={priceReady} failed={loadError}>
          {content}
        </ProductDetailPresentation>
      </Animated.View>
    </Modal>
  );
}

const DETAIL_INDICATOR_DELAY_MS = 150;

function ProductDetailLoading({ onClose, topInset }: { onClose: () => void; topInset: number }) {
  const styles = useThemedStyles(themedStyles);
  const { t } = useTranslation();
  const [showIndicator, setShowIndicator] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowIndicator(true), DETAIL_INDICATOR_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.loadState}>
      <View style={[styles.loadHeader, { paddingTop: topInset }]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={styles.closeButton}>
          <Ionicons name="close" size={24} color={colors.ink} />
        </TouchableOpacity>
        <Text style={styles.loadHeaderTitle}>{t('product.detailTitle')}</Text>
        <View style={styles.headerSpacer} />
      </View>
      {showIndicator ? (
        <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : null}
    </View>
  );
}

const themedStyles = () => StyleSheet.create({
  roundedSheet: { borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' },
  sheet: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    // top inline (sheetTop): despeja la barra de estado
    backgroundColor: colors.paper,
    borderTopWidth: 1, borderTopColor: colors.border,
    shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 }, elevation: 12,
  },
  // Pantalla completa (cesta): sin hueco superior ni borde/sombra de hoja.
  sheetFull: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: colors.paper,
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadState: { flex: 1, backgroundColor: colors.paper },
  loadHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 10,
  },
  closeButton: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border,
  },
  loadHeaderTitle: { fontSize: 17, fontFamily: fonts.bold, color: colors.ink },
  headerSpacer: { width: 38, height: 38 },
  errorState: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12,
    paddingHorizontal: 40, paddingBottom: 48,
  },
  errorText: {
    fontSize: 14, lineHeight: 20, fontFamily: fonts.medium,
    color: colors.inkSoft, textAlign: 'center',
  },
  retryButton: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginTop: 4, paddingHorizontal: 18, borderRadius: 16, backgroundColor: colors.accent,
  },
  retryButtonText: { fontSize: 14, fontFamily: fonts.bold, color: colors.white },
});
