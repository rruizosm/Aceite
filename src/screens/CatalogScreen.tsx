import { useHiperberAvailability } from '../hooks/useHiperberAvailability';
import { useCatalogSearchGeneration } from '../hooks/useCatalogSearchGeneration';
import { useCatalogProductSearch } from '../hooks/useCatalogProductSearch';
import { PagerNativeScrollView as ScrollView, PagerNativeFlatList as FlatList } from '../components/bottom-tabs-pager/PagerNativeScroll';
import { loadBrowsePage, peekBrowsePage } from '../api/catalogBrowse';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { catalogBrowserStyles as themedStyles } from '../components/catalogBrowserStyles';
import {
  View,
  FlatList as NativeFlatList,
  Text,
  Image,
  TouchableOpacity,
  StatusBar,
  ActivityIndicator,
  Modal,
  Pressable,
  LayoutAnimation,
  Animated,
  Easing,
  Platform,
  UIManager,
  Alert,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import {
  fetchCategories,
  type N1Category,
} from '../api/mercadona';
import {
  fetchBonpreuCategoryTree, fetchCarrefourCategoryTree, fetchBonareaCategoryTree,
  fetchConsumCategoryTree, fetchDiaCategoryTree, fetchSorliCategoryTree,
  fetchEroskiCategoryTree, fetchCapraboCategoryTree, fetchCondisCategoryTree,
  fetchAmetllerCategoryTree, fetchAldiCategoryTree, fetchLidlCategoryTree,
  fetchBmCategoryTree, fetchHiperberCategoryTree, fetchEljamonCategoryTree,
  fetchGadisCategoryTree, fetchFroizCategoryTree, fetchAhorramasCategoryTree,
  fetchHiperdinoCategoryTree, fetchAlcampoCategoryTree, fetchPlusfrescCategoryTree,
  type BonpreuCategory, type CarrefourCategory, type BonareaCategory,
  type ConsumCategory, type DiaCategory, type SorliCategory, type TapestryCategory,
  type CondisCategory, type AmetllerCategory, type AldiCategory, type LidlCategory,
  type BmCategory, type HiperberCategory, type EljamonCategory, type GadisCategory,
  type FroizCategory, type AhorramasCategory, type HiperdinoCategory,
  type AlcampoCategory, type PlusfrescCategory, type BrowseCursor, type CatalogSearchOrder,
} from '../api/catalog';
import { useProfile } from '../context/ProfileContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useTranslation } from '../context/LanguageContext';
import { useHeaderTopPadding } from '../hooks/useHeaderTopPadding';
import { useTabBarBottomPadding } from '../hooks/useTabBarBottomPadding';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { CATALOG_STORES, CATALOG_STORE_KEYS, storesWithLidlSecond, type CatalogStore } from '../constants/stores';
import { regionFromPostalCode, storeInRegion, storesForRegion, type RegionValue } from '../constants/regions';
import type { UIProduct } from '../lib/productAdapters';
import { sortByName } from '../lib/sort';
import { createMultiStorePager, type MultiStorePager } from '../lib/multiStorePager';
import { CatalogCategoryActions, CatalogCategoryRow, type CatRow } from '../components/CatalogCategoryRow';
import StoreProductList, { type ProductSelection } from '../components/StoreProductList';
import ViewModeToggle, { type ViewMode } from '../components/ViewModeToggle';
import LidlStoreButton from '../components/LidlStoreButton';
import { GLUTEN_FILTER_STORES } from '../constants/glutenFilterStores';
import GlassSurface, { glassAvailable } from '../components/GlassSurface';
import SlidingSegments from '../components/SlidingSegments';
import CatalogSearchField from '../components/CatalogSearchField';
import CatalogTabSelector from '../components/CatalogTabSelector';
import CatalogFilterSheet from '../components/CatalogFilterSheet';
import CatalogFilterButton from '../components/CatalogFilterButton';
import FeedRetry from '../components/FeedRetry';
import StoreDropdown, { type StoreSelection } from '../components/StoreDropdown';
import { useCatalogStore } from '../context/CatalogStoreContext';
import PaywallModal from '../components/PaywallModal';
import AllStoresInfoModal from '../components/AllStoresInfoModal';
import StoreInfoButton from '../components/StoreInfoButton';
import StoreFavoriteButton from '../components/StoreFavoriteButton';
import LidlStorePicker from '../components/LidlStorePicker';
import { updateProfile } from '../api/profile';
import { allStoresRequiresPlus, catalogStoreRequiresPlus, limitsApply } from '../constants/limits';
import { openCatalogCategory } from '../navigation/openCatalogCategory';

// Las tiendas y sus metadatos viven en constants/stores.ts (fuente única
// compartida con la preferencia de perfil "Supermercados").
type StoreKey = StoreSelection;
type ProductSortDirection = 'asc' | 'desc';
type ProductSortField = 'price' | 'pricePerUnit';
type ProductBrowseOrder = 'priceAsc' | 'priceDesc' | 'pricePerUnitAsc' | 'pricePerUnitDesc';
type ProductSearchOrder = CatalogSearchOrder;
type ProductSortSegment = ProductSearchOrder;

function browseCacheKey(
  store: StoreKey,
  lang: string,
  region: RegionValue | null,
  postalCode: string | null,
  lidlStoreId: string | null,
  order: `${ProductSortField}:${ProductSortDirection}`,
): string {
  return `${store}:${lang}:${region ?? 'all'}:${postalCode ?? 'none'}:${lidlStoreId ?? 'no-lidl'}:${order}`;
}

function startCategoryLoad<T>(
  load: (signal: AbortSignal) => Promise<T[]>,
  setItems: (items: T[]) => void,
  setLoading: (loading: boolean) => void,
  setError: (error: boolean) => void,
): () => void {
  const controller = new AbortController();
  let cancelled = false;
  setLoading(true);
  setError(false);
  load(controller.signal)
    .then((items) => {
      if (!cancelled) {
        setLoading(false);
        setItems(items);
      }
    })
    .catch(() => {
      if (!cancelled) {
        setLoading(false);
        setError(true);
      }
    });
  return () => {
    cancelled = true;
    controller.abort();
  };
}

function compareProductsByPrice(order: ProductSortDirection) {
  return (a: UIProduct, b: UIProduct) => {
    if (a.unitPrice == null && b.unitPrice != null) return 1;
    if (a.unitPrice != null && b.unitPrice == null) return -1;
    const priceDiff = (a.unitPrice ?? 0) - (b.unitPrice ?? 0);
    if (priceDiff !== 0) return order === 'asc' ? priceDiff : -priceDiff;
    const nameDiff = a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
    if (nameDiff !== 0) return nameDiff;
    const storeDiff = CATALOG_STORE_KEYS.indexOf(a.store) - CATALOG_STORE_KEYS.indexOf(b.store);
    return storeDiff !== 0 ? storeDiff : a.id.localeCompare(b.id);
  };
}

function compareProductsByPricePerUnit(order: ProductSortDirection) {
  return (a: UIProduct, b: UIProduct) => {
    if (a.pricePerUnit == null && b.pricePerUnit != null) return 1;
    if (a.pricePerUnit != null && b.pricePerUnit == null) return -1;
    const priceDiff = (a.pricePerUnit ?? 0) - (b.pricePerUnit ?? 0);
    if (priceDiff !== 0) return order === 'asc' ? priceDiff : -priceDiff;
    const storeDiff = CATALOG_STORE_KEYS.indexOf(a.store) - CATALOG_STORE_KEYS.indexOf(b.store);
    return storeDiff !== 0 ? storeDiff : a.id.localeCompare(b.id);
  };
}

interface CatalogScreenProps {
  productSelection?: ProductSelection & {
    title: string;
    onClose: () => void;
  };
}

export default function CatalogScreen({ productSelection }: CatalogScreenProps = {}) {
  const searchGeneration = useCatalogSearchGeneration();
  const isProductPicker = !!productSelection;
  const styles = useThemedStyles(themedStyles);
  const { scheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const headerTop = useHeaderTopPadding(52);
  const bottomPad = useTabBarBottomPadding(20);
  const navigation = useNavigation<any>();
  const { t, lang } = useTranslation();
  const insets = useSafeAreaInsets();
  const [sheetCat, setSheetCat] = useState<CatRow | null>(null);
  const sharedStore = useCatalogStore();
  const { setGlutenOnly } = sharedStore;
  const [pickerStore, setPickerStore] = useState<StoreKey>('mercadona');
  const pickerFavoriteApplied = useRef(false);
  const store = isProductPicker ? pickerStore : sharedStore.store;
  const glutenOnly = !isProductPicker && GLUTEN_FILTER_STORES.has(store) && sharedStore.glutenOnly;
  const setStore = isProductPicker ? setPickerStore : sharedStore.setStore;
  const [tab, setTab] = useState<'categorias' | 'productos'>('productos');
  const [productQueryInHeader, setProductQueryInHeader] = useState(false);
  const isAllStores = store === 'all';

  const handleStoreChange = (nextStore: StoreKey) => {
    setProductQueryInHeader(false);
    setStore(nextStore);
    if (nextStore === 'all') setTab('productos');
  };
  // Vista lista/cuadrícula compartida por los listados de búsqueda de productos
  // (la controla la fila de búsqueda, no el toolbar interno de StoreProductList).
  const [prodViewMode, setProdViewMode] = useState<ViewMode>('list');
  // El orden por precio de envase conserva sus controles; price_per_unit usa
  // un segundo par y solo uno de los dos grupos queda activo a la vez.
  const [productOrder, setProductOrder] = useState<ProductSortDirection>('asc');
  const [pricePerUnitOrder, setPricePerUnitOrder] = useState<ProductSortDirection | null>(null);
  const [productSearchOrder, setProductSearchOrder] = useState<ProductSearchOrder>('relevance');
  const [productSearchExpanded, setProductSearchExpanded] = useState(false);

  const selectProductPriceOrder = (order: ProductSortDirection) => {
    setProductOrder(order);
    setPricePerUnitOrder(null);
  };

  useEffect(() => {
    if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);

  const setProductSearchFocus = (expanded: boolean) => {
    const hidesHeaderQuery = expanded && productQueryInHeader;
    if (expanded === productSearchExpanded && !hidesHeaderQuery) return;
    if (!reducedMotion) {
      LayoutAnimation.configureNext({
        duration: 360,
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      });
    }
    if (expanded) setProductQueryInHeader(false);
    setProductSearchExpanded(expanded);
  };

  useEffect(() => {
    if (tab !== 'productos' && productQueryInHeader) {
      setProductQueryInHeader(false);
    }
  }, [productQueryInHeader, tab]);

  // Liquid Glass (F3): igual que Cambios de precios, todo el chrome (cabecera,
  // pestañas + selector de súper y buscador) vive en una franja de cristal
  // flotante y la lista pasa por debajo refractándose. `chromeH` = altura medida
  // de esa franja → se usa como topInset del contenido. En fallback (Android /
  // iOS ≤ 18) glassInset = 0 y el chrome va en flujo, como siempre.
  const [chromeH, setChromeH] = useState(0);
  const glassInset = glassAvailable ? chromeH : 0;

  // Selector de tienda colapsado: solo se ve el logo del súper activo (chip
  // redondo); al tocar se abre a pantalla completa la rejilla de súpers en 2
  // columnas (mismo diseño que Ofertas/Novedades/Cambios de precios).
  const [storeMenuOpen, setStoreMenuOpen] = useState(false);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [allStoresInfoVisible, setAllStoresInfoVisible] = useState(false);
  const [lidlCanaryInfoVisible, setLidlCanaryInfoVisible] = useState(false);

  const openAllStoresNotice = () => {
    setAllStoresInfoVisible(true);
  };

  // Solo se muestran los supermercados elegidos en el perfil ∩ los disponibles
  // en su comunidad autónoma (regionales solo en su zona; con region 'ES' o
  // NULL no se filtra nada). La preferencia NO se reescribe al cambiar de CCAA:
  // los súpers de fuera solo dejan de mostrarse y reaparecen si vuelve. Si la
  // intersección queda vacía (eligió solo súpers de otra región), cae a todos
  // los de la región — nunca un catálogo vacío (los nacionales están en todas).
  const { profile, applyProfile, isPremium, loading: profileLoading } = useProfile();
  const [lidlPickerOpen, setLidlPickerOpen] = useState(false);
  const catalogFocused = useIsFocused();
  const saveLidlStore = async (id: string) => {
    if (!profile) throw new Error('Profile unavailable');
    await updateProfile(profile.id, { lidlStoreId: id });
    applyProfile({ lidlStoreId: id });
  };
  const unitPriceSortLocked = !profileLoading && limitsApply(isPremium);

  const openUnitPricePaywall = () => {
    setPaywallVisible(true);
  };

  const selectProductSortSegment = (segment: ProductSortSegment) => {
    if (segment === 'relevance') {
      setProductSearchOrder('relevance');
      return;
    }
    const searching = prodQuery.trim().length >= 2;
    if (segment === 'priceAsc' || segment === 'priceDesc') {
      if (searching) {
        setProductSearchOrder(segment);
        return;
      }
      selectProductPriceOrder(segment === 'priceAsc' ? 'asc' : 'desc');
      return;
    }
    if (profileLoading) return;
    if (unitPriceSortLocked) {
      openUnitPricePaywall();
      return;
    }
    if (searching) {
      setProductSearchOrder(segment);
      return;
    }
    setPricePerUnitOrder(segment === 'pricePerUnitAsc' ? 'asc' : 'desc');
  };

  // Si la suscripción caduca con el orden unitario activo, vuelve al orden
  // gratuito antes de pedir o comparar otra página del catálogo.
  useEffect(() => {
    if (unitPriceSortLocked && pricePerUnitOrder != null) {
      setPricePerUnitOrder(null);
    }
  }, [pricePerUnitOrder, unitPriceSortLocked]);
  useEffect(() => {
    if (unitPriceSortLocked && (
      productSearchOrder === 'pricePerUnitAsc'
      || productSearchOrder === 'pricePerUnitDesc'
    )) {
      setProductSearchOrder('relevance');
    }
  }, [productSearchOrder, unitPriceSortLocked]);
  const region = profile?.region ?? null;
  const postalCode = profile?.postalCode ?? null;
  const isCanaryUser = region === 'ES-CN'
    || regionFromPostalCode(postalCode ?? '') === 'ES-CN';
  const lidlStoreId = profile?.lidlStoreId ?? null;
  const hiperberAvailable = useHiperberAvailability(postalCode, storeInRegion('hiperber', region, postalCode));
  const preferredStores = profile?.catalogStores ?? CATALOG_STORE_KEYS;
  const enabledStores = useMemo(() => {
    const enabledInRegion = preferredStores.filter((key) => storeInRegion(key, region, postalCode) && (key !== 'hiperber' || hiperberAvailable));
    return enabledInRegion.length > 0 || isProductPicker ? enabledInRegion : storesForRegion(region, postalCode).filter(key => key !== 'hiperber' || hiperberAvailable);
  }, [preferredStores, region, postalCode, isProductPicker, hiperberAvailable]);
  const lidlLocked = catalogStoreRequiresPlus('lidl', isPremium);
  const allStoresLocked = allStoresRequiresPlus(isPremium);
  const accessibleStores = useMemo(
    () => enabledStores.filter((key) => !catalogStoreRequiresPlus(key, isPremium)),
    [enabledStores, isPremium],
  );
  useEffect(() => {
    if (!isProductPicker || profileLoading || pickerFavoriteApplied.current
      || !sharedStore.favoriteStore) return;
    pickerFavoriteApplied.current = true;
    if (accessibleStores.includes(sharedStore.favoriteStore)
      && (sharedStore.favoriteStore !== 'lidl' || lidlStoreId)) {
      setPickerStore(sharedStore.favoriteStore);
    }
  }, [
    accessibleStores, isProductPicker, lidlStoreId, profileLoading, sharedStore.favoriteStore,
  ]);
  const visibleStores = useMemo(
    () => storesWithLidlSecond(CATALOG_STORES.filter((item) => enabledStores.includes(item.key))),
    [enabledStores],
  );
  const visibleFavoriteStore = sharedStore.favoriteStore
    && visibleStores.some((item) => item.key === sharedStore.favoriteStore)
    ? sharedStore.favoriteStore
    : null;
  const storeGridData = useMemo(
    () => visibleStores.length % 2 === 0 ? visibleStores : [...visibleStores, null],
    [visibleStores],
  );

  const openLidlCanaryNotice = () => {
    if (Platform.OS === 'ios') {
      Alert.alert(
        t('storePicker.lidlCanaryNoticeTitle'),
        t('storePicker.lidlCanaryNoticeBody'),
        [{ text: t('common.ok') }],
      );
      return;
    }
    setLidlCanaryInfoVisible(true);
  };

  // Si la tienda activa deja de estar permitida o pasa a estar bloqueada,
  // evita conservar contenido Plus tras una expiración.
  useEffect(() => {
    if (store === 'all' && allStoresLocked) {
      const fallback = accessibleStores[0];
      if (fallback) setStore(fallback);
      return;
    }
    if (store !== 'all' && !accessibleStores.includes(store)) {
      setStore(accessibleStores[0] ?? 'all');
    }
  }, [accessibleStores, allStoresLocked, setStore, store]);

  const [categories, setCategories] = useState<N1Category[]>([]);
  const [catLoading, setCatLoading] = useState(false);
  const [catError, setCatError] = useState(false);
  const [catSearch, setCatSearch] = useState('');

  const [filterOpen, setFilterOpen] = useState(false);
  // Cada tienda conserva su texto al cambiar de pestaña o supermercado.
  // Al cambiar de cuenta se descartan también las consultas anteriores.
  const [queries, setQueries] = useState<{
    generation: number; values: Partial<Record<StoreKey, string>>;
  }>({ generation: searchGeneration, values: {} });
  const prodQuery = queries.generation === searchGeneration ? queries.values[store] ?? '' : '';
  const setProdQuery = (text: string, target: StoreKey = store) => setQueries(current => ({
    generation: searchGeneration,
    values: { ...(current.generation === searchGeneration ? current.values : {}), [target]: text },
  }));

  // Los árboles de categorías conservan datos y estado de carga por supermercado.
  const [bpCats, setBpCats] = useState<BonpreuCategory[]>([]);
  const [bpCatsLoading, setBpCatsLoading] = useState(false);
  const [bpCatsError, setBpCatsError] = useState(false);
  const [cfCats, setCfCats] = useState<CarrefourCategory[]>([]);
  const [cfCatsLoading, setCfCatsLoading] = useState(false);
  const [cfCatsError, setCfCatsError] = useState(false);
  const [baCats, setBaCats] = useState<BonareaCategory[]>([]);
  const [baCatsLoading, setBaCatsLoading] = useState(false);
  const [baCatsError, setBaCatsError] = useState(false);
  const [csCats, setCsCats] = useState<ConsumCategory[]>([]);
  const [csCatsLoading, setCsCatsLoading] = useState(false);
  const [csCatsError, setCsCatsError] = useState(false);
  const [ddCats, setDdCats] = useState<DiaCategory[]>([]);
  const [ddCatsLoading, setDdCatsLoading] = useState(false);
  const [ddCatsError, setDdCatsError] = useState(false);
  const [soCats, setSoCats] = useState<SorliCategory[]>([]);
  const [soCatsLoading, setSoCatsLoading] = useState(false);
  const [soCatsError, setSoCatsError] = useState(false);
  const [ekCats, setEkCats] = useState<TapestryCategory[]>([]);
  const [ekCatsLoading, setEkCatsLoading] = useState(false);
  const [ekCatsError, setEkCatsError] = useState(false);
  const [cbCats, setCbCats] = useState<TapestryCategory[]>([]);
  const [cbCatsLoading, setCbCatsLoading] = useState(false);
  const [cbCatsError, setCbCatsError] = useState(false);
  const [coCats, setCoCats] = useState<CondisCategory[]>([]);
  const [coCatsLoading, setCoCatsLoading] = useState(false);
  const [coCatsError, setCoCatsError] = useState(false);
  const [amCats, setAmCats] = useState<AmetllerCategory[]>([]);
  const [amCatsLoading, setAmCatsLoading] = useState(false);
  const [amCatsError, setAmCatsError] = useState(false);
  const [alCats, setAlCats] = useState<AldiCategory[]>([]);
  const [alCatsLoading, setAlCatsLoading] = useState(false);
  const [alCatsError, setAlCatsError] = useState(false);
  const [liCats, setLiCats] = useState<LidlCategory[]>([]);
  const [liCatsLoading, setLiCatsLoading] = useState(false);
  const [liCatsError, setLiCatsError] = useState(false);
  const [bmCats, setBmCats] = useState<BmCategory[]>([]);
  const [bmCatsLoading, setBmCatsLoading] = useState(false);
  const [bmCatsError, setBmCatsError] = useState(false);
  const [hiperberCats, setHiperberCats] = useState<HiperberCategory[]>([]);
  const [hiperberCatsLoading, setHiperberCatsLoading] = useState(false);
  const [hiperberCatsError, setHiperberCatsError] = useState(false);
  const [ejCats, setEjCats] = useState<EljamonCategory[]>([]);
  const [ejCatsLoading, setEjCatsLoading] = useState(false);
  const [ejCatsError, setEjCatsError] = useState(false);
  const [gaCats, setGaCats] = useState<GadisCategory[]>([]);
  const [gaCatsLoading, setGaCatsLoading] = useState(false);
  const [gaCatsError, setGaCatsError] = useState(false);
  const [frCats, setFrCats] = useState<FroizCategory[]>([]);
  const [frCatsLoading, setFrCatsLoading] = useState(false);
  const [frCatsError, setFrCatsError] = useState(false);
  const [ahCats, setAhCats] = useState<AhorramasCategory[]>([]);
  const [ahCatsLoading, setAhCatsLoading] = useState(false);
  const [ahCatsError, setAhCatsError] = useState(false);
  const [hdCats, setHdCats] = useState<HiperdinoCategory[]>([]);
  const [hdCatsLoading, setHdCatsLoading] = useState(false);
  const [hdCatsError, setHdCatsError] = useState(false);
  const [acCats, setAcCats] = useState<AlcampoCategory[]>([]);
  const [acCatsLoading, setAcCatsLoading] = useState(false);
  const [acCatsError, setAcCatsError] = useState(false);
  const [pfCats, setPfCats] = useState<PlusfrescCategory[]>([]);
  const [pfCatsLoading, setPfCatsLoading] = useState(false);
  const [pfCatsError, setPfCatsError] = useState(false);

  // Navegación por precio del súper activo, paginada por keyset. La misma
  // colección permanece en memoria al alternar Productos/Categorías.
  const [browse, setBrowse] = useState<UIProduct[]>([]);
  const [browseCursor, setBrowseCursor] = useState<BrowseCursor | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false); // página inicial
  const [browseMore, setBrowseMore] = useState(false);       // páginas siguientes
  const [browseFailed, setBrowseFailed] = useState<CatalogStore[]>([]);
  const [browseReload, setBrowseReload] = useState(0);
  const [browseError, setBrowseError] = useState(false);
  const browseInitialController = useRef<AbortController | null>(null);
  const browseMoreController = useRef<AbortController | null>(null);
  useEffect(() => () => {
    browseInitialController.current?.abort();
    browseMoreController.current?.abort();
  }, []);
  const visibleProductQuery = prodQuery.trim();
  const showProductQueryInHeader = productQueryInHeader
    && tab === 'productos'
    && visibleProductQuery.length > 0;
  const productQueryReveal = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const target = showProductQueryInHeader ? 1 : 0;
    if (reducedMotion) {
      productQueryReveal.setValue(target);
      return;
    }
    const animation = Animated.timing(productQueryReveal, {
      toValue: target,
      duration: target === 1 ? 420 : 360,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [productQueryReveal, reducedMotion, showProductQueryInHeader]);

  const handleProductScrollBegin = () => {
    const shouldShowHeaderQuery = visibleProductQuery.length > 0;
    if (!productSearchExpanded && productQueryInHeader === shouldShowHeaderQuery) return;
    if (!reducedMotion) {
      LayoutAnimation.configureNext({
        duration: 360,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      });
    }
    setProductSearchExpanded(false);
    setProductQueryInHeader(shouldShowHeaderQuery);
  };
  const browseEnabled = prodQuery.trim().length < 2
    && (!isProductPicker || (store !== 'all' && accessibleStores.includes(store)));
  const browseMode = tab === 'productos' && browseEnabled;
  const productSortField: ProductSortField = pricePerUnitOrder == null ? 'price' : 'pricePerUnit';
  const activeProductOrder = pricePerUnitOrder ?? productOrder;
  const activeProductSortSegment: ProductSortSegment = productSortField === 'pricePerUnit'
    ? (activeProductOrder === 'desc' ? 'pricePerUnitDesc' : 'pricePerUnitAsc')
    : (activeProductOrder === 'desc' ? 'priceDesc' : 'priceAsc');
  const visibleProductSortSegment: ProductSortSegment = browseMode
    ? activeProductSortSegment
    : productSearchOrder;
  const browseOrder: ProductBrowseOrder = productSortField === 'pricePerUnit'
    ? (activeProductOrder === 'desc' ? 'pricePerUnitDesc' : 'pricePerUnitAsc')
    : (activeProductOrder === 'desc' ? 'priceDesc' : 'priceAsc');
  const compareActiveProducts = useMemo(
    () => productSortField === 'pricePerUnit'
      ? compareProductsByPricePerUnit(activeProductOrder)
      : compareProductsByPrice(activeProductOrder),
    [productSortField, activeProductOrder],
  );
  const compareSearchProducts = useMemo(() => {
    if (productSearchOrder === 'relevance') return null;
    if (productSearchOrder === 'pricePerUnitAsc' || productSearchOrder === 'pricePerUnitDesc') {
      return compareProductsByPricePerUnit(
        productSearchOrder === 'pricePerUnitAsc' ? 'asc' : 'desc',
      );
    }
    return compareProductsByPrice(productSearchOrder === 'priceAsc' ? 'asc' : 'desc');
  }, [productSearchOrder]);
  const search = useCatalogProductSearch({
    store, accessibleStores, language: lang, region, postalCode, lidlStoreId,
    query: prodQuery, glutenOnly,
    order: visibleProductQuery.length < 2 ? browseOrder : productSearchOrder,
    comparePrice: visibleProductQuery.length < 2 ? compareActiveProducts : compareSearchProducts,
  });
  const enabledStoresKey = accessibleStores.join(',');
  const activeBrowseKey = `${searchGeneration}:` + browseCacheKey(
    store, lang, region, postalCode, lidlStoreId, `${productSortField}:${activeProductOrder}`,
  ) + (store === 'all' ? `:${enabledStoresKey}` : '');
  const allBrowsePager = useRef<MultiStorePager<UIProduct, CatalogStore> | null>(null);
  const allBrowseRequestKey = useRef<string | null>(null);
  const activeBrowseKeyRef = useRef<string | null>(null);
  activeBrowseKeyRef.current = browseEnabled && !glutenOnly ? activeBrowseKey : null;
  const visibleCursor = useRef<BrowseCursor | null>(null);
  visibleCursor.current = browseCursor;

  // La consulta depende del contexto de datos, no de la pestaña visible.
  // Visitar Categorías conserva páginas, cursor y peticiones en curso.
  // Al cambiar súper/idioma/ubicación se recupera la primera página de caché
  // si sigue fresca, o se carga una nueva; nunca se mezcla el contexto anterior.
  useEffect(() => {
    browseInitialController.current?.abort();
    browseMoreController.current?.abort();
    browseInitialController.current = null;
    browseMoreController.current = null;
    setBrowseFailed([]);
    if (!browseEnabled || (GLUTEN_FILTER_STORES.has(store) && glutenOnly)) {
      setBrowseMore(false);
      return;
    }

    const requestKey = activeBrowseKey;
    if (store === 'all') {
      setBrowse([]);
      setBrowseCursor(null);
      setBrowseError(false);
      setBrowseMore(false);
      setBrowseLoading(true);

      let cancelled = false;
      const controller = new AbortController();
      browseInitialController.current = controller;
      const pager = createMultiStorePager({
        stores: accessibleStores,
        pageSize: 12,
        loadPage: (selectedStore, cursor, limit, signal) =>
          loadBrowsePage(selectedStore, cursor, region, postalCode, lidlStoreId, signal, browseOrder, limit),
        compare: compareActiveProducts,
      });
      allBrowsePager.current = pager;
      allBrowseRequestKey.current = requestKey;
      pager.nextPage(50, controller.signal)
        .then((items) => {
          if (cancelled || activeBrowseKeyRef.current !== requestKey) return;
          setBrowse(items);
          setBrowseFailed(pager.failedStores());
          setBrowseCursor(pager.hasMore() ? { name: 0, id: 'all' } : null);
        })
        .catch(() => {
          if (cancelled) return;
          setBrowseFailed(pager.failedStores());
          setBrowseError(true);
        })
        .finally(() => {
          if (cancelled) return;
          if (browseInitialController.current === controller) browseInitialController.current = null;
          setBrowseLoading(false);
        });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    allBrowsePager.current = null;
    allBrowseRequestKey.current = null;
    const cached = peekBrowsePage(store, null, region, postalCode, lidlStoreId, undefined, browseOrder);
    if (cached) {
      setBrowse(cached.items);
      setBrowseCursor(cached.nextCursor);
      setBrowseLoading(false);
      setBrowseError(false);
      setBrowseMore(false);
      return;
    } else {
      setBrowse([]);
      setBrowseCursor(null);
      setBrowseError(false);
      setBrowseMore(false);
      setBrowseLoading(true);
    }

    let cancelled = false;
    const controller = new AbortController();
    browseInitialController.current = controller;
    loadBrowsePage(store, null, region, postalCode, lidlStoreId, controller.signal, browseOrder)
      .then((page) => {
        if (cancelled || activeBrowseKeyRef.current !== requestKey) return;
        setBrowse(page.items);
        setBrowseCursor(page.nextCursor);
        setBrowseError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setBrowseFailed([store]);
        setBrowseError(true);
      })
      .finally(() => {
        if (cancelled) return;
        if (browseInitialController.current === controller) browseInitialController.current = null;
        setBrowseLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    store, browseEnabled, lang, region, postalCode, lidlStoreId, activeBrowseKey, browseOrder,
    compareActiveProducts, accessibleStores, glutenOnly, browseReload,
  ]);

  // Siguiente página keyset al llegar al final de la lista.
  const loadMoreBrowse = (retry = false) => {
    // FlashList puede entregar un fin de lista de la tienda o la página anterior.
    if (activeBrowseKeyRef.current !== activeBrowseKey || visibleCursor.current !== browseCursor
      || !browseMode || browseLoading || browseMore || browseMoreController.current) return;
    if (retry && store !== 'all' && browseCursor == null) {
      setBrowseReload((value) => value + 1);
      return;
    }
    if (!retry && (browseCursor == null || (store !== 'all' && browseFailed.length))) return;
    const requestKey = activeBrowseKey;
    const controller = new AbortController();
    browseMoreController.current = controller;
    setBrowseMore(true);

    if (store === 'all') {
      const pager = allBrowseRequestKey.current === requestKey ? allBrowsePager.current : null;
      if (!pager) {
        browseMoreController.current = null;
        setBrowseMore(false);
        return;
      }
      const readPage = retry ? pager.retryFailed : pager.nextPage;
      readPage(50, controller.signal)
        .then((items) => {
          if (controller.signal.aborted || activeBrowseKeyRef.current !== requestKey) return;
          setBrowse((prev) => {
            const seen = new Set(prev.map((p) => `${p.store}:${p.id}`));
            const next = prev.concat(items.filter((p) => !seen.has(`${p.store}:${p.id}`)));
            const crossed = prev.length && items.length && compareActiveProducts(prev[prev.length - 1], items[0]) > 0;
            return retry || crossed ? next.sort(compareActiveProducts) : next;
          });
          setBrowseError(false);
        })
        .catch(() => { /* conserva lo ya cargado */ })
        .finally(() => {
          if (browseMoreController.current !== controller) return;
          browseMoreController.current = null;
          if (activeBrowseKeyRef.current !== requestKey) return;
          setBrowseFailed(pager.failedStores());
          setBrowseCursor(pager.hasMore() ? { name: 0, id: 'all' } : null);
          setBrowseMore(false);
        });
      return;
    }

    const cursor = browseCursor;
    loadBrowsePage(store, cursor, region, postalCode, lidlStoreId, controller.signal, browseOrder)
      .then(({ items, nextCursor }) => {
        if (controller.signal.aborted || activeBrowseKeyRef.current !== requestKey) return;
        setBrowse((prev) => {
          const seen = new Set(prev.map((product) => product.id));
          return prev.concat(items.filter((product) => !seen.has(product.id)));
        });
        setBrowseCursor(nextCursor);
        setBrowseFailed([]);
      })
      .catch(() => {
        if (!controller.signal.aborted && activeBrowseKeyRef.current === requestKey) setBrowseFailed([store]);
      })
      .finally(() => {
        if (browseMoreController.current !== controller) return;
        browseMoreController.current = null;
        if (activeBrowseKeyRef.current === requestKey) setBrowseMore(false);
      });
  };

  useEffect(() => { setCategories([]); setCatError(false); setCatLoading(false); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'mercadona' || categories.length > 0) return;
    return startCategoryLoad(fetchCategories, setCategories, setCatLoading, setCatError);
  }, [store, tab, lang, categories.length]);

  // Carga perezosa de categorías Bonpreu la primera vez que se entra a esa tienda.
  useEffect(() => { setBpCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'esclat' || bpCats.length > 0) return;
    return startCategoryLoad(fetchBonpreuCategoryTree, setBpCats, setBpCatsLoading, setBpCatsError);
  }, [store, tab, lang, bpCats.length]);

  // Carga perezosa de categorías Carrefour la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'carrefour' || cfCats.length > 0) return;
    return startCategoryLoad(fetchCarrefourCategoryTree, setCfCats, setCfCatsLoading, setCfCatsError);
  }, [store, tab, cfCats.length]);

  // Carga perezosa de categorías bonÀrea la primera vez que se entra a esa tienda.
  useEffect(() => { setBaCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'bonarea' || baCats.length > 0) return;
    return startCategoryLoad(fetchBonareaCategoryTree, setBaCats, setBaCatsLoading, setBaCatsError);
  }, [store, tab, lang, baCats.length]);

  // Carga perezosa de categorías Consum la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'consum' || csCats.length > 0) return;
    return startCategoryLoad(fetchConsumCategoryTree, setCsCats, setCsCatsLoading, setCsCatsError);
  }, [store, tab, csCats.length]);

  // Carga perezosa de categorías Dia la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'dia' || ddCats.length > 0) return;
    return startCategoryLoad(fetchDiaCategoryTree, setDdCats, setDdCatsLoading, setDdCatsError);
  }, [store, tab, ddCats.length]);

  // Carga perezosa de categorías Sorli la primera vez que se entra a esa tienda.
  useEffect(() => { setSoCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'sorli' || soCats.length > 0) return;
    return startCategoryLoad(fetchSorliCategoryTree, setSoCats, setSoCatsLoading, setSoCatsError);
  }, [store, tab, lang, soCats.length]);

  // Carga perezosa de categorías Eroski la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'eroski' || ekCats.length > 0) return;
    return startCategoryLoad(fetchEroskiCategoryTree, setEkCats, setEkCatsLoading, setEkCatsError);
  }, [store, tab, ekCats.length]);

  // Carga perezosa de categorías Caprabo la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'caprabo' || cbCats.length > 0) return;
    return startCategoryLoad(fetchCapraboCategoryTree, setCbCats, setCbCatsLoading, setCbCatsError);
  }, [store, tab, cbCats.length]);

  // Carga perezosa de categorías Condis la primera vez que se entra a esa tienda.
  useEffect(() => { setCoCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'condis' || coCats.length > 0) return;
    return startCategoryLoad(fetchCondisCategoryTree, setCoCats, setCoCatsLoading, setCoCatsError);
  }, [store, tab, lang, coCats.length]);

  // Carga perezosa de categorías Ametller la primera vez que se entra a esa tienda.
  useEffect(() => { setAmCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'ametller' || amCats.length > 0) return;
    return startCategoryLoad(fetchAmetllerCategoryTree, setAmCats, setAmCatsLoading, setAmCatsError);
  }, [store, tab, lang, amCats.length]);

  // Carga perezosa de categorías Aldi la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'aldi' || alCats.length > 0) return;
    return startCategoryLoad(fetchAldiCategoryTree, setAlCats, setAlCatsLoading, setAlCatsError);
  }, [store, tab, alCats.length]);

  useEffect(() => { setLiCats([]); }, [lidlStoreId]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'lidl' || liCats.length > 0) return;
    return startCategoryLoad((signal) => fetchLidlCategoryTree(lidlStoreId, signal), setLiCats, setLiCatsLoading, setLiCatsError);
  }, [store, tab, liCats.length, lidlStoreId]);
  useEffect(() => { setBmCats([]); }, [postalCode]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'bm' || bmCats.length > 0) return;
    return startCategoryLoad(fetchBmCategoryTree, setBmCats, setBmCatsLoading, setBmCatsError);
  }, [store, tab, bmCats.length, postalCode]);
  useEffect(() => { setHiperberCats([]); }, [postalCode]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'hiperber' || hiperberCats.length > 0) return;
    return startCategoryLoad((signal) => fetchHiperberCategoryTree(signal, postalCode), setHiperberCats, setHiperberCatsLoading, setHiperberCatsError);
  }, [store, tab, hiperberCats.length, postalCode]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'eljamon' || ejCats.length > 0) return;
    return startCategoryLoad(fetchEljamonCategoryTree, setEjCats, setEjCatsLoading, setEjCatsError);
  }, [store, tab, ejCats.length]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'gadis' || gaCats.length > 0) return;
    return startCategoryLoad(fetchGadisCategoryTree, setGaCats, setGaCatsLoading, setGaCatsError);
  }, [store, tab, gaCats.length]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'froiz' || frCats.length > 0) return;
    return startCategoryLoad(fetchFroizCategoryTree, setFrCats, setFrCatsLoading, setFrCatsError);
  }, [store, tab, frCats.length]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'ahorramas' || ahCats.length > 0) return;
    return startCategoryLoad(fetchAhorramasCategoryTree, setAhCats, setAhCatsLoading, setAhCatsError);
  }, [store, tab, ahCats.length]);
  // Carga perezosa de categorías HiperDino la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'hiperdino' || hdCats.length > 0) return;
    return startCategoryLoad(fetchHiperdinoCategoryTree, setHdCats, setHdCatsLoading, setHdCatsError);
  }, [store, tab, hdCats.length]);

  // Carga perezosa de categorías Alcampo la primera vez que se entra a esa tienda.
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'alcampo' || acCats.length > 0) return;
    return startCategoryLoad(fetchAlcampoCategoryTree, setAcCats, setAcCatsLoading, setAcCatsError);
  }, [store, tab, acCats.length]);

  // Carga perezosa de categorías Plusfresc la primera vez que se entra a esa tienda.
  useEffect(() => { setPfCats([]); }, [lang]);
  useEffect(() => {
    if (tab !== 'categorias' || store !== 'plusfresc' || pfCats.length > 0) return;
    return startCategoryLoad(fetchPlusfrescCategoryTree, setPfCats, setPfCatsLoading, setPfCatsError);
  }, [store, tab, lang, pfCats.length]);

  // Filtro de categorías por texto (cliente). Compartido por los súpers: en la
  // pestaña de categorías solo se ve un súper a la vez, así que un único `catSearch` basta.
  const matchesCatSearch = (name: string) =>
    name.toLowerCase().includes(catSearch.trim().toLowerCase());

  // Categorías que pasan el filtro, ordenadas alfabéticamente según el idioma
  // activo (los nombres ya vienen localizados de la API/espejo de cada súper).
  const sortedCats = <T extends { name: string }>(arr: T[]): T[] =>
    sortByName(arr.filter((c) => matchesCatSearch(c.name)), (c) => c.name);

  const goToSubcategories = (cat: N1Category) =>
    openCatalogCategory(navigation, 'mercadona', { ...cat, children: cat.categories });

  const goToMirrorSubcategories = (
    retailer: Exclude<CatalogStore, 'mercadona'>,
    cat: Parameters<typeof openCatalogCategory>[2],
  ) => openCatalogCategory(navigation, retailer, cat);

  const renderCatRow = (category: CatRow) =>
    <CatalogCategoryRow category={category} onMore={setSheetCat} />;

  const renderCategory = ({ item }: { item: N1Category }) =>
    renderCatRow({ store: 'mercadona', refId: String(item.id), name: item.name, subcount: item.categories.length, onOpen: () => goToSubcategories(item) });

  const renderBpCategory = ({ item }: { item: BonpreuCategory }) =>
    renderCatRow({ store: 'esclat', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('esclat', item) });

  const renderCfCategory = ({ item }: { item: CarrefourCategory }) =>
    renderCatRow({ store: 'carrefour', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('carrefour', item) });

  const renderBaCategory = ({ item }: { item: BonareaCategory }) =>
    renderCatRow({ store: 'bonarea', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('bonarea', item) });

  const renderCsCategory = ({ item }: { item: ConsumCategory }) =>
    renderCatRow({ store: 'consum', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('consum', item) });

  const renderDdCategory = ({ item }: { item: DiaCategory }) =>
    renderCatRow({ store: 'dia', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('dia', item) });

  const renderSoCategory = ({ item }: { item: SorliCategory }) =>
    renderCatRow({ store: 'sorli', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('sorli', item) });

  const renderEkCategory = ({ item }: { item: TapestryCategory }) =>
    renderCatRow({ store: 'eroski', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('eroski', item) });

  const renderCbCategory = ({ item }: { item: TapestryCategory }) =>
    renderCatRow({ store: 'caprabo', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('caprabo', item) });

  const renderCoCategory = ({ item }: { item: CondisCategory }) =>
    renderCatRow({ store: 'condis', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('condis', item) });

  const renderAmCategory = ({ item }: { item: AmetllerCategory }) =>
    renderCatRow({ store: 'ametller', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('ametller', item) });

  const renderAlCategory = ({ item }: { item: AldiCategory }) =>
    renderCatRow({ store: 'aldi', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('aldi', item) });

  const renderLiCategory = ({ item }: { item: LidlCategory }) =>
    renderCatRow({
      store: 'lidl', refId: item.id, name: item.name, subcount: item.children.length,
      onOpen: () => goToMirrorSubcategories('lidl', item),
    });

  const renderBmCategory = ({ item }: { item: BmCategory }) =>
    renderCatRow({ store: 'bm', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('bm', item) });
  const renderHiperberCategory = ({ item }: { item: HiperberCategory }) =>
    renderCatRow({ store: 'hiperber', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('hiperber', item) });

  const renderEjCategory = ({ item }: { item: EljamonCategory }) =>
    renderCatRow({ store: 'eljamon', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('eljamon', item) });

  const renderGaCategory = ({ item }: { item: GadisCategory }) =>
    renderCatRow({ store: 'gadis', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('gadis', item) });

  const renderFrCategory = ({ item }: { item: FroizCategory }) =>
    renderCatRow({ store: 'froiz', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('froiz', item) });

  const renderAhCategory = ({ item }: { item: AhorramasCategory }) =>
    renderCatRow({ store: 'ahorramas', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('ahorramas', item) });

  const renderHdCategory = ({ item }: { item: HiperdinoCategory }) =>
    renderCatRow({ store: 'hiperdino', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('hiperdino', item) });

  const renderAcCategory = ({ item }: { item: AlcampoCategory }) =>
    renderCatRow({ store: 'alcampo', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('alcampo', item) });

  const renderPfCategory = ({ item }: { item: PlusfrescCategory }) =>
    renderCatRow({ store: 'plusfresc', refId: item.id, name: item.name, subcount: item.children.length, onOpen: () => goToMirrorSubcategories('plusfresc', item) });

  // Visitar Categorías mantiene la lista nativa y sus páginas montadas.
  const renderCurrentProducts = () => {
    if (productSelection && accessibleStores.length === 0) {
      return <View style={styles.centerBox}><Text style={styles.errorText}>{t('queCocino.creator.noIngredientStores')}</Text></View>;
    }
    if (productSelection && store !== 'all' && !accessibleStores.includes(store)) {
      return <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />;
    }
    if (store === 'lidl' && !lidlStoreId) {
      return <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.lidlStoreRequired')}</Text></View>;
    }
    if (glutenOnly || visibleProductQuery.length >= 2) {
      return (
        <StoreProductList
          active={tab === 'productos'}
          selection={productSelection}
          products={search.items}
          loading={search.loading}
          error={search.error}
          errorText={t('catalog.searchError')}
          emptyText={t('catalog.noResults')}
          hideToolbar viewMode={prodViewMode} onViewModeChange={setProdViewMode}
          roundedCards keepOrder topInset={glassInset} loadingMore={search.loadingMore}
          showStoreLogo={store === 'all'}
          onEndReached={search.loadMore}
          waitForInitialImages={false}
          onScrollBeginDrag={handleProductScrollBegin}
        />
      );
    }
    if (browseLoading) return <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />;
    if (browseError) return <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.searchError')}</Text></View>;
    return (
      <StoreProductList
        active={tab === 'productos'}
        selection={productSelection}
        products={browse}
        hideToolbar viewMode={prodViewMode} onViewModeChange={setProdViewMode}
        roundedCards
        showStoreLogo={store === 'all'}
        keepOrder
        onEndReached={loadMoreBrowse}
        loadingMore={browseMore}
        topInset={glassInset}
        onScrollBeginDrag={handleProductScrollBegin}
      />
    );
  };

  const searchBar = (placeholder: string, value: string, onChange: (s: string) => void) => (
    <CatalogSearchField placeholder={placeholder} value={value} onChange={onChange} />
  );

  const lockedUnitPriceSortButton = (direction: ProductSortDirection) => {
    const segment: ProductSortSegment = direction === 'asc'
      ? 'pricePerUnitAsc'
      : 'pricePerUnitDesc';
    return (
      <TouchableOpacity
        style={[
          styles.prodUnitSortLockedBtn,
          glassAvailable ? styles.prodUnitSortLockedBtnGlass : styles.prodUnitSortLockedBtnFallback,
          direction === 'asc'
            ? styles.prodUnitSortLockedBtnFirst
            : styles.prodUnitSortLockedBtnLast,
        ]}
        onPress={() => selectProductSortSegment(segment)}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={t(direction === 'asc'
          ? 'catalog.sortPricePerUnitAsc'
          : 'catalog.sortPricePerUnitDesc')}
        accessibilityHint={t('paywall.benefits.unitPriceText')}
      >
        <View pointerEvents="none" style={styles.prodUnitSortLockedTextWrap}>
          <Text style={styles.prodUnitSortLockedText}>
            {direction === 'asc' ? '€/u↑' : '€/u↓'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  const lockedUnitPriceSortGroup = (
    <View
      style={[
        glassAvailable
          ? styles.prodUnitSortLockedBackgroundGlass
          : styles.prodUnitSortLockedBackgroundFallback,
        Platform.OS === 'android' && styles.prodUnitSortLockedBackgroundAndroid,
        glassAvailable && (scheme === 'dark'
          ? styles.prodUnitSortLockedBackgroundGlassDark
          : styles.prodUnitSortLockedBackgroundGlassLight),
      ]}
    >
      {glassAvailable && scheme !== 'dark' && (
        <View pointerEvents="none" style={styles.prodUnitSortLockedHighlight} />
      )}
      <View style={[
        styles.prodUnitSortLockedButtons,
        glassAvailable
          ? styles.prodUnitSortLockedButtonsGlass
          : styles.prodUnitSortLockedButtonsFallback,
      ]}>
        {lockedUnitPriceSortButton('asc')}
        {lockedUnitPriceSortButton('desc')}
      </View>
    </View>
  );

  // Fila de búsqueda de productos: una única superficie se transforma de
  // botón circular a buscador. Mantener la lupa montada durante toda la
  // transición evita que el glifo se quede atrás al abrir o cerrar.
  const productSearchRow = (placeholder: string, value: string, onChange: (s: string) => void) => (
    <View style={styles.prodSearchBlock}>
      <View style={styles.prodSearchRow}>
        <CatalogSearchField
          product expanded={productSearchExpanded}
          placeholder={placeholder} value={value} onChange={onChange}
          onFocus={() => setProductSearchFocus(true)}
          onBlur={() => setProductSearchFocus(false)}
        />
        {!productSearchExpanded && (
          <View style={styles.prodSortGroup}>
          {unitPriceSortLocked ? (
            <>
              {glassAvailable || Platform.OS === 'android' ? (
                <SlidingSegments
                  selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
                  compact
                  dense
                  emphasized
                  transparentTrack={Platform.OS === 'android'}
                  segments={[
                    ...(!browseMode ? [{ key: 'relevance' as const, icon: 'bulb-outline' as const, accessibilityLabel: t('catalog.sortRelevance') }] : []),
                    { key: 'priceAsc', icon: 'arrow-up', accessibilityLabel: t('catalog.sortPriceAsc') },
                    { key: 'priceDesc', icon: 'arrow-down', accessibilityLabel: t('catalog.sortPriceDesc') },
                  ]}
                  value={visibleProductSortSegment}
                  onChange={selectProductSortSegment}
                />
              ) : (
                <View style={[styles.viewToggle, styles.prodToggleDense]}>
                  {!browseMode && (
                    <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'relevance' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('relevance')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortRelevance')}>
                      <Ionicons name="bulb-outline" size={17} color={visibleProductSortSegment === 'relevance' ? colors.white : colors.inkSoft} />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'priceAsc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('priceAsc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPriceAsc')}>
                    <Ionicons name="arrow-up" size={18} color={visibleProductSortSegment === 'priceAsc' ? colors.white : colors.inkSoft} />
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'priceDesc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('priceDesc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPriceDesc')}>
                    <Ionicons name="arrow-down" size={18} color={visibleProductSortSegment === 'priceDesc' ? colors.white : colors.inkSoft} />
                  </TouchableOpacity>
                </View>
              )}
              {lockedUnitPriceSortGroup}
            </>
          ) : glassAvailable || Platform.OS === 'android' ? (
            <SlidingSegments
              selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
              compact
              dense
              emphasized
              transparentTrack={Platform.OS === 'android'}
              segments={[
                ...(!browseMode ? [{ key: 'relevance' as const, icon: 'bulb-outline' as const, accessibilityLabel: t('catalog.sortRelevance') }] : []),
                { key: 'priceAsc', icon: 'arrow-up', accessibilityLabel: t('catalog.sortPriceAsc') },
                { key: 'priceDesc', icon: 'arrow-down', accessibilityLabel: t('catalog.sortPriceDesc') },
                { key: 'pricePerUnitAsc', label: '€/u↑', accessibilityLabel: t('catalog.sortPricePerUnitAsc') },
                { key: 'pricePerUnitDesc', label: '€/u↓', accessibilityLabel: t('catalog.sortPricePerUnitDesc') },
              ]}
              value={visibleProductSortSegment}
              onChange={selectProductSortSegment}
            />
          ) : (
            <View style={[styles.viewToggle, styles.prodToggleDense]}>
              {!browseMode && (
                <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'relevance' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('relevance')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortRelevance')}>
                  <Ionicons name="bulb-outline" size={17} color={visibleProductSortSegment === 'relevance' ? colors.white : colors.inkSoft} />
                </TouchableOpacity>
              )}
              <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'priceAsc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('priceAsc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPriceAsc')}>
                <Ionicons name="arrow-up" size={18} color={visibleProductSortSegment === 'priceAsc' ? colors.white : colors.inkSoft} />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'priceDesc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('priceDesc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPriceDesc')}>
                <Ionicons name="arrow-down" size={18} color={visibleProductSortSegment === 'priceDesc' ? colors.white : colors.inkSoft} />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'pricePerUnitAsc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('pricePerUnitAsc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPricePerUnitAsc')}>
                <Text style={[styles.prodUnitSortText, { color: visibleProductSortSegment === 'pricePerUnitAsc' ? colors.white : colors.inkSoft }]}>€/u↑</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.viewBtn, styles.prodViewBtn, visibleProductSortSegment === 'pricePerUnitDesc' && styles.viewBtnOn]} onPress={() => selectProductSortSegment('pricePerUnitDesc')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.sortPricePerUnitDesc')}>
                <Text style={[styles.prodUnitSortText, { color: visibleProductSortSegment === 'pricePerUnitDesc' ? colors.white : colors.inkSoft }]}>€/u↓</Text>
              </TouchableOpacity>
            </View>
          )}
          </View>
        )}
        {GLUTEN_FILTER_STORES.has(store) && !productSelection && !productSearchExpanded && (
          <CatalogFilterButton active={glutenOnly} onPress={() => setFilterOpen(true)}
            accessibilityLabel={t('catalog.filterA11y')} />
        )}
        {store === 'lidl' && lidlStoreId && !productSearchExpanded
          ? <LidlStoreButton onPress={() => setLidlPickerOpen(true)} /> : null}
        {!productSearchExpanded && (
          <View style={styles.prodViewGroup}>
            <ViewModeToggle value={prodViewMode} onChange={setProdViewMode} />
          </View>
        )}
      </View>
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden={!showProductQueryInHeader}
        importantForAccessibility={showProductQueryInHeader ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.prodSearchQueryClip,
          {
            height: productQueryReveal.interpolate({ inputRange: [0, 1], outputRange: [0, 28] }),
            opacity: productQueryReveal,
            transform: [{
              translateY: productQueryReveal.interpolate({ inputRange: [0, 1], outputRange: [-3, 0] }),
            }],
          },
        ]}
      >
        <Text style={styles.prodSearchQuery} numberOfLines={1}>
          {visibleProductQuery}
        </Text>
      </Animated.View>
    </View>
  );

  // Mismo selector con logo y chevrón que Novedades.
  const storeSelectorBlock = visibleStores.length > 0 && (
    <StoreDropdown
      stores={visibleStores}
      value={store}
      onChange={handleStoreChange}
      includeAll
      labeled
      modal={false}
      open={storeMenuOpen}
      onOpenChange={setStoreMenuOpen}
    />
  );
  // Chrome de la pantalla (cabecera + fila de pestañas/selector + buscador),
  // rediseñado según el panel de Claude Design (segmentado de pastilla blanca,
  // chip redondo de súper, buscador y toggle redondeados). Es idéntico en ambos
  // modos; en glass va dentro de la franja de cristal flotante.
  const chrome = (
    <>
      <View style={[styles.headerArea, { paddingTop: productSelection ? 14 : headerTop }]}>
        <View style={styles.titleWrap}>
          <View style={styles.titleIcon}>
            <Ionicons name={productSelection ? 'basket-outline' : 'library'} size={15} color={colors.accent} />
          </View>
          <Text style={styles.title}>{productSelection?.title ?? t('catalog.title')}</Text>
        </View>
        {productSelection ? (
          <Pressable
            onPress={productSelection.onClose}
            style={styles.pickerClose}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          >
            <Ionicons name="close" size={22} color={colors.ink} />
          </Pressable>
        ) : storeSelectorBlock}
      </View>

      {/* Selector de supermercado en ingredientes y pestañas en el catálogo. */}
      {productSelection ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pickerStores}
          keyboardShouldPersistTaps="handled"
        >
          {visibleStores.map((item) => (
            <Pressable
              key={item.key}
              onPress={() => {
                if (item.key === 'lidl' && lidlLocked) {
                  setPaywallVisible(true);
                  return;
                }
                setProdQuery(prodQuery, item.key);
                handleStoreChange(item.key);
              }}
              style={({ pressed }) => [
                styles.pickerStore,
                item.key === 'lidl' && lidlLocked
                  ? styles.pickerStoreLocked
                  : store === item.key && styles.pickerStoreActive,
                pressed && styles.storeCardPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={item.key === 'lidl' && lidlLocked
                ? `${item.name}. ${t('storePicker.plusOnly')}`
                : item.name}
              accessibilityState={{ selected: store === item.key }}
              testID={`ingredient-store-${item.key}`}
            >
              {item.icon ? (
                <Image
                  source={item.icon}
                  style={[styles.pickerStoreLogo, item.key === 'lidl' && styles.lidlStoreLogo]}
                  resizeMode="contain"
                />
              ) : null}
              <Text style={[styles.pickerStoreName, store === item.key && styles.pickerStoreNameActive]}>{item.name}</Text>
              {item.key === 'lidl' && lidlLocked ? (
                <Ionicons name="lock-closed" size={13} color={colors.inkSoft} />
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : <View style={styles.controlsRow}>
        <CatalogTabSelector value={tab} onChange={setTab} includeCategories={!isAllStores} />
      </View>}

      {/* Buscador de la pestaña activa (categorías compartido; productos por súper). */}
      {tab === 'categorias'
        ? searchBar(t('catalog.searchCategories'), catSearch, setCatSearch)
        : productSearchRow(t('catalog.searchProducts'), prodQuery, setProdQuery)}
      {tab === 'productos' && (glutenOnly || visibleProductQuery.length >= 2) && (
        <FeedRetry stores={search.failedStores} busy={search.loading || search.loadingMore} onRetry={search.retry} />
      )}
      {browseMode && !glutenOnly && (
        <FeedRetry stores={browseFailed} busy={browseLoading || browseMore} onRetry={() => loadMoreBrowse(true)} />
      )}
    </>
  );

  const storeAllCardContent = (
    <Pressable
      style={({ pressed }) => [
        styles.storeAllCard,
        allStoresLocked ? styles.storeAllCardLocked : styles.storeAllCardUnlocked,
        !allStoresLocked && store === 'all' && styles.storeAllCardUnlockedSelected,
        pressed && styles.storeCardPressed,
      ]}
      onPress={() => {
        setStoreMenuOpen(false);
        if (allStoresLocked) {
          setPaywallVisible(true);
          return;
        }
        handleStoreChange('all');
      }}
      accessibilityRole="button"
      accessibilityLabel={allStoresLocked
        ? `${t('storePicker.allStores')}. ${t('storePicker.plusOnly')}`
        : t('storePicker.allStores')}
      accessibilityState={{ selected: !allStoresLocked && store === 'all' }}
    >
      {allStoresLocked ? (
        <View style={styles.storeCardLock}>
          <Ionicons name="lock-closed" size={14} color={colors.inkSoft} />
        </View>
      ) : store === 'all' && (
        <View style={styles.storeCardCheck}>
          <Ionicons name="checkmark" size={14} color={colors.white} />
        </View>
      )}
      <View style={styles.storeAllIconWrap}>
        <Ionicons name="apps" size={24} color={colors.accent} />
      </View>
      <Text style={styles.storeCardName}>
        {t('storePicker.allStores')}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle={colors.statusBar} />

      {!glassAvailable && chrome}

      <View style={{ flex: 1 }}>
      {store === 'all' && tab === 'categorias' && (
        <FlatList tabBarScroll
          data={visibleStores.filter((item) => accessibleStores.includes(item.key))}
          keyExtractor={(item) => item.key}
          contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.categoryStoreRow}
              onPress={() => handleStoreChange(item.key)}
              activeOpacity={0.8}
            >
              <View style={styles.categoryStoreLogoWrap}>
                {item.icon ? (
                  <Image source={item.icon} style={styles.categoryStoreLogo} resizeMode="cover" />
                ) : (
                  <Ionicons name="storefront" size={22} color={colors.accent} />
                )}
              </View>
              <Text style={styles.categoryStoreName}>{item.name}</Text>
              <Ionicons name="chevron-forward" size={19} color={colors.inkSoft} />
            </TouchableOpacity>
          )}
        />
      )}


      {/* ── Mercadona ───────────────────────────────────────────── */}
      {store === 'mercadona' && tab === 'categorias' && (
        <>
          {catLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : catError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadError')}</Text>
              <TouchableOpacity onPress={() => {
                setCatError(false); setCatLoading(true);
                fetchCategories().then(setCategories).catch(() => setCatError(true)).finally(() => setCatLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(categories)}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── BonpreuEsclat ───────────────────────────────────────── */}
      {store === 'esclat' && tab === 'categorias' && (
        <>
          {bpCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : bpCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'BonpreuEsclat' })}</Text>
              <TouchableOpacity onPress={() => {
                setBpCatsError(false); setBpCatsLoading(true);
                fetchBonpreuCategoryTree().then(setBpCats).catch(() => setBpCatsError(true)).finally(() => setBpCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(bpCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderBpCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Carrefour ───────────────────────────────────────────── */}
      {store === 'carrefour' && tab === 'categorias' && (
        <>
          {cfCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : cfCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Carrefour' })}</Text>
              <TouchableOpacity onPress={() => {
                setCfCatsError(false); setCfCatsLoading(true);
                fetchCarrefourCategoryTree().then(setCfCats).catch(() => setCfCatsError(true)).finally(() => setCfCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(cfCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderCfCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── bonÀrea ──────────────────────────────────────────────── */}
      {store === 'bonarea' && tab === 'categorias' && (
        <>
          {baCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : baCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'bonÀrea' })}</Text>
              <TouchableOpacity onPress={() => {
                setBaCatsError(false); setBaCatsLoading(true);
                fetchBonareaCategoryTree().then(setBaCats).catch(() => setBaCatsError(true)).finally(() => setBaCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(baCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderBaCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Consum ───────────────────────────────────────────────── */}
      {store === 'consum' && tab === 'categorias' && (
        <>
          {csCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : csCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Consum' })}</Text>
              <TouchableOpacity onPress={() => {
                setCsCatsError(false); setCsCatsLoading(true);
                fetchConsumCategoryTree().then(setCsCats).catch(() => setCsCatsError(true)).finally(() => setCsCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(csCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderCsCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Dia ──────────────────────────────────────────────────── */}
      {store === 'dia' && tab === 'categorias' && (
        <>
          {ddCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : ddCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Dia' })}</Text>
              <TouchableOpacity onPress={() => {
                setDdCatsError(false); setDdCatsLoading(true);
                fetchDiaCategoryTree().then(setDdCats).catch(() => setDdCatsError(true)).finally(() => setDdCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(ddCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderDdCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Sorli ────────────────────────────────────────────────── */}
      {store === 'sorli' && tab === 'categorias' && (
        <>
          {soCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : soCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Sorli' })}</Text>
              <TouchableOpacity onPress={() => {
                setSoCatsError(false); setSoCatsLoading(true);
                fetchSorliCategoryTree().then(setSoCats).catch(() => setSoCatsError(true)).finally(() => setSoCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(soCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderSoCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Eroski ───────────────────────────────────────────────── */}
      {store === 'eroski' && tab === 'categorias' && (
        <>
          {ekCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : ekCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Eroski' })}</Text>
              <TouchableOpacity onPress={() => {
                setEkCatsError(false); setEkCatsLoading(true);
                fetchEroskiCategoryTree().then(setEkCats).catch(() => setEkCatsError(true)).finally(() => setEkCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(ekCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderEkCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Caprabo ──────────────────────────────────────────────── */}
      {store === 'caprabo' && tab === 'categorias' && (
        <>
          {cbCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : cbCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Caprabo' })}</Text>
              <TouchableOpacity onPress={() => {
                setCbCatsError(false); setCbCatsLoading(true);
                fetchCapraboCategoryTree().then(setCbCats).catch(() => setCbCatsError(true)).finally(() => setCbCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(cbCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderCbCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Condis ───────────────────────────────────────────────── */}
      {store === 'condis' && tab === 'categorias' && (
        <>
          {coCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : coCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Condis' })}</Text>
              <TouchableOpacity onPress={() => {
                setCoCatsError(false); setCoCatsLoading(true);
                fetchCondisCategoryTree().then(setCoCats).catch(() => setCoCatsError(true)).finally(() => setCoCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(coCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderCoCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Ametller Origen ──────────────────────────────────────── */}
      {store === 'ametller' && tab === 'categorias' && (
        <>
          {amCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : amCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Ametller Origen' })}</Text>
              <TouchableOpacity onPress={() => {
                setAmCatsError(false); setAmCatsLoading(true);
                fetchAmetllerCategoryTree().then(setAmCats).catch(() => setAmCatsError(true)).finally(() => setAmCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(amCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderAmCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Aldi ─────────────────────────────────────────────────── */}
      {store === 'aldi' && tab === 'categorias' && (
        <>
          {alCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : alCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Aldi' })}</Text>
              <TouchableOpacity onPress={() => {
                setAlCatsError(false); setAlCatsLoading(true);
                fetchAldiCategoryTree().then(setAlCats).catch(() => setAlCatsError(true)).finally(() => setAlCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(alCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderAlCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Lidl ─────────────────────────────────────────────────── */}
      {store === 'lidl' && tab === 'categorias' && (
        !lidlStoreId ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.lidlStoreRequired')}</Text></View>
        : liCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : liCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Lidl' })}</Text><TouchableOpacity onPress={() => { setLiCatsError(false); setLiCatsLoading(true); fetchLidlCategoryTree(lidlStoreId).then(setLiCats).catch(() => setLiCatsError(true)).finally(() => setLiCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(liCats)} keyExtractor={(item) => item.id} renderItem={renderLiCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}

      {/* ── BM ───────────────────────────────────────────────────── */}
      {store === 'bm' && tab === 'categorias' && (
        bmCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : bmCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'BM' })}</Text><TouchableOpacity onPress={() => { setBmCatsError(false); setBmCatsLoading(true); fetchBmCategoryTree().then(setBmCats).catch(() => setBmCatsError(true)).finally(() => setBmCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(bmCats)} keyExtractor={(item) => item.id} renderItem={renderBmCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}
      {store === 'hiperber' && tab === 'categorias' && (
        hiperberCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : hiperberCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Hiperber' })}</Text><TouchableOpacity onPress={() => { setHiperberCatsError(false); setHiperberCatsLoading(true); fetchHiperberCategoryTree(undefined, postalCode).then(setHiperberCats).catch(() => setHiperberCatsError(true)).finally(() => setHiperberCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(hiperberCats)} keyExtractor={(item) => item.id} renderItem={renderHiperberCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}

      {/* ── El Jamón ────────────────────────────────────────────── */}
      {store === 'eljamon' && tab === 'categorias' && (
        ejCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : ejCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'El Jamón' })}</Text><TouchableOpacity onPress={() => { setEjCatsError(false); setEjCatsLoading(true); fetchEljamonCategoryTree().then(setEjCats).catch(() => setEjCatsError(true)).finally(() => setEjCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(ejCats)} keyExtractor={(item) => item.id} renderItem={renderEjCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}

      {/* ── Gadis ────────────────────────────────────────────────── */}
      {store === 'gadis' && tab === 'categorias' && (
        gaCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : gaCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Gadis' })}</Text><TouchableOpacity onPress={() => { setGaCatsError(false); setGaCatsLoading(true); fetchGadisCategoryTree().then(setGaCats).catch(() => setGaCatsError(true)).finally(() => setGaCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(gaCats)} keyExtractor={(item) => item.id} renderItem={renderGaCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}

      {/* ── Froiz ───────────────────────────────────────────────── */}
      {store === 'froiz' && tab === 'categorias' && (
        frCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : frCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Froiz' })}</Text><TouchableOpacity onPress={() => { setFrCatsError(false); setFrCatsLoading(true); fetchFroizCategoryTree().then(setFrCats).catch(() => setFrCatsError(true)).finally(() => setFrCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(frCats)} keyExtractor={(item) => item.id} renderItem={renderFrCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />} />
      )}

      {/* ── Ahorramás ────────────────────────────────────────────── */}
      {store === 'ahorramas' && tab === 'categorias' && (
        ahCatsLoading ? <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
        : ahCatsError ? <View style={styles.centerBox}><Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Ahorramás' })}</Text><TouchableOpacity onPress={() => { setAhCatsError(false); setAhCatsLoading(true); fetchAhorramasCategoryTree().then(setAhCats).catch(() => setAhCatsError(true)).finally(() => setAhCatsLoading(false)); }}><Text style={styles.retryText}>{t('common.retry')}</Text></TouchableOpacity></View>
        : <FlatList tabBarScroll data={sortedCats(ahCats)} keyExtractor={(item) => item.id} renderItem={renderAhCategory} contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]} showsVerticalScrollIndicator={false} ItemSeparatorComponent={() => <View style={{ height: 8 }} />}/>
      )}

      {/* ── HiperDino ────────────────────────────────────────────── */}
      {store === 'hiperdino' && tab === 'categorias' && (
        <>
          {hdCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : hdCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'HiperDino' })}</Text>
              <TouchableOpacity onPress={() => {
                setHdCatsError(false); setHdCatsLoading(true);
                fetchHiperdinoCategoryTree().then(setHdCats).catch(() => setHdCatsError(true)).finally(() => setHdCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(hdCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderHdCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Alcampo ──────────────────────────────────────────────── */}
      {store === 'alcampo' && tab === 'categorias' && (
        <>
          {acCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : acCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Alcampo' })}</Text>
              <TouchableOpacity onPress={() => {
                setAcCatsError(false); setAcCatsLoading(true);
                fetchAlcampoCategoryTree().then(setAcCats).catch(() => setAcCatsError(true)).finally(() => setAcCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(acCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderAcCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      {/* ── Plusfresc ────────────────────────────────────────────── */}
      {store === 'plusfresc' && tab === 'categorias' && (
        <>
          {pfCatsLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 48 + glassInset }} />
          ) : pfCatsError ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{t('catalog.loadErrorStore', { store: 'Plusfresc' })}</Text>
              <TouchableOpacity onPress={() => {
                setPfCatsError(false); setPfCatsLoading(true);
                fetchPlusfrescCategoryTree().then(setPfCats).catch(() => setPfCatsError(true)).finally(() => setPfCatsLoading(false));
              }}>
                <Text style={styles.retryText}>{t('common.retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList tabBarScroll
              data={sortedCats(pfCats)}
              keyExtractor={(item) => item.id}
              renderItem={renderPfCategory}
              contentContainerStyle={[styles.list, { paddingBottom: bottomPad, paddingTop: 4 + glassInset }]}
              showsVerticalScrollIndicator={false}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            />
          )}
        </>
      )}


      <View style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
        tab !== 'productos' && { opacity: 0 }]}
        pointerEvents={tab === 'productos' ? 'auto' : 'none'}
        accessibilityElementsHidden={tab !== 'productos'}
        importantForAccessibility={tab === 'productos' ? 'auto' : 'no-hide-descendants'}>
        <React.Fragment key={store}>{renderCurrentProducts()}</React.Fragment>
      </View>
      </View>

      {/* Chrome de cristal: al FINAL del árbol para pintarse encima; la lista
          se refracta al pasar por debajo (topInset = altura medida del chrome).
          El fondo es hermano de los controles para evitar cristal anidado. */}
      {glassAvailable && (
        <View
          style={[styles.chrome, styles.chromeGlass]}
          onLayout={(e) => setChromeH(e.nativeEvent.layout.height)}
        >
          <GlassSurface
            style={styles.chromeBackdrop}
            fallbackColor={colors.paper}
            pointerEvents="none"
          />
          {chrome}
        </View>
      )}

      {/* Panel de tiendas: rejilla a pantalla completa en DOS COLUMNAS (cada súper
          = tarjeta cuadrada de esquinas redondeadas con logo + nombre en columna),
          mismo diseño que Ofertas/Novedades/Cambios de precios. */}
      <Modal
        visible={storeMenuOpen}
        animationType={reducedMotion ? 'none' : 'slide'}
        statusBarTranslucent
        onRequestClose={() => {
          if (lidlCanaryInfoVisible) setLidlCanaryInfoVisible(false);
          else if (allStoresInfoVisible) setAllStoresInfoVisible(false);
          else setStoreMenuOpen(false);
        }}
      >
        <View style={[styles.storeSheet, { paddingTop: insets.top }]}>
          <View style={styles.storeSheetHeader}>
            <Text style={styles.storeSheetTitle}>{t('storePicker.title')}</Text>
            <TouchableOpacity
              style={styles.storeCloseBtn}
              onPress={() => setStoreMenuOpen(false)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
            >
              <Ionicons name="close" size={22} color={colors.ink} />
            </TouchableOpacity>
          </View>

          <NativeFlatList
            data={storeGridData}
            keyExtractor={(s, index) => s?.key ?? `store-placeholder-${index}`}
            numColumns={2}
            extraData={store}
            columnWrapperStyle={styles.storeGridRow}
            contentContainerStyle={[styles.storeGrid, { paddingBottom: insets.bottom + 24 }]}
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={(
              <View style={styles.storeAllCardBackground}>
                {storeAllCardContent}
                {allStoresLocked ? (
                  <StoreInfoButton
                    style={styles.storeAllInfoButton}
                    onPress={openAllStoresNotice}
                    accessibilityLabel={t('storePicker.allStoresInfoLabel')}
                  />
                ) : null}
              </View>
            )}
            renderItem={({ item }) => {
              if (!item) {
                return (
                  <View
                    style={styles.storeCardPlaceholder}
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  />
                );
              }

              const on = item.key === store;
              const locked = item.key === 'lidl' && lidlLocked;
              const favorite = item.key === visibleFavoriteStore;
              const showLidlInfo = item.key === 'lidl' && isCanaryUser;
              return (
                <View style={styles.storeCardBackground}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.storeCard,
                      locked ? styles.storeCardLocked : on && styles.storeCardActive,
                      pressed && styles.storeCardPressed,
                    ]}
                    onPress={() => {
                      setStoreMenuOpen(false);
                      if (locked) {
                        setPaywallVisible(true);
                        return;
                      }
                      handleStoreChange(item.key);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={locked
                      ? `${item.name}. ${t('storePicker.plusOnly')}`
                      : item.name}
                    accessibilityState={{ selected: on }}
                  >
                    {locked ? (
                      <View style={styles.storeCardLock}>
                        <Ionicons name="lock-closed" size={14} color={colors.inkSoft} />
                      </View>
                    ) : on && (
                      <View style={styles.storeCardCheck}>
                        <Ionicons name="checkmark" size={14} color={colors.white} />
                      </View>
                    )}
                    <View style={[
                      styles.storeCardLogoWrap,
                      item.key === 'lidl' && styles.lidlStoreLogoWrap,
                    ]}>
                      {item.icon ? (
                        <Image source={item.icon} style={styles.storeCardLogo} resizeMode="cover" />
                      ) : (
                        <Ionicons name="storefront" size={30} color={colors.accent} />
                      )}
                    </View>
                    <Text style={[styles.storeCardName, on && styles.storeCardNameActive]} numberOfLines={2}>
                      {item.name}
                    </Text>
                  </Pressable>
                  {showLidlInfo ? (
                    <StoreInfoButton
                      style={styles.storeLidlInfoButton}
                      onPress={openLidlCanaryNotice}
                      accessibilityLabel={t('storePicker.lidlCanaryInfoLabel')}
                    />
                  ) : null}
                  {!visibleFavoriteStore || favorite ? (
                    <StoreFavoriteButton
                      style={styles.storeFavoriteButton}
                      active={favorite}
                      onPress={() => {
                        if (locked && !favorite) {
                          setStoreMenuOpen(false);
                          setPaywallVisible(true);
                          return;
                        }
                        sharedStore.toggleFavoriteStore(item.key);
                        if (!favorite) handleStoreChange(item.key);
                      }}
                      accessibilityLabel={t(
                        favorite ? 'storePicker.removeFavorite' : 'storePicker.markFavorite',
                        { store: item.name },
                      )}
                    />
                  ) : null}
                </View>
              );
            }}
          />
        </View>
        <AllStoresInfoModal
          contained
          visible={allStoresInfoVisible}
          onClose={() => setAllStoresInfoVisible(false)}
        />
        <AllStoresInfoModal
          contained
          variant="lidlCanary"
          visible={lidlCanaryInfoVisible}
          onClose={() => setLidlCanaryInfoVisible(false)}
        />
      </Modal>

      {catalogFocused && store === 'lidl' && !lidlLocked && !profileLoading && (lidlPickerOpen || !lidlStoreId) ? (
        <LidlStorePicker postalCode={postalCode} selectedStoreId={lidlStoreId}
          required={!lidlStoreId} onSelect={saveLidlStore} onClose={() => setLidlPickerOpen(false)}
          showCanaryNotice={isCanaryUser} />
      ) : null}
      <PaywallModal
        visible={paywallVisible}
        onClose={() => setPaywallVisible(false)}
      />

      <CatalogFilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        glutenOnly={glutenOnly}
        onGlutenOnlyChange={setGlutenOnly}
      />

      {sheetCat && <CatalogCategoryActions category={sheetCat} onClose={() => setSheetCat(null)} />}
    </View>
  );
}
