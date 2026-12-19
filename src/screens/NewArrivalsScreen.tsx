import { useStoreFeed, offsetPage, type StoreFeed } from '../hooks/useStoreFeed';
import { useFeedCategories, storeCategories } from '../hooks/useFeedCategories';
import FeedRetry from '../components/FeedRetry';
import { useHiperberAvailability } from '../hooks/useHiperberAvailability';
import { peekWeeklyNewProducts } from '../api/catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing, LayoutAnimation, Platform, StatusBar, StyleSheet, Text,
  TextInput, TouchableOpacity, UIManager, View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { useProfile } from '../context/ProfileContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useTranslation } from '../context/LanguageContext';
import {
  fetchWeeklyNewProducts,
  type NewProductFilters,
} from '../api/catalog';
import { CATALOG_STORES, CATALOG_STORE_KEYS, storesWithLidlSecond, type CatalogStore } from '../constants/stores';
import { storeInRegion, storesForRegion } from '../constants/regions';
import StoreProductList from '../components/StoreProductList';
import StoreDropdown from '../components/StoreDropdown';
import GlassSurface, { glassAvailable } from '../components/GlassSurface';
import ViewModeToggle, { type ViewMode } from '../components/ViewModeToggle';
import CatalogFilterButton from '../components/CatalogFilterButton';
import SlidingSegments from '../components/SlidingSegments';
import ProductFilterSheet, { PRICE_RANGES, type PriceSort } from '../components/ProductFilterSheet';
import { useHeaderTopPadding } from '../hooks/useHeaderTopPadding';
import type { UIProduct } from '../lib/productAdapters';
import { compareNameBase, relevanceScore } from '../lib/sort';
import { catalogStoreRequiresPlus, limitsApply } from '../constants/limits';
import { useCatalogStore } from '../context/CatalogStoreContext';
import { useReducedMotion } from '../hooks/useReducedMotion';
import PaywallModal from '../components/PaywallModal';

type ProductSortSegment = 'priceAsc' | 'priceDesc' | 'pricePerUnitAsc' | 'pricePerUnitDesc';

/**
 * NewArrivalsScreen — "Novedades" (botón de la cabecera del Home).
 * Selector de súper (los del usuario) + lista de productos nuevos con el mismo
 * añadir-a-la-cesta de siempre (StoreProductList). Mercadona sale de su
 * endpoint oficial de novedades (en vivo); el resto, de first_seen_at del
 * espejo (productos que aparecieron en el último sync semanal). Ver
 * supabase/migrations/catalog_first_seen.sql.
 *
 * Bajo la cabecera va la misma fila compacta de Productos del catálogo:
 * buscador expandible, orden por precio, filtros y toggle lista/cuadrícula.
 * La hoja inferior conserva supermercado, categoría y rango de precio.
 * Los filtros y el orden pertenecen a la consulta, nunca al número de filas visibles.
 *
 * Liquid Glass (F3, solo `glassAvailable`): mismo patrón que Cambios de precios
 * — todo el chrome (cabecera, selector de súper y fila de
 * búsqueda) vive en una franja de cristal flotante (absolute, al final del
 * árbol) y la lista pasa por debajo refractándose (topInset = alto medido del
 * chrome; hideToolbar + viewMode controlado). En fallback, el árbol y los
 * estilos son EXACTAMENTE los de siempre.
 */
export default function NewArrivalsScreen() {
  const styles = useThemedStyles(themedStyles);
  const { scheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const navigation = useNavigation<any>();
  const { t, lang } = useTranslation();
  const { profile, isPremium, loading: profileLoading } = useProfile();
  const headerTop = useHeaderTopPadding(56);

  // Solo los súpers activados en el perfil (misma regla que el catálogo).
  const region = profile?.region ?? null;
  const postalCode = profile?.postalCode ?? null;
  const lidlStoreId = profile?.lidlStoreId ?? null;
  const hiperberAvailable = useHiperberAvailability(postalCode, storeInRegion('hiperber', region, postalCode));
  const preferredStores = profile?.catalogStores ?? CATALOG_STORE_KEYS;
  const allowedStores = useMemo(() => {
    const enabledKeys = preferredStores.filter((store) => storeInRegion(store, region, postalCode) && (store !== 'hiperber' || hiperberAvailable));
    return enabledKeys.length > 0 ? enabledKeys : storesForRegion(region, postalCode).filter(store => store !== 'hiperber' || hiperberAvailable);
  }, [preferredStores, region, postalCode, hiperberAvailable]);
  const storeOptions = useMemo(
    () => storesWithLidlSecond(CATALOG_STORES.filter((s) => allowedStores.includes(s.key)
      && (s.key !== 'lidl' || lidlStoreId != null))),
    [allowedStores, lidlStoreId],
  );
  const stores = useMemo(
    () => storeOptions.filter((option) => !catalogStoreRequiresPlus(option.key, isPremium)),
    [isPremium, storeOptions],
  );
  const { store, setStore, glutenOnly, setGlutenOnly } = useCatalogStore();

  // Si la preferencia cambia y la tienda activa deja de estar, salta a la primera.
  useEffect(() => {
    if (stores.length > 0 && store !== 'all' && !stores.some((s) => s.key === store)) {
      setStore(stores[0].key);
    }
  }, [setStore, stores, store]);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [category, setCategory] = useState<string[]>([]); // multi; [] = todas
  const [filterStores, setFilterStores] = useState<CatalogStore[]>([]);
  const [priceRange, setPriceRange] = useState<number | null>(null); // índice en PRICE_RANGES
  const [sort, setSort] = useState<PriceSort | null>('asc');
  const [pricePerUnitSort, setPricePerUnitSort] = useState<PriceSort | null>(null);
  const [productSearchExpanded, setProductSearchExpanded] = useState(false);
  const [queryInHeader, setQueryInHeader] = useState(false);
  const [sortPaywallVisible, setSortPaywallVisible] = useState(false);
  const sheetFiltersActive = glutenOnly || category.length > 0 || filterStores.length > 0 || priceRange != null;
  const unitPriceSortLocked = !profileLoading && limitsApply(isPremium);
  const activeSortSegment: ProductSortSegment = pricePerUnitSort
    ? `pricePerUnit${pricePerUnitSort === 'asc' ? 'Asc' : 'Desc'}`
    : `price${sort === 'desc' ? 'Desc' : 'Asc'}`;

  useEffect(() => {
    if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);

  const setProductSearchFocus = (expanded: boolean) => {
    const hidesHeaderQuery = expanded && queryInHeader;
    if (expanded === productSearchExpanded && !hidesHeaderQuery) return;
    if (!reducedMotion) {
      LayoutAnimation.configureNext({
        duration: 360,
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      });
    }
    if (expanded) setQueryInHeader(false);
    setProductSearchExpanded(expanded);
  };

  const selectSortSegment = (segment: ProductSortSegment) => {
    if (segment === 'priceAsc' || segment === 'priceDesc') {
      setSort(segment === 'priceAsc' ? 'asc' : 'desc');
      setPricePerUnitSort(null);
      return;
    }
    if (profileLoading) return;
    if (unitPriceSortLocked) {
      setSortPaywallVisible(true);
      return;
    }
    setPricePerUnitSort(segment === 'pricePerUnitAsc' ? 'asc' : 'desc');
    setSort(null);
  };

  useEffect(() => {
    if (unitPriceSortLocked && pricePerUnitSort != null) {
      setPricePerUnitSort(null);
      setSort('asc');
    }
  }, [pricePerUnitSort, unitPriceSortLocked]);

  const queryReveal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const target = queryInHeader && query.trim().length > 0 ? 1 : 0;
    if (reducedMotion) {
      queryReveal.setValue(target);
      return;
    }
    const animation = Animated.timing(queryReveal, {
      toValue: target,
      duration: target === 1 ? 420 : 360,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [query, queryInHeader, queryReveal, reducedMotion]);

  const handleProductScrollBegin = () => {
    const shouldShowHeaderQuery = query.trim().length > 0;
    if (!productSearchExpanded && queryInHeader === shouldShowHeaderQuery) return;
    if (!reducedMotion) {
      LayoutAnimation.configureNext({
        duration: 360,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
        create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
        delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      });
    }
    setProductSearchExpanded(false);
    setQueryInHeader(shouldShowHeaderQuery);
  };

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(id);
  }, [query]);

  // Las categorías son de CADA súper → al cambiar de súper el filtro deja de
  // tener sentido y se limpia (precio/orden sí sobreviven, son universales).
  useEffect(() => { setCategory((active) => active.length ? [] : active); }, [store]);

  // View mode controlado: el toggle vive en la fila de búsqueda (ambos modos).
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [chromeH, setChromeH] = useState(0);

  const facets = useFeedCategories('new', store, stores, region, postalCode, lidlStoreId, filterOpen, category);
  const search = debouncedQuery.trim().length >= 2 ? debouncedQuery.trim() : '';
  const feed = useMemo<StoreFeed<UIProduct, number>>(() => {
    const filters = (key: CatalogStore): NewProductFilters => ({
      search, glutenOnly: glutenOnly || undefined,
      categories: store === 'all' ? storeCategories(category, key) : category,
      priceMin: priceRange != null ? PRICE_RANGES[priceRange].min : null,
      priceMax: priceRange != null ? PRICE_RANGES[priceRange].max : null,
      sort, pricePerUnitSort,
    });
    const requested = stores.map(({ key }) => key).filter((key) => store === 'all'
      ? (!filterStores.length || filterStores.includes(key)) && (!category.length || storeCategories(category, key).length > 0)
      : key === store);
    return {
      stores: requested,
      key: (p) => `${p.store}:${p.id}`,
      compare: (a, b) => {
        const order = pricePerUnitSort ?? sort;
        if (!order) return search ? relevanceScore(b.name, search) - relevanceScore(a.name, search) : 0;
        const pa = pricePerUnitSort ? a.pricePerUnit : a.unitPrice;
        const pb = pricePerUnitSort ? b.pricePerUnit : b.unitPrice;
        if (pa == null || pb == null) return Number(pa == null) - Number(pb == null);
        return (order === 'asc' ? pa - pb : pb - pa) || compareNameBase(a.name, b.name);
      },
      peek: (key, limit) => {
        const page = peekWeeklyNewProducts(key, region, postalCode, limit, 0, filters(key), lidlStoreId);
        return page && offsetPage(page);
      },
      load: async (key, cursor, limit) => offsetPage(await fetchWeeklyNewProducts(
        key, region, postalCode, limit, cursor ?? 0, filters(key), lidlStoreId,
      )),
    };
  }, [store, stores, search, glutenOnly, category, priceRange, filterStores, sort,
    pricePerUnitSort, region, postalCode, lidlStoreId]);
  const { items: products, loading, loadingMore, error, loadMore, failedStores, retry } = useStoreFeed(feed, lang);

  const lockedUnitPriceSortButton = (direction: PriceSort) => (
    <TouchableOpacity
      key={direction}
      style={[
        styles.prodUnitSortLockedBtn,
        glassAvailable ? styles.prodUnitSortLockedBtnGlass : styles.prodUnitSortLockedBtnFallback,
        direction === 'asc' ? styles.prodUnitSortLockedBtnFirst : styles.prodUnitSortLockedBtnLast,
      ]}
      onPress={() => selectSortSegment(direction === 'asc' ? 'pricePerUnitAsc' : 'pricePerUnitDesc')}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={t(direction === 'asc' ? 'catalog.sortPricePerUnitAsc' : 'catalog.sortPricePerUnitDesc')}
      accessibilityHint={t('paywall.benefits.unitPriceText')}
    >
      <Text style={styles.prodUnitSortLockedText}>{direction === 'asc' ? '€/u↑' : '€/u↓'}</Text>
    </TouchableOpacity>
  );

  const lockedUnitPriceSortGroup = (
    <View style={[
      glassAvailable ? styles.prodUnitSortLockedBackgroundGlass : styles.prodUnitSortLockedBackgroundFallback,
      Platform.OS === 'android' && styles.prodUnitSortLockedBackgroundAndroid,
      glassAvailable && (scheme === 'dark'
        ? styles.prodUnitSortLockedBackgroundGlassDark
        : styles.prodUnitSortLockedBackgroundGlassLight),
    ]}>
      {glassAvailable && <View pointerEvents="none" style={styles.prodUnitSortLockedHighlight} />}
      <View style={[
        styles.prodUnitSortLockedButtons,
        glassAvailable ? styles.prodUnitSortLockedButtonsGlass : styles.prodUnitSortLockedButtonsFallback,
      ]}>
        {lockedUnitPriceSortButton('asc')}
        {lockedUnitPriceSortButton('desc')}
      </View>
    </View>
  );

  const fallbackSortSegments = (includeUnitPrice: boolean) => (
    <View style={[styles.viewToggle, styles.prodToggleDense]}>
      {(['priceAsc', 'priceDesc'] as const).map((segment) => (
        <TouchableOpacity
          key={segment}
          style={[styles.viewBtn, styles.prodViewBtn, activeSortSegment === segment && styles.viewBtnOn]}
          onPress={() => selectSortSegment(segment)}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t(segment === 'priceAsc' ? 'catalog.sortPriceAsc' : 'catalog.sortPriceDesc')}
        >
          <Ionicons name={segment === 'priceAsc' ? 'arrow-up' : 'arrow-down'} size={18} color={activeSortSegment === segment ? colors.white : colors.inkSoft} />
        </TouchableOpacity>
      ))}
      {includeUnitPrice && (['pricePerUnitAsc', 'pricePerUnitDesc'] as const).map((segment) => (
        <TouchableOpacity
          key={segment}
          style={[styles.viewBtn, styles.prodViewBtn, activeSortSegment === segment && styles.viewBtnOn]}
          onPress={() => selectSortSegment(segment)}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t(segment === 'pricePerUnitAsc' ? 'catalog.sortPricePerUnitAsc' : 'catalog.sortPricePerUnitDesc')}
        >
          <Text style={[styles.prodUnitSortText, { color: activeSortSegment === segment ? colors.white : colors.inkSoft }]}>
            {segment === 'pricePerUnitAsc' ? '€/u↑' : '€/u↓'}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  // Chrome de la pantalla (cabecera + selector + fila de búsqueda),
  // idéntico en ambos modos salvo el back sin caja sobre el cristal y el toggle
  // (SlidingSegments en glass / pastilla estática en fallback, como el catálogo).
  const chrome = (
    <>
      {/* Header */}
      <View style={[styles.header, { paddingTop: headerTop }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={glassAvailable ? styles.backBtnGlass : styles.backBtn}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={22} color={colors.ink} />
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>{t('newArrivals.title')}</Text>
        {storeOptions.length > 0 ? (
          <StoreDropdown stores={storeOptions} value={store} onChange={setStore} includeAll labeled />
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      <View style={styles.prodSearchBlock}>
        <View style={styles.prodSearchRow}>
          <View style={[
            styles.searchBar,
            styles.prodSearchBox,
            glassAvailable ? styles.prodSearchBoxGlass : styles.prodSearchBoxFallback,
            productSearchExpanded ? styles.prodSearchBoxExpanded : styles.prodSearchBoxCollapsed,
          ]}>
            <Ionicons name="search-outline" size={20} color={colors.inkSoft} />
            {productSearchExpanded ? (
              <>
                <TextInput
                  style={styles.searchInput}
                  placeholder={t('catalog.searchProducts')}
                  placeholderTextColor={colors.inkFaint}
                  value={query}
                  onChangeText={setQuery}
                  onFocus={() => setProductSearchFocus(true)}
                  onBlur={() => setProductSearchFocus(false)}
                  returnKeyType="search"
                  autoCorrect={false}
                  autoFocus
                />
                {query.length > 0 && (
                  <TouchableOpacity onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel={t('common.clear')}>
                    <Ionicons name="close-circle" size={18} color={colors.inkFaint} />
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <TouchableOpacity style={styles.prodSearchActivator} onPress={() => setProductSearchFocus(true)} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('catalog.searchProducts')} />
            )}
          </View>

          {!productSearchExpanded && (
            <>
              <View style={styles.prodSortGroup}>
                {unitPriceSortLocked ? (
                  <>
                    {glassAvailable || Platform.OS === 'android' ? (
                      <SlidingSegments
                        selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
                        compact dense emphasized transparentTrack={Platform.OS === 'android'}
                        segments={[
                          { key: 'priceAsc', icon: 'arrow-up', accessibilityLabel: t('catalog.sortPriceAsc') },
                          { key: 'priceDesc', icon: 'arrow-down', accessibilityLabel: t('catalog.sortPriceDesc') },
                        ]}
                        value={activeSortSegment}
                        onChange={selectSortSegment}
                      />
                    ) : fallbackSortSegments(false)}
                    {lockedUnitPriceSortGroup}
                  </>
                ) : glassAvailable || Platform.OS === 'android' ? (
                  <SlidingSegments
                    selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
                    compact dense emphasized transparentTrack={Platform.OS === 'android'}
                    segments={[
                      { key: 'priceAsc', icon: 'arrow-up', accessibilityLabel: t('catalog.sortPriceAsc') },
                      { key: 'priceDesc', icon: 'arrow-down', accessibilityLabel: t('catalog.sortPriceDesc') },
                      { key: 'pricePerUnitAsc', label: '€/u↑', accessibilityLabel: t('catalog.sortPricePerUnitAsc') },
                      { key: 'pricePerUnitDesc', label: '€/u↓', accessibilityLabel: t('catalog.sortPricePerUnitDesc') },
                    ]}
                    value={activeSortSegment}
                    onChange={selectSortSegment}
                  />
                ) : fallbackSortSegments(true)}
              </View>

              <CatalogFilterButton active={sheetFiltersActive} onPress={() => setFilterOpen(true)}
                accessibilityLabel={t('filters.a11yOpen')} />

              <View style={styles.prodViewGroup}>
                <ViewModeToggle value={viewMode} onChange={setViewMode} />
              </View>
            </>
          )}
        </View>
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden={!queryInHeader}
          importantForAccessibility={queryInHeader ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.prodSearchQueryClip,
            {
              height: queryReveal.interpolate({ inputRange: [0, 1], outputRange: [0, 28] }),
              opacity: queryReveal,
              transform: [{ translateY: queryReveal.interpolate({ inputRange: [0, 1], outputRange: [-3, 0] }) }],
            },
          ]}
        >
          <Text style={styles.prodSearchQuery} numberOfLines={1}>{query.trim()}</Text>
        </Animated.View>
      </View>
      <FeedRetry stores={failedStores} busy={loading || loadingMore} onRetry={retry} />
    </>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle={colors.statusBar} />

      {!glassAvailable && chrome}

      <StoreProductList
        products={products}
        loading={loading}
        error={error}
        emptyText={sheetFiltersActive || query.trim().length > 0 ? t('filters.noMatches') : t('newArrivals.empty')}
        errorText={t('newArrivals.error')}
        keepOrder
        onEndReached={loadMore}
        loadingMore={loadingMore}
        topInset={glassAvailable ? chromeH : 0}
        hideToolbar
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        roundedCards
        showStoreLogo={store === 'all'}
        badgeLabel={t('newArrivals.badge')}
        onScrollBeginDrag={handleProductScrollBegin}
      />

      {/* Hoja de filtros: categoría / precio / orden, aplica en vivo. */}
      <ProductFilterSheet
        animateOptions
        visible={filterOpen}
        glutenOnly={glutenOnly}
        onGlutenOnlyChange={setGlutenOnly}
        onClose={() => setFilterOpen(false)}
        {...facets}
        category={category}
        onCategory={setCategory}
        priceRange={priceRange}
        onPriceRange={setPriceRange}
        sort={sort}
        onSort={(value) => {
          setSort(value);
          if (value) setPricePerUnitSort(null);
        }}
        pricePerUnitSort={pricePerUnitSort}
        onPricePerUnitSort={(value) => {
          setPricePerUnitSort(value);
          if (value) setSort(null);
        }}
        appearance="plus"
        showCategoryIcons
        showSortControls={false}
        stores={store === 'all' ? stores.map((item) => ({ value: item.key, label: item.name })) : []}
        selectedStores={filterStores}
        onStores={(values) => setFilterStores(values as CatalogStore[])}
      />

      <PaywallModal visible={sortPaywallVisible} onClose={() => setSortPaywallVisible(false)} />

      {/* Chrome de cristal: al FINAL del árbol para pintarse encima; la lista
          se refracta al pasar por debajo. El StoreDropdown puede seguir dentro
          (el cristal arranca en y=0 → su onLayout sigue dando coords de pantalla). */}
      {glassAvailable && (
        <View style={styles.chrome} onLayout={(e) => setChromeH(e.nativeEvent.layout.height)}>
          <GlassSurface style={styles.chromeGlass} fallbackColor={colors.paper}>
            {chrome}
          </GlassSurface>
        </View>
      )}
    </View>
  );
}

const themedStyles = () => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.paper },

  // ── Header (Catálogo + flecha de volver) ──────────────────────
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingBottom: 10, gap: 10,
  },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center', justifyContent: 'center',
  },
  // Sobre el cristal, sin caja (evita glass anidado; como en Cambios de precios).
  backBtnGlass: {
    width: 38, height: 38,
    alignItems: 'center', justifyContent: 'center',
  },
  title: {
    flex: 1, minWidth: 0, fontSize: 20, fontFamily: fonts.bold,
    color: colors.ink, letterSpacing: -0.3,
  },
  headerSpacer: { width: 38, height: 38 },

  // ── Fila de productos (mismo diseño que Catálogo/Ofertas) ─────
  filterBtn: {
    width: 44, height: 44, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  filterBtnOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colors.white,
    paddingHorizontal: 16, gap: 11, borderRadius: 16,
    borderWidth: 1, borderColor: colors.border,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
  },
  searchInput: {
    flex: 1, fontSize: 14, color: colors.ink, padding: 0,
    fontFamily: fonts.medium,
  },
  // Toggle lista/cuadrícula en fallback (misma pastilla que el catálogo).
  viewToggle: {
    flexDirection: 'row', gap: 5,
    backgroundColor: colors.surfaceAlt,
    padding: 5, borderRadius: 14,
  },
  viewBtn: {
    width: 40, height: 40, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
  },
  viewBtnOn: {
    backgroundColor: colors.accent,
    shadowColor: colors.accent, shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  prodSearchBlock: { marginHorizontal: 16, marginBottom: 8 },
  prodSearchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  prodSearchQueryClip: { overflow: 'hidden' },
  prodSearchQuery: {
    marginTop: 4, fontSize: 13, lineHeight: 20,
    fontFamily: fonts.medium, fontStyle: 'italic', color: colors.inkSoft,
  },
  prodSearchBox: { marginHorizontal: 0, marginBottom: 0, minWidth: 0, paddingVertical: 0, borderRadius: 999 },
  prodSearchBoxExpanded: { flex: 1 },
  prodSearchBoxCollapsed: { width: 40, height: 40, paddingHorizontal: 0, gap: 0, justifyContent: 'center' },
  prodSearchBoxGlass: { height: 40 },
  prodSearchBoxFallback: { height: 44 },
  prodSearchActivator: { ...StyleSheet.absoluteFill },
  prodSortGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  prodViewGroup: { alignItems: 'center', justifyContent: 'center' },
  prodToggleDense: { padding: 3, gap: 3, borderRadius: 12 },
  prodViewBtn: { width: 32, height: 38, borderRadius: 9 },
  prodUnitSortText: { fontSize: 10, fontFamily: fonts.bold },
  prodUnitSortLockedBackgroundGlass: {
    width: 72, height: 40, borderRadius: 20, borderWidth: 1,
    shadowColor: '#000', shadowOpacity: 0.11, shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 }, elevation: 3,
  },
  prodUnitSortLockedBackgroundGlassLight: { backgroundColor: 'rgba(255,255,255,0.38)', borderColor: 'rgba(43,37,33,0.10)' },
  prodUnitSortLockedBackgroundGlassDark: { backgroundColor: 'rgba(255,255,255,0.12)', borderColor: 'rgba(255,255,255,0.20)' },
  prodUnitSortLockedHighlight: {
    position: 'absolute', top: 1, left: 10, right: 10, height: 1, borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.58)',
  },
  prodUnitSortLockedBackgroundFallback: {
    width: 73, height: 44, borderRadius: 12, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surfaceAlt,
  },
  prodUnitSortLockedBackgroundAndroid: { borderWidth: 0, backgroundColor: 'transparent' },
  prodUnitSortLockedButtons: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  prodUnitSortLockedButtonsGlass: { padding: 3 },
  prodUnitSortLockedButtonsFallback: { padding: 3, gap: 3 },
  prodUnitSortLockedBtn: { width: 32, alignItems: 'center', justifyContent: 'center' },
  prodUnitSortLockedBtnGlass: { height: 32 },
  prodUnitSortLockedBtnFallback: { height: 38, borderRadius: 9 },
  prodUnitSortLockedBtnFirst: { borderTopLeftRadius: 17, borderBottomLeftRadius: 17 },
  prodUnitSortLockedBtnLast: { borderTopRightRadius: 17, borderBottomRightRadius: 17 },
  prodUnitSortLockedText: {
    fontSize: 10, lineHeight: 12, fontFamily: fonts.bold,
    color: colors.accent, textAlign: 'center', includeFontPadding: false,
  },

  // ── Chrome de cristal (solo glassAvailable, F3) ───────────────
  chrome: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  chromeGlass: {
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
});
