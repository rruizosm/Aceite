import Reanimated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTabBarScrollOffsetStyle } from '../hooks/useTabBarScroll';
import { PagerNativeFlatList as FlatList, PagerNativeRecyclingList } from './bottom-tabs-pager/PagerNativeScroll';
import { prepareProductImages } from '../lib/prefetchProductImages';
import { prefetchProductDetails } from '../lib/prefetchProductDetails';
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PagerGestureContext } from './bottom-tabs-pager/PagerGestureContext';
import {
  View, Text, TouchableOpacity, Pressable, StyleSheet, ActivityIndicator, Alert, Image, Platform, useWindowDimensions, type StyleProp, type ViewStyle,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { useCart } from '../context/CartContext';
import { useToast } from '../context/ToastContext';
import { useFavorites } from '../context/FavoritesContext';
import { useCatalogStore } from '../context/CatalogStoreContext';
import { useProfile } from '../context/ProfileContext';
import { useThemedStyles } from '../context/ThemeContext';
import { useTranslation } from '../context/LanguageContext';
import { useTabBarBottomPadding } from '../hooks/useTabBarBottomPadding';
import type { UIProduct } from '../lib/productAdapters';
import { CATALOG_STORES } from '../constants/stores';
import { compareByName, sortByName, sortByRelevance } from '../lib/sort';
import { limitsApply } from '../constants/limits';
import CategoryProductToolbar, { type CategoryProductSort } from './CategoryProductToolbar';
import QuantityStepper from './QuantityStepper';
import ProductImage from './ProductImage';
import ViewModeToggle, { type ViewMode } from './ViewModeToggle';
import ProductGridCard from './ProductGridCard';
import ProductSelectionIndicator from './ProductSelectionIndicator';
import StoreProductModal, { type ProductRef } from './StoreProductModal';
import ActiveCartIcon from './ActiveCartIcon';
import GlassSurface from './GlassSurface';

const FAVORITE_ACTION_WIDTH = 74;
const FAVORITE_THRESHOLD = 48;
const FAVORITE_VELOCITY_PROJECTION = 0.05;
const swipeStyles = StyleSheet.create({ clip: { overflow: 'hidden' } });

function FavoriteSwipeable({ item, onFavorite, style, action, children }: {
  item: UIProduct;
  onFavorite: (item: UIProduct) => void;
  style?: StyleProp<ViewStyle>;
  action: ReactNode;
  children: ReactNode;
}) {
  const pagerGesture = useContext(PagerGestureContext);
  const productKey = quantityKey(item);
  const currentProductKey = useRef<string | null>(productKey);
  const translation = useSharedValue(0);
  const dragProductKey = useSharedValue<string | null>(null);
  // FlashList puede reutilizar la fila mientras el gesto o su callback siguen pendientes.
  useLayoutEffect(() => {
    currentProductKey.current = productKey;
    dragProductKey.set(null);
    translation.set(0);
    return () => { currentProductKey.current = null; };
  }, [dragProductKey, productKey, translation]);
  const commit = useCallback(() => {
    if (currentProductKey.current === productKey) onFavorite(item);
  }, [item, onFavorite, productKey]);
  const gesture = useMemo(() => {
    // La fila reclama el gesto hacia la derecha. Hacia la izquierda cede al
    // paginador, y en vertical al scroll de la lista.
    const pan = Gesture.Pan().activeOffsetX(10).failOffsetX(-10).failOffsetY([-12, 12]).maxPointers(1)
      .onStart(() => {
        cancelAnimation(translation);
        dragProductKey.set(productKey);
      })
      .onUpdate(event => {
        if (dragProductKey.get() === productKey) {
          translation.set(Math.min(FAVORITE_ACTION_WIDTH, Math.max(0, event.translationX)));
        }
      })
      .onFinalize((event, success) => {
        if (dragProductKey.get() !== productKey) return;
        dragProductKey.set(null);
        translation.set(withTiming(0, { duration: 180 }));
        const projectedDistance = event.translationX + event.velocityX * FAVORITE_VELOCITY_PROJECTION;
        if (success && event.translationX > 0 && projectedDistance > FAVORITE_THRESHOLD) {
          scheduleOnRN(commit);
        }
      });
    if (pagerGesture) pan.blocksExternalGesture(pagerGesture);
    return pan;
  }, [commit, dragProductKey, pagerGesture, productKey, translation]);
  const rowMotion = useAnimatedStyle(() => ({ transform: [{ translateX: translation.get() }] }));
  return <GestureDetector gesture={gesture}>
    <View style={[style, swipeStyles.clip]} collapsable={false}>
      {action}
      <Reanimated.View style={rowMotion}>{children}</Reanimated.View>
    </View>
  </GestureDetector>;
}

const GRID_GAP = 8;
const DETAIL_VIEWABILITY = { itemVisiblePercentThreshold: 60 };
const INITIAL_IMAGE_PREPARE_TIMEOUT_MS = 1200;
const RECYCLING_SCROLL_POSITION = { disabled: true };
const quantityKey = (product: UIProduct) => `${product.store}:${product.id}`;
// Las etiquetas de oferta y los cambios de precio alteran la composición de
// la fila. Reutilizar celdas de la misma clase evita cambiar esa estructura.
const productCellType = (product: UIProduct) => `${product.offerTag ? 'offer' : 'product'}:${product.priceChange ? 'change' : 'price'}`;

function ProductSeparator() {
  return <View style={{ height: 8 }} />;
}

// Misma normalización que la búsqueda del catálogo (NFD + quitar diacríticos +
// minúsculas) para que el filtro local sea insensible a acentos y mayúsculas.
const stripAccents = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const compareCategoryProducts = (sort: Exclude<CategoryProductSort, 'relevance'>) =>
  (a: UIProduct, b: UIProduct): number => {
    const field = sort.startsWith('pricePerUnit') ? 'pricePerUnit' : 'unitPrice';
    const aPrice = a[field];
    const bPrice = b[field];
    const aValid = typeof aPrice === 'number' && Number.isFinite(aPrice);
    const bValid = typeof bPrice === 'number' && Number.isFinite(bPrice);
    if (aValid !== bValid) return aValid ? -1 : 1;
    if (aValid && bValid && aPrice !== bPrice) {
      return (aPrice! - bPrice!) * (sort.endsWith('Desc') ? -1 : 1);
    }
    return compareByName(a.name, b.name) || a.id.localeCompare(b.id);
  };

/** Selección para otro formulario; no modifica la cesta ni los favoritos. */
export interface ProductSelection {
  onSelect: (product: UIProduct) => void;
  canSelect?: (product: UIProduct) => boolean;
  selectedKeys: ReadonlySet<string>;
  allowDeselect?: boolean;
  accessibilityLabel: (product: UIProduct) => string;
  bottomInset: number;
  /** Glass add control with press feedback, used by the pantry picker. */
  actionAppearance?: 'glass';
}

export const ProductSelectionContext = createContext<ProductSelection | undefined>(undefined);

interface Props {
  /** Una lista conservada bajo otra pestaña no pagina ni controla la navegación. */
  active?: boolean;
  /** Productos ya normalizados (de cualquier súper, mezclables). */
  products: UIProduct[];
  loading?: boolean;
  error?: boolean;
  emptyText?: string;
  errorText?: string;
  /** Emoji de la categoría (placeholder de imagen + categoría al añadir al carrito). */
  emoji?: string;
  /** Muestra los controles de Catálogo para subcategorías: búsqueda local,
   *  orden por precio y selector de vista. */
  searchable?: boolean;
  /** Coincidencias ES/CA del espejo Mercadona; si se omite, se usa el nombre visible. */
  glutenFreeProductIds?: ReadonlySet<string>;
  /** Texto de búsqueda EXTERNO (catálogo): el padre busca en el servidor y pasa
   *  aquí la consulta para que los resultados (ya filtrados) se ordenen por
   *  RELEVANCIA respecto a ella en vez de alfabéticamente. La búsqueda interna
   *  (`searchable`) usa su propio texto. Sin consulta, el orden es alfabético. */
  searchQuery?: string;
  /** Oculta el toolbar interno (buscador + toggle). Úsalo cuando el padre ya
   *  renderiza su propia fila de búsqueda/cambio de vista (p. ej. el catálogo,
   *  cuya barra de búsqueda consulta al servidor y debe vivir fuera). */
  hideToolbar?: boolean;
  /** View mode controlado desde el padre (junto con onViewModeChange). Si se
   *  omite, el componente gestiona su propio estado interno. */
  viewMode?: ViewMode;
  onViewModeChange?: (m: ViewMode) => void;
  /** Paginación LOCAL: si se define, la lista (ya cargada en memoria, p. ej.
   *  favoritos) se pinta de `pageSize` en `pageSize`, revelando más al llegar al
   *  final, sin tocar red. El filtro de búsqueda se aplica antes de la ventana. */
  pageSize?: number;
  /** Paginación SERVER: se llama al llegar al final para que el padre cargue la
   *  siguiente página (catálogo). `loadingMore` pinta el spinner de pie. */
  onEndReached?: () => void;
  loadingMore?: boolean;
  /** Muestra las tarjetas en cuanto llegan los datos, sin esperar la precarga
   * inicial de imágenes (útil en listados que se cargan por páginas). */
  waitForInitialImages?: boolean;
  /** Mantiene el orden en que llegan los `products` (p. ej. cambios de precio
   *  ordenados por % en el servidor, o las novedades curadas de Mercadona) en
   *  vez de reordenar alfabéticamente/por relevancia. El buscador interno
   *  sigue filtrando, solo se omite la reordenación. */
  keepOrder?: boolean;
  /** Altura del chrome flotante de cristal de la pantalla (F3, solo glass):
   *  se suma al paddingTop del CONTENIDO scrolleable —la lista arranca bajo el
   *  chrome y al hacer scroll se refracta tras él— y desplaza los estados de
   *  carga/error en la misma medida. Úsalo junto con `hideToolbar`: el toolbar
   *  interno va en flujo y quedaría oculto debajo del cristal. 0 = como hoy. */
  topInset?: number;
  /** Redondea las tarjetas de lista y cuadrícula en superficies principales. */
  roundedCards?: boolean;
  /** Etiqueta común que se muestra en todas las tarjetas de esta vista. */
  badgeLabel?: string;
  /** Permite al padre reaccionar al inicio del desplazamiento de productos. */
  onScrollBeginDrag?: () => void;
  showStoreLogo?: boolean;
  selection?: ProductSelection;
  compactSelection?: boolean;
}

interface ProductCellProps {
  item: UIProduct;
  grid: boolean;
  cardWidth: number;
  qty: number;
  active: boolean;
  fav: boolean;
  emoji?: string;
  roundedCards: boolean;
  compactSelection: boolean;
  badgeLabel?: string;
  showStoreLogo: boolean;
  selection?: ProductSelection;
  onOpen: (item: UIProduct) => void;
  onIncrement: (item: UIProduct) => void;
  onDecrement: (item: UIProduct) => void;
  onFavorite: (item: UIProduct) => void;
}

// La paginación y los cambios de cantidad no reconstruyen las imágenes,
// gestos y superficies de las celdas cuyos datos siguen iguales.
const StoreProductCell = memo(function StoreProductCell({
  item, grid, cardWidth, qty, active, fav, emoji, roundedCards, compactSelection,
  badgeLabel, showStoreLogo, selection, onOpen, onIncrement, onDecrement, onFavorite,
}: ProductCellProps) {
  const styles = useThemedStyles(themedStyles);
  const priceChange = item.promotionPreviousPrice != null ? {
    prevLabel: `${item.promotionPreviousPrice.toFixed(2).replace('.', ',')} €`,
    direction: 'down' as const, pctLabel: '',
  } : item.priceChange;
  if (grid) return (
    <ProductGridCard
      width={cardWidth}
      uri={item.imageUrl}
      name={item.name}
      price={item.priceLabel}
      metaLabel={compactSelection ? item.metaLabel : item.priceEventLabel}
      priceChange={priceChange ? {
        prevLabel: priceChange.prevLabel,
        direction: priceChange.direction,
      } : null}
      emoji={emoji}
      rounded={roundedCards}
      badgeLabel={badgeLabel}
      offerTag={item.offerTag}
      storeLogo={showStoreLogo ? CATALOG_STORES.find((store) => store.key === item.store)?.icon : null}
      onPress={() => selection ? selection.onSelect(item) : onOpen(item)}
      selectionState={selection ? active ? 'selected' : 'available' : undefined}
      selectionActionAppearance={selection?.actionAppearance}
      selectionAllowDeselect={selection?.allowDeselect}
      accessibilityLabel={selection?.accessibilityLabel(item)}
    />
  );
  const stepper = (pressed: boolean) => selection?.actionAppearance === 'glass' ? (
    <ProductSelectionIndicator pressed={pressed} selected={active} />
  ) : selection ? (
    <View style={styles.selectionButton}>
      <Ionicons name={active ? 'checkmark' : 'add'} size={22} color={colors.accent} />
    </View>
  ) : (
    <QuantityStepper
      vertical
      value={qty}
      onIncrement={() => onIncrement(item)}
      onDecrement={() => onDecrement(item)}
    />
  );
  const rowStyle = [styles.row, compactSelection && styles.rowCompact, roundedCards && styles.rowRounded, active && styles.rowActive];
  const row = (pressed = false) => {
    const content = <>
        {!selection && fav && <View style={styles.favBar} />}
        {showStoreLogo && (
          <View style={styles.storeLogoBadge} pointerEvents="none">
            <Image
              source={CATALOG_STORES.find((store) => store.key === item.store)?.icon ?? undefined}
              style={styles.storeLogo}
              resizeMode="contain"
            />
          </View>
        )}
        <TouchableOpacity disabled={!!selection} activeOpacity={0.7} onPress={() => onOpen(item)}>
          {item.imageUrl ? (
            <ProductImage thumbnail uri={item.imageUrl} style={[styles.thumb, compactSelection && styles.thumbCompact]} />
          ) : (
            <View style={[styles.thumb, compactSelection && styles.thumbCompact, styles.thumbPlaceholder]}>
              {emoji ? <Text style={{ fontSize: 22 }}>{emoji}</Text> : <Ionicons name="image-outline" size={22} color={colors.inkFaint} />}
            </View>
          )}
        </TouchableOpacity>
        <View style={styles.info}>
          {badgeLabel ? (
            <View style={styles.newTag}>
              <Text style={styles.newTagText}>{badgeLabel}</Text>
            </View>
          ) : null}
          {/* Tipo de oferta resaltado en rojo, ARRIBA del nombre (Ofertas). */}
          {item.offerTag ? (
            <View style={styles.offerTag}>
              <Ionicons name="pricetag" size={10} color={colors.white} />
              <Text style={styles.offerTagText} numberOfLines={1}>{item.offerTag}</Text>
            </View>
          ) : null}
          <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
          {/* Precio destacado y, debajo, una línea gris "tamaño · €/unidad". La
              2ª línea dispone de todo el ancho, así que nada se trunca (a
              diferencia de tres columnas peleando por el hueco bajo el nombre).
              Con priceChange (Cambios de precios) la línea de precio pasa a
              "anterior tachado · actual en verde/rojo · (%)". */}
          {!compactSelection && priceChange ? (
            <View style={styles.changeRow}>
              <Text style={styles.changePrev}>{priceChange.prevLabel}</Text>
              <Text style={[styles.changePrice, { color: priceChange.direction === 'down' ? colors.ok : colors.red }]}>
                {item.priceLabel}
              </Text>
              {priceChange.pctLabel ? <Text style={[styles.changePct, { color: priceChange.direction === 'down' ? colors.ok : colors.red }]}>
                ({priceChange.pctLabel})
              </Text> : null}
            </View>
          ) : !compactSelection && item.priceLabel ? <Text style={styles.price}>{item.priceLabel}</Text> : null}
          {!compactSelection && !!item.priceEventLabel && (
            <Text style={styles.sub}>{item.priceEventLabel}</Text>
          )}
          {(item.metaLabel || (!compactSelection && item.pricePerUnitLabel)) ? (
            <Text style={styles.sub} numberOfLines={1}>
              {[item.metaLabel, !compactSelection && item.pricePerUnitLabel].filter(Boolean).join('  ·  ')}
            </Text>
          ) : null}
        </View>
        {stepper(pressed)}
      </>;
    // El contenido es opaco: un efecto de cristal por fila añade composición
    // nativa durante todo el scroll, incluso cuando React no vuelve a renderizar.
    return <View style={rowStyle}>{content}</View>;
  };
  if (selection?.actionAppearance === 'glass') {
    return <Pressable onPress={() => selection.onSelect(item)} disabled={active && !selection.allowDeselect}
      accessibilityRole="button" accessibilityLabel={selection.accessibilityLabel(item)}
      accessibilityState={{ selected: active, disabled: active && !selection.allowDeselect }}>
      {({ pressed }) => row(pressed)}
    </Pressable>;
  }
  if (selection) {
    return (
      <TouchableOpacity
        onPress={() => selection.onSelect(item)}
        disabled={active && !selection.allowDeselect}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={selection.accessibilityLabel(item)}
        accessibilityState={{ selected: active, disabled: active && !selection.allowDeselect }}
      >
        {row()}
      </TouchableOpacity>
    );
  }
  return (
    <FavoriteSwipeable item={item} style={roundedCards ? styles.swipeRounded : undefined} onFavorite={onFavorite}
      action={<View style={styles.swipeAction} pointerEvents="none" accessible={false}>
        <Ionicons name="star" size={22} color={colors.white} />
      </View>}>
      {row()}
    </FavoriteSwipeable>
  );
});

/** Lista de productos reutilizable (subcategorías y búsqueda): imagen, stepper +
 *  barra "Añadir", swipe→favorito (consciente del súper) y toggle lista/cuadrícula.
 *  El detalle se delega en StoreProductModal, que abre el modal correcto por súper. */
export default function StoreProductList({
  products, loading = false, error = false, active = true,
  emptyText, errorText,
  emoji, searchable = false, glutenFreeProductIds, searchQuery,
  hideToolbar = false, viewMode: viewModeProp, onViewModeChange,
  pageSize, onEndReached, loadingMore = false, waitForInitialImages = true, keepOrder = false,
  topInset = 0, roundedCards = false, badgeLabel, onScrollBeginDrag,
  showStoreLogo = false, selection: selectionProp, compactSelection = false,
}: Props) {
  const inheritedSelection = useContext(ProductSelectionContext);
  const selection = selectionProp ?? inheritedSelection;
  const canSelect = selection?.canSelect;
  const styles = useThemedStyles(themedStyles);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Se recalcula en rotación, Split View y ventanas Android redimensionables.
  // En pantallas amplias aumenta columnas para evitar tarjetas desproporcionadas.
  const gridColumns = windowWidth >= 840 ? 5 : windowWidth >= 600 ? 4 : 3;
  const cardWidth = (
    windowWidth - 32 - GRID_GAP * (gridColumns - 1)
  ) / gridColumns;
  // Con tab bar de cristal: eleva la barra "Añadir" (cartBar) por encima del
  // cristal y agranda el paddingBottom de lista/cuadrícula en la misma medida.
  const tabBarOffset = useTabBarBottomPadding(0);
  const tabBarOffsetStyle = useTabBarScrollOffsetStyle();
  const bottomPad = selection ? selection.bottomInset + 24 : 110 + tabBarOffset;
  const { t, lang } = useTranslation();
  const { glutenOnly, setGlutenOnly } = useCatalogStore();
  const { isPremium, profile, loading: profileLoading } = useProfile();
  const unitPriceSortLocked = !profileLoading && limitsApply(isPremium);
  const emptyLabel = emptyText ?? t('product.emptyDefault');
  const errorLabel = errorText ?? t('product.errorDefault');
  const { activeCart, addToActiveCart } = useCart();
  const toast = useToast();
  const { products: favList, toggleProductFavorite } = useFavorites();
  const favoriteKeys = useMemo(() => new Set(favList.map(p => `${p.store}:${p.refId}`)), [favList]);
  // clearOnUnmount: al desmontarse la lista (p. ej. el catálogo cambia a su
  // spinner de carga y NO monta StoreProductList) se quita el ancla, para que el
  // spotlight/chevron no queden en la posición del producto de la lista anterior.

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState(false);
  // View mode: controlado por el padre si pasa viewMode/onViewModeChange (catálogo),
  // o estado interno propio en el resto de pantallas.
  const [internalViewMode, setInternalViewMode] = useState<ViewMode>('list');
  const viewMode = viewModeProp ?? internalViewMode;
  const setViewMode = onViewModeChange ?? setInternalViewMode;
  const [detail, setDetail] = useState<ProductRef | null>(null);
  const [query, setQuery] = useState('');
  const [browseSort, setBrowseSort] = useState<CategoryProductSort>('priceAsc');
  const [searchSort, setSearchSort] = useState<CategoryProductSort>('relevance');
  const categorySort = query.trim().length >= 2 ? searchSort : browseSort;
  const localGlutenFreeProductIds = useMemo(
    () => searchable && !glutenFreeProductIds
      ? new Set(products.filter((p) => p.glutenFreeByTag || /(?:sin|sense) gluten/i.test(p.name)).map((p) => p.id))
      : undefined,
    [products, searchable, glutenFreeProductIds],
  );
  const matchingGlutenFreeProductIds = glutenFreeProductIds ?? localGlutenFreeProductIds;

  useEffect(() => {
    if (!unitPriceSortLocked) return;
    if (browseSort.startsWith('pricePerUnit')) setBrowseSort('priceAsc');
    if (searchSort.startsWith('pricePerUnit')) setSearchSort('relevance');
  }, [browseSort, searchSort, unitPriceSortLocked]);

  // Filtro local por nombre: exige que todas las palabras (≥2 letras) aparezcan,
  // en cualquier orden, igual que la búsqueda del catálogo. Filtra solo lo que se
  // pinta: las cantidades y el contador del carrito siguen sobre `products` para
  // no perder selecciones cuando la búsqueda oculta filas.
  const shown = useMemo(() => {
    // Filtro local SOLO del buscador interno (subcategorías/favoritos); el catálogo
    // ya filtra en el servidor, así que ahí `query` está vacío y no recorta nada.
    const words = stripAccents(query).trim().split(/\s+/).filter((w) => w.length >= 2);
    const selectable = canSelect ? products.filter(canSelect) : products;
    const matchingNames = words.length === 0
      ? selectable
      : selectable.filter((p) => {
          const name = stripAccents(p.name);
          return words.every((w) => name.includes(w));
        });
    const filtered = glutenOnly && matchingGlutenFreeProductIds
      ? matchingNames.filter((p) => matchingGlutenFreeProductIds.has(p.id))
      : matchingNames;
    // keepOrder: el padre ya trae los productos en un orden con significado
    // (p. ej. cambios de precio por %) → se respeta tal cual.
    if (keepOrder) return filtered;
    if (searchable) {
      return categorySort === 'relevance'
        ? sortByRelevance(filtered, (p) => p.name, query)
        : [...filtered].sort(compareCategoryProducts(categorySort));
    }
    // Con una consulta externa activa se ordena por relevancia; en los demás
    // usos sin controles de catálogo se conserva el orden alfabético anterior.
    const rankQuery = (searchQuery ?? query).trim();
    return rankQuery.length >= 2
      ? sortByRelevance(filtered, (p) => p.name, rankQuery)
      : sortByName(filtered, (p) => p.name);
  }, [products, canSelect, query, searchQuery, keepOrder, searchable, categorySort, glutenOnly, matchingGlutenFreeProductIds]);

  // La precarga anterior arrancaba después del primer render de FlatList: durante
  // ese frame se veían los placeholders y, acto seguido, las fotos. Esperamos al
  // primer bloque visible (con un límite corto para no bloquear una red lenta) y
  // solo entonces montamos las celdas. Tras esa primera apertura, filtros y páginas
  // posteriores no vuelven a ocultar la lista.
  const firstImageBatchKey = useMemo(() => JSON.stringify(
    shown.slice(0, viewMode === 'grid' ? gridColumns * 3 : 8).map((p) => p.imageUrl),
  ), [gridColumns, shown, viewMode]);
  const hasProductsToPrepare = shown.length > 0;
  const [initialImagesReady, setInitialImagesReady] = useState(false);
  useEffect(() => {
    if (!waitForInitialImages || initialImagesReady || loading || error || !hasProductsToPrepare) return undefined;

    const firstImageUris = JSON.parse(firstImageBatchKey) as (string | null)[];
    if (!firstImageUris.some(Boolean)) {
      setInitialImagesReady(true);
      return undefined;
    }

    let active = true;
    const preparation = prepareProductImages(firstImageUris);
    const revealProducts = () => {
      if (active) setInitialImagesReady(true);
    };
    const timeout = setTimeout(revealProducts, INITIAL_IMAGE_PREPARE_TIMEOUT_MS);
    void preparation.ready.then(revealProducts);

    return () => {
      active = false;
      clearTimeout(timeout);
      preparation.cancel();
    };
  }, [error, firstImageBatchKey, hasProductsToPrepare, initialImagesReady, loading, waitForInitialImages]);
  const awaitingInitialImages = waitForInitialImages && !loading && !error && hasProductsToPrepare && !initialImagesReady;

  // Ventana local (paginación de favoritos): se pinta solo lo revelado y crece
  // de `pageSize` en `pageSize` al hacer scroll. Sin `pageSize`, se pinta todo
  // (el catálogo pagina en el padre vía onEndReached). Se reinicia al cambiar la
  // búsqueda o el conjunto de productos (p. ej. cambio de súper en favoritos).
  const [visibleCount, setVisibleCount] = useState(pageSize ?? Infinity);
  useEffect(() => {
    if (pageSize != null) setVisibleCount(pageSize);
  }, [pageSize, query, searchQuery, products, glutenOnly]);
  const visible = useMemo(() => pageSize != null ? shown.slice(0, visibleCount) : shown, [pageSize, shown, visibleCount]);
  const [viewableProducts, setViewableProducts] = useState<UIProduct[]>([]);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { item: UIProduct }[] }) => {
    setViewableProducts(viewableItems.map(({ item }) => item));
  }, []);
  const region = profile?.region ?? null;
  const postalCode = profile?.postalCode ?? null;
  const lidlStoreId = profile?.lidlStoreId ?? null;
  useEffect(() => {
    if (!active || selection || detail || loading || error || profileLoading) return;
    // Before the list mounts, its first rows can warm up alongside their thumbnails.
    const current = awaitingInitialImages ? visible : viewableProducts.filter((item) => visible.includes(item));
    if (current.length) return prefetchProductDetails(current, region, postalCode, lidlStoreId, lang);
  }, [active, selection, detail, loading, error, profileLoading, awaitingInitialImages,
    viewableProducts, visible, region, postalCode, lidlStoreId, lang]);

  const handleEndReached = () => {
    if (!active || loading || loadingMore) return;
    if (pageSize != null && visibleCount < shown.length) {
      setVisibleCount((c) => c + pageSize); // revela más de lo ya cargado
    } else {
      onEndReached?.();                       // pide más al padre (catálogo)
    }
  };

  const listFooter = loadingMore
    ? <ActivityIndicator size="small" color={colors.accent} style={{ marginVertical: 16 }} />
    : null;

  const increment = useCallback((product: UIProduct) => {
    const key = quantityKey(product);
    setQuantities((p) => ({ ...p, [key]: (p[key] ?? 0) + 1 }));
  }, []);
  const decrement = useCallback((product: UIProduct) => {
    const key = quantityKey(product);
    setQuantities((p) => ({ ...p, [key]: Math.max(0, (p[key] ?? 0) - 1) }));
  }, []);
  const openDetail = useCallback((item: UIProduct) => {
    setDetail({ store: item.store, id: item.id, preview: item });
  }, []);
  // Suma solo sobre los productos visibles: en la búsqueda el componente persiste
  // entre consultas, así que ignoramos cantidades stale de resultados anteriores.
  const cartCount = products.reduce((n, p) => n + (quantities[quantityKey(p)] ?? 0), 0);

  const handleAddToCart = async () => {
    if (!activeCart) {
      Alert.alert(t('product.noCartTitle'), t('product.noCartMsg'));
      return;
    }
    const items = products
      .filter((p) => (quantities[quantityKey(p)] ?? 0) > 0)
      .map((p) => ({
        storeKey: p.store,
        productName: p.name,
        quantity: quantities[quantityKey(p)],
        unit: 'ud',
        categoryEmoji: emoji ?? null,
        categoryName: p.categoryName,
        mercadonaProductId: p.store === 'mercadona' ? p.id : null,
        // Id del producto en su súper, para abrir su ficha desde la cesta.
        storeProductId: p.id,
        unitPrice: p.unitPrice,
        imageUrl: p.imageUrl,
      }));
    if (items.length === 0) return;
    setAdding(true);
    try {
      const count = items.reduce((a, b) => a + b.quantity, 0);
      await addToActiveCart(items);
      setQuantities({});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast.show(t(count === 1 ? 'product.addedOne' : 'product.addedMany', { n: count, group: activeCart.groupName }));
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      toast.show(t('product.addError'), 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleSwipeFav = useCallback(async (p: UIProduct) => {
    try {
      const added = await toggleProductFavorite({
        store: p.store,
        refId: p.id,
        name: p.name,
        imageUrl: p.imageUrl,
        price: p.unitPrice != null ? String(p.unitPrice) : null,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast.show(added ? t('product.favAdded') : t('product.favRemoved'));
    } catch {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      toast.show(t('product.favError'), 'error');
    }
  }, [toggleProductFavorite, toast, t]);

  const renderProduct = useCallback(({ item }: { item: UIProduct }) => {
    const qty = quantities[quantityKey(item)] ?? 0;
    return <StoreProductCell item={item} grid={viewMode === 'grid'} cardWidth={cardWidth}
      qty={qty} active={selection ? selection.selectedKeys.has(quantityKey(item)) : qty > 0}
      fav={favoriteKeys.has(quantityKey(item))} emoji={emoji} roundedCards={roundedCards}
      compactSelection={compactSelection} badgeLabel={badgeLabel} showStoreLogo={showStoreLogo}
      selection={selection} onOpen={openDetail} onIncrement={increment} onDecrement={decrement}
      onFavorite={handleSwipeFav} />;
  }, [quantities, selection, viewMode, cardWidth, favoriteKeys, emoji, roundedCards,
    compactSelection, badgeLabel, showStoreLogo, openDetail, increment, decrement, handleSwipeFav]);

  const emptyNode = (
    <View style={styles.center}>
      <Text style={styles.emptyText}>
        {query.trim().length > 0
          ? t('product.noSearchResults', { query: query.trim() })
          : glutenOnly && matchingGlutenFreeProductIds ? t('catalog.noResults') : emptyLabel}
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {!hideToolbar && (
        searchable
          ? <CategoryProductToolbar
              query={query} onQueryChange={setQuery}
              sort={categorySort}
              onSortChange={(sort) => query.trim().length >= 2 ? setSearchSort(sort) : setBrowseSort(sort)}
              viewMode={viewMode} onViewModeChange={setViewMode}
              unitPriceSortLocked={unitPriceSortLocked} profileLoading={profileLoading}
              glutenOnly={glutenOnly}
              onGlutenOnlyChange={setGlutenOnly}
            />
          : <View style={styles.toolbar}><ViewModeToggle value={viewMode} onChange={setViewMode} /></View>
      )}

      {loading || awaitingInitialImages ? (
        <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + topInset }} />
      ) : error ? (
        <View style={[styles.center, topInset > 0 && { marginTop: topInset }]}><Text style={styles.emptyText}>{errorLabel}</Text></View>
      ) : viewMode === 'grid' ? (
        <FlatList tabBarScroll={active && !selection} scrollEnabled={active}
          key={`grid-${gridColumns}`}
          data={visible}
          keyExtractor={(item) => `${item.store}:${item.id}`}
          numColumns={gridColumns}
          renderItem={renderProduct}
          extraData={favList}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={[styles.gridContent, { paddingBottom: bottomPad, paddingTop: 4 + topInset }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // El cambio de numColumns obliga a FlatList a reconstruir la lista.
          // Repartir el trabajo en lotes pequeños; siete pantallas mantienen
          // margen para flings rápidos sin montar el catálogo entero.
          // iOS conserva las vistas de la ventana virtualizada para evitar
          // huecos/reinserciones durante la inercia de vuelta hacia arriba.
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={gridColumns * 3}
          maxToRenderPerBatch={gridColumns * 2}
          updateCellsBatchingPeriod={24}
          windowSize={7}
          onScrollBeginDrag={active ? onScrollBeginDrag : undefined}
          viewabilityConfig={DETAIL_VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          ListFooterComponent={listFooter ?? undefined}
          ListEmptyComponent={emptyNode}
        />
      ) : (
        <PagerNativeRecyclingList tabBarScroll={active && !selection} scrollEnabled={active}
          key="list"
          data={visible}
          keyExtractor={(item) => `${item.store}:${item.id}`}
          getItemType={productCellType}
          renderItem={renderProduct}
          extraData={favList}
          contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + topInset }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // El catálogo solo añade páginas por abajo. No corregir el offset
          // por cambios de altura durante la inercia o al cambiar filtros.
          maintainVisibleContentPosition={RECYCLING_SCROLL_POSITION}
          // Preparar las filas antes de que entren en pantalla durante una
          // inversión rápida; se reutilizan dentro de una ventana acotada.
          drawDistance={windowHeight * 2}
          onScrollBeginDrag={active ? onScrollBeginDrag : undefined}
          viewabilityConfig={DETAIL_VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          ListFooterComponent={listFooter ?? undefined}
          ItemSeparatorComponent={ProductSeparator}
          ListEmptyComponent={emptyNode}
        />
      )}

      {!selection && cartCount > 0 && (
        <Reanimated.View style={[styles.cartBarWrap, { bottom: tabBarOffset + 8 }, tabBarOffsetStyle]}>
          <GlassSurface
            style={styles.cartBar}
            tintColor={colors.accentLight}
            fallbackColor={colors.white}
          >
            <View style={styles.cartIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <ActiveCartIcon size={20} color={colors.accent} fallback="basket-outline" />
            </View>
            <View style={styles.cartSummary}>
              <Text style={styles.cartLabel}>
                {t(cartCount === 1 ? 'product.selectedOne' : 'product.selectedMany', { n: cartCount })}
              </Text>
              <Text style={styles.cartTarget} numberOfLines={1}>
                {activeCart ? activeCart.groupName : t('product.noCartTitle')}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.cartBtn}
              onPress={handleAddToCart}
              disabled={adding}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ disabled: adding, busy: adding }}
            >
              {adding ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <>
                  <Text style={styles.cartBtnText}>{t('product.add')}</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors.white} />
                </>
              )}
            </TouchableOpacity>
          </GlassSurface>
        </Reanimated.View>
      )}

      {!selection && <StoreProductModal
        target={detail}
        onClose={() => setDetail(null)}
        fullScreen
        badgeLabel={badgeLabel}
      />}
    </View>
  );
}

// Bake the existing 12% selection tint into the card surface: a translucent
// row would otherwise reveal the saturated swipe-to-favorite action behind it.
function selectedRowColor(): string {
  const base = colors.white;
  const accent = colors.accent;
  const channel = (offset: number) => Math.round(
    parseInt(base.slice(offset, offset + 2), 16) * 0.88
      + parseInt(accent.slice(offset, offset + 2), 16) * 0.12,
  );
  return `rgb(${channel(1)},${channel(3)},${channel(5)})`;
}

const themedStyles = () => StyleSheet.create({
  container: { flex: 1 },
  selectionButton: {
    width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.accentLight,
  },
  toolbar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end',
    gap: 10, paddingHorizontal: 16, paddingBottom: 8,
  },
  list: { paddingHorizontal: 16, paddingBottom: 110, paddingTop: 4 },
  gridRow: { gap: GRID_GAP },
  // Entre filas hay más aire que entre columnas (GRID_GAP + 10).
  gridContent: { paddingHorizontal: 16, paddingBottom: 110, paddingTop: 4, gap: GRID_GAP + 10 },

  row: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.white, padding: 11,
    borderWidth: 1, borderColor: colors.border, gap: 12,
  },
  // 54 pt de imagen + 20 pt de padding + bordes = 76 pt, frente a 84 pt.
  rowCompact: { padding: 10 },
  rowActive: { backgroundColor: selectedRowColor(), borderColor: colors.accentMid },
  rowRounded: { borderRadius: 18, overflow: 'hidden' },
  swipeRounded: { borderRadius: 18 },
  favBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, backgroundColor: colors.accent },
  storeLogoBadge: {
    position: 'absolute', top: 0, left: 0, zIndex: 2,
    width: 36, height: 36,
    alignItems: 'center', justifyContent: 'center',
  },
  storeLogo: { width: '100%', height: '100%' },
  swipeAction: {
    position: 'absolute', left: 0, top: 0, bottom: 0, width: FAVORITE_ACTION_WIDTH,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  thumb: { width: 60, height: 60, flex: 0 },
  thumbCompact: { width: 54, height: 54 },
  thumbPlaceholder: { backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, minWidth: 0 },
  // Etiqueta de oferta: píldora roja llamativa, sobre el nombre.
  offerTag: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: colors.red, borderRadius: 5,
    paddingHorizontal: 7, paddingVertical: 3, marginBottom: 4,
  },
  offerTagText: {
    fontSize: 11, fontFamily: fonts.bold, color: colors.white,
    letterSpacing: 0.2, textTransform: 'uppercase',
  },
  newTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#F4C84A',
    borderRadius: 5,
    paddingHorizontal: 7,
    paddingVertical: 3,
    marginBottom: 4,
  },
  newTagText: {
    fontSize: 11,
    fontFamily: fonts.bold,
    color: colors.ink,
    letterSpacing: 0.2,
  },
  name: { fontSize: 13.5, fontFamily: fonts.semibold, color: colors.ink, lineHeight: 18 },
  // Precio del envase, destacado.
  price: { fontSize: 15, fontFamily: fonts.bold, color: colors.accent, marginTop: 4 },
  // Cambio de precio: "anterior tachado · actual coloreado · (%)", alineado por base.
  changeRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 4 },
  changePrev: {
    fontSize: 12, fontFamily: fonts.semibold, color: colors.inkSoft,
    textDecorationLine: 'line-through',
  },
  changePrice: { fontSize: 16, fontFamily: fonts.bold },
  changePct: { fontSize: 11.5, fontFamily: fonts.bold },
  // Línea secundaria gris: "tamaño · €/unidad" (con todo el ancho disponible).
  sub: { fontSize: 11.5, fontFamily: fonts.medium, color: colors.inkSoft, marginTop: 2 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
  emptyText: { fontSize: 14, fontFamily: fonts.medium, color: colors.inkSoft, textAlign: 'center' },

  cartBarWrap: {
    position: 'absolute', left: 16, right: 16,
    borderRadius: 22,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 }, elevation: 5,
  },
  cartBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, padding: 10,
    borderWidth: 1, borderColor: colors.border, borderRadius: 22,
    overflow: 'hidden',
  },
  cartIcon: {
    width: 42, height: 42, borderRadius: 21,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.accentLight,
  },
  cartSummary: { flex: 1, minWidth: 0 },
  cartLabel: { fontFamily: fonts.semibold, color: colors.ink, fontSize: 13.5 },
  cartTarget: { fontFamily: fonts.semibold, color: colors.accent, fontSize: 13.8, marginTop: 2 },
  cartBtn: {
    minWidth: 98, minHeight: 44,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.accent, paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 18,
  },
  cartBtnText: { color: colors.white, fontFamily: fonts.bold, fontSize: 13 },
});
