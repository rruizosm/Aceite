import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused, useNavigation, type NavigationProp } from '@react-navigation/native';
import { PANTRY_SEARCH_PAGE_SIZE, PANTRY_STORES, searchPantryProducts, type PantryCatalogProduct, type PantryStore } from '../api/pantry';
import { fetchCategories } from '../api/mercadona';
import { fetchAmetllerCategoryTree, fetchBonareaCategoryTree, fetchBonpreuCategoryTree, fetchCarrefourCategoryTree, fetchLidlCategoryTree } from '../api/catalog';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { CATALOG_STORES, CATALOG_STORE_KEYS, storesWithLidlSecond } from '../constants/stores';
import { storeInRegion, storesForRegion } from '../constants/regions';
import { catalogStoreRequiresPlus } from '../constants/limits';
import { useTranslation } from '../context/LanguageContext';
import { useProfile } from '../context/ProfileContext';
import { useCatalogStore } from '../context/CatalogStoreContext';
import { useThemedStyles } from '../context/ThemeContext';
import { useHeaderTopPadding } from '../hooks/useHeaderTopPadding';
import { useTabBarBottomPadding } from '../hooks/useTabBarBottomPadding';
import { isPantryImageUrl, type PantryProduct, type PantryPurchaseProduct, type PantrySection } from '../lib/pantryLayout';
import type { UIProduct } from '../lib/productAdapters';
import CatalogBrowserStack from '../navigation/CatalogBrowserStack';
import { openCatalogCategory } from '../navigation/openCatalogCategory';
import type { CatalogStackParamList } from '../types';
import { sortByName } from '../lib/sort';
import StoreProductList, { ProductSelectionContext, type ProductSelection } from './StoreProductList';
import StoreDropdown from './StoreDropdown';
import CatalogSearchField from './CatalogSearchField';
import { CatalogCategoryActions, CatalogCategoryRow, type CatRow } from './CatalogCategoryRow';
import CatalogTabSelector, { type CatalogTab } from './CatalogTabSelector';
import CatalogFilterButton from './CatalogFilterButton';
import CatalogFilterSheet from './CatalogFilterSheet';
import { GLUTEN_FILTER_STORES } from '../constants/glutenFilterStores';
import GlassSurface, { glassAvailable } from './GlassSurface';
import { catalogBrowserStyles } from './catalogBrowserStyles';
import ViewModeToggle, { type ViewMode } from './ViewModeToggle';
import HistoryScreen from '../screens/HistoryScreen';

interface Category { id: string; name: string; children?: Category[] }
type PickerProps = {
  onConfirm: (products: readonly PantryProduct[]) => boolean;
  onAddPurchase: (products: readonly PantryPurchaseProduct[]) => boolean;
  onClose: () => void;
  section?: PantrySection;
};

const productKey = (product: UIProduct) => `${product.store}:${product.id}`;
const canSelect = (product: UIProduct) => isPantryImageUrl(product.imageUrl);
const hasPantryData = (product: UIProduct): product is PantryCatalogProduct => 'illustrationUrl' in product;

export default function PantryProductPicker({ onConfirm, onAddPurchase, onClose, section = 'pantry' }: PickerProps) {
  const styles = useThemedStyles(catalogBrowserStyles);
  const ownStyles = useThemedStyles(themedStyles);
  const { t, lang } = useTranslation();
  const { profile } = useProfile();
  const focused = useIsFocused();
  const bottomPad = useTabBarBottomPadding(20);
  const [selected, setSelected] = useState<Map<string, UIProduct>>(() => new Map());
  const [purchasesOpen, setPurchasesOpen] = useState(false);
  const [confirmError, setConfirmError] = useState<'space' | 'catalog' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const pendingConfirmation = useRef<AbortController | null>(null);

  useEffect(() => () => pendingConfirmation.current?.abort(), []);
  useEffect(() => {
    if (!focused) pendingConfirmation.current?.abort();
  }, [focused]);

  const close = useCallback(() => {
    pendingConfirmation.current?.abort();
    onClose();
  }, [onClose]);

  const onSelect = useCallback((product: UIProduct) => {
    if (pendingConfirmation.current || !canSelect(product)) return;
    setConfirmError(null);
    setSelected((previous) => {
      const next = new Map(previous);
      const key = productKey(product);
      if (next.has(key)) next.delete(key);
      else next.set(key, product);
      return next;
    });
  }, []);

  const selection = useMemo<ProductSelection>(() => ({
    selectedKeys: new Set(selected.keys()),
    allowDeselect: true,
    bottomInset: purchasesOpen || selected.size === 0 ? bottomPad : 0,
    actionAppearance: 'glass',
    accessibilityLabel: (product) => t(selected.has(productKey(product))
      ? 'pantry.deselectNamedProduct' : 'pantry.selectNamedProduct', { name: product.name }),
    onSelect,
    canSelect,
  }), [bottomPad, onSelect, purchasesOpen, selected, t]);

  const confirm = async () => {
    if (pendingConfirmation.current || !selected.size) return;
    Keyboard.dismiss();
    const controller = new AbortController();
    pendingConfirmation.current = controller;
    setConfirmError(null);
    setConfirming(true);
    try {
      const products = [...selected.values()];
      const catalogIds = new Map<PantryStore, string[]>();
      for (const product of products) {
        if (hasPantryData(product)) continue;
        const ids = catalogIds.get(product.store) ?? [];
        ids.push(product.id);
        catalogIds.set(product.store, ids);
      }
      const details = new Map<string, PantryCatalogProduct>();
      await Promise.all([...catalogIds].map(async ([store, ids]) => {
        for (let start = 0; start < ids.length; start += PANTRY_SEARCH_PAGE_SIZE) {
          const { products } = await searchPantryProducts('', lang, 0, controller.signal, {
            store, region: profile?.region, postalCode: profile?.postalCode, lidlStoreId: profile?.lidlStoreId,
            productIds: ids.slice(start, start + PANTRY_SEARCH_PAGE_SIZE),
          });
          for (const product of products) details.set(productKey(product), product);
        }
      }));
      if (controller.signal.aborted) return;

      const stock = products.map((product): PantryProduct => {
        const entry = hasPantryData(product) ? product : details.get(productKey(product));
        const image = entry?.imageUrl ?? product.imageUrl!;
        const metaLabel = entry ? entry.metaLabel : product.metaLabel;
        const shelfEligible = entry ? entry.shelfEligible : false;
        return {
          id: product.id, name: product.name, store: product.store,
          illustrationUrl: entry?.illustrationUrl ?? image,
          originalImageUrl: image,
          ...(shelfEligible !== undefined ? { shelfEligible } : {}),
          ...(metaLabel ? { metaLabel } : {}),
        };
      });
      if (!onConfirm(stock)) setConfirmError('space');
    } catch {
      if (!controller.signal.aborted) setConfirmError('catalog');
    } finally {
      controller.abort();
      pendingConfirmation.current = null;
      setConfirming(false);
    }
  };

  const renderHome = () => <PantryProductPickerHome section={section} onAddPurchase={onAddPurchase}
    onClose={close} selection={selection} purchasesOpen={purchasesOpen} setPurchasesOpen={setPurchasesOpen} />;

  return <KeyboardAvoidingView style={ownStyles.modalRoot} behavior="padding"
    testID="pantry-picker-sheet" accessibilityViewIsModal>
    <ProductSelectionContext.Provider value={selection}>
      <CatalogBrowserStack renderHome={renderHome} />
    </ProductSelectionContext.Provider>
    {!purchasesOpen && confirmError && <Text style={[styles.errorText, ownStyles.spaceError]} accessibilityRole="alert">
      {t(confirmError === 'space' ? 'pantry.noSpace' : 'pantry.searchError')}
    </Text>}
    {!purchasesOpen && selected.size > 0 && <GlassSurface style={[ownStyles.confirmBar, { paddingBottom: bottomPad }]}
      fallbackColor={colors.paper}>
      <Pressable testID="pantry-confirm-products" accessibilityRole="button"
        accessibilityState={{ busy: confirming, disabled: confirming }}
        disabled={confirming} style={ownStyles.confirmButton} onPress={() => void confirm()}>
        {confirming ? <ActivityIndicator color={colors.white} /> :
          <Text style={ownStyles.confirmText}>{t(section === 'fridge' ? 'pantry.confirmFridgeProducts' : 'pantry.confirmProducts')}</Text>}
      </Pressable>
    </GlassSurface>}
  </KeyboardAvoidingView>;
}

function PantryProductPickerHome({ onAddPurchase, onClose, section, selection, purchasesOpen, setPurchasesOpen }:
  Pick<PickerProps, 'onAddPurchase' | 'onClose'> & {
    section: PantrySection;
    selection: ProductSelection;
    purchasesOpen: boolean;
    setPurchasesOpen: (open: boolean) => void;
  }) {
  const styles = useThemedStyles(catalogBrowserStyles);
  const ownStyles = useThemedStyles(themedStyles);
  const { width, fontScale } = useWindowDimensions();
  const { t, lang } = useTranslation();
  const { profile, isPremium, loading: profileLoading } = useProfile();
  const { favoriteStore, glutenOnly, setGlutenOnly } = useCatalogStore();
  const focused = useIsFocused();
  const navigation = useNavigation<NavigationProp<CatalogStackParamList>>();
  const headerTop = useHeaderTopPadding(52);
  const bottomPad = useTabBarBottomPadding(20);
  const [store, setStore] = useState<PantryStore>(() =>
    favoriteStore && PANTRY_STORES.some((item) => item === favoriteStore) ? favoriteStore : 'mercadona');
  const storeChosenManually = useRef(false);
  const [tab, setTab] = useState<CatalogTab>('productos');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [query, setQuery] = useState('');
  const [catQuery, setCatQuery] = useState('');
  const [categoryActions, setCategoryActions] = useState<CatRow | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [chromeHeight, setChromeHeight] = useState(0);
  const [products, setProducts] = useState<PantryCatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [catsLoading, setCatsLoading] = useState(false);
  const [catsError, setCatsError] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const version = useRef(0);
  const nextOffset = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);
  const lidlStoreId = profile?.lidlStoreId ?? null;
  const region = profile?.region ?? null;
  const postalCode = profile?.postalCode ?? null;
  const stores = useMemo(() => {
    const preferred = (profile?.catalogStores ?? CATALOG_STORE_KEYS).filter(key => storeInRegion(key, region, postalCode));
    const enabled = preferred.length ? preferred : storesForRegion(region, postalCode);
    return storesWithLidlSecond(CATALOG_STORES.filter(item => enabled.includes(item.key) && PANTRY_STORES.some(key => key === item.key)));
  }, [profile?.catalogStores, region, postalCode]);
  const accessibleStores = useMemo(() => stores.filter(item => !catalogStoreRequiresPlus(item.key, isPremium)), [stores, isPremium]);
  const topInset = glassAvailable ? chromeHeight : 0;
  const options = useMemo(() => ({ store, region, lidlStoreId, postalCode: profile?.postalCode,
    glutenOnly: glutenOnly && GLUTEN_FILTER_STORES.has(store) }), [store, region, lidlStoreId, profile?.postalCode, glutenOnly]);

  // El favorito puede llegar de AsyncStorage después de montar el selector.
  useEffect(() => {
    if (profileLoading || storeChosenManually.current || !favoriteStore
      || !accessibleStores.some(item => item.key === favoriteStore)
      || (favoriteStore === 'lidl' && !lidlStoreId)) return;
    setStore(favoriteStore as PantryStore);
    setCatQuery('');
  }, [favoriteStore, accessibleStores, lidlStoreId, profileLoading]);

  useEffect(() => {
    if (profileLoading || accessibleStores.some(item => item.key === store)) return;
    const fallback = accessibleStores[0];
    if (fallback) setStore(fallback.key as PantryStore);
  }, [accessibleStores, profileLoading, store]);

  useEffect(() => {
    const scope = ++version.current;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = null;
    setProducts([]); setLoading(true); setLoadingMore(false); setHasMore(false); setError(false);
    nextOffset.current = 0;
    const timer = setTimeout(() => {
      void searchPantryProducts(query, lang, 0, controller.signal, options).then((page) => {
        if (version.current !== scope || controller.signal.aborted) return;
        setProducts(page.products); setHasMore(page.hasMore);
        nextOffset.current = PANTRY_SEARCH_PAGE_SIZE;
      }).catch(() => {
        if (version.current === scope && !controller.signal.aborted) setError(true);
      }).finally(() => {
        if (version.current === scope && !controller.signal.aborted) setLoading(false);
      });
    }, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); moreRequest.current?.abort(); };
  }, [query, lang, options, attempt]);

  useEffect(() => {
    if (tab !== 'categorias') return;
    const controller = new AbortController();
    setCatsLoading(true); setCatsError(false); setCategories([]);
    const request = store === 'esclat' ? fetchBonpreuCategoryTree(controller.signal)
      : store === 'bonarea' ? fetchBonareaCategoryTree(controller.signal)
      : store === 'ametller' ? fetchAmetllerCategoryTree(controller.signal)
      : store === 'carrefour' ? fetchCarrefourCategoryTree(controller.signal)
      : store === 'lidl' ? fetchLidlCategoryTree(lidlStoreId, controller.signal)
      : store !== 'mercadona' ? import('../api/pantryListCatalog').then(api => api.fetchPantryListCategories(store, controller.signal, profile?.postalCode ?? null))
      : fetchCategories(controller.signal).then((roots) => roots.map((root) => ({
        id: String(root.id), name: root.name,
        children: root.categories.map((child) => ({ id: String(child.id), name: child.name })),
      })));
    void request.then((roots) => { if (!controller.signal.aborted) setCategories(roots); })
      .catch(() => { if (!controller.signal.aborted) setCatsError(true); })
      .finally(() => { if (!controller.signal.aborted) setCatsLoading(false); });
    return () => controller.abort();
  }, [store, tab, lang, lidlStoreId, attempt, profile?.postalCode]);

  const loadMore = async () => {
    if (loading || loadingMore || !hasMore || moreRequest.current) return;
    const scope = version.current;
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true); setError(false);
    try {
      const page = await searchPantryProducts(query, lang, nextOffset.current, controller.signal, options);
      if (version.current !== scope || controller.signal.aborted) return;
      setProducts((previous) => [...previous, ...page.products.filter((product) => !previous.some((p) => p.id === product.id))]);
      setHasMore(page.hasMore); nextOffset.current += PANTRY_SEARCH_PAGE_SIZE;
    } catch {
      if (version.current === scope && !controller.signal.aborted) setError(true);
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
      if (version.current === scope && !controller.signal.aborted) setLoadingMore(false);
    }
  };
  const changeStore = (next: PantryStore) => {
    if (!PANTRY_STORES.some((store) => store === next)) return;
    storeChosenManually.current = true;
    setStore(next); setCatQuery('');
  };
  const chrome = <>
    <View style={[styles.headerArea, { paddingTop: headerTop }]}>
      <View style={styles.titleWrap}>
        <View style={styles.titleIcon}><Ionicons name="library" size={15} color={colors.accent} /></View>
        <Text style={[styles.title, Platform.OS === 'android' && ownStyles.androidTitle]} accessibilityRole="header">{t(section === 'fridge' ? 'pantry.addFridgeProduct' : 'pantry.addProduct')}</Text>
      </View>
      {stores.length > 0 && <StoreDropdown stores={stores} value={store} onChange={changeStore} labeled />}
      <Pressable style={styles.pickerClose} accessibilityRole="button" accessibilityLabel={t('common.close')}
        testID="pantry-search-close" onPress={onClose}><Ionicons name="close" size={22} color={colors.ink} /></Pressable>
    </View>
    <View style={styles.controlsRow}>
      <CatalogTabSelector value={tab} onChange={(next) => {
        Keyboard.dismiss(); setSearchExpanded(false); setTab(next);
      }} showIcons={width >= 375 && fontScale <= 1.2} condensed={Platform.OS === 'android'} />
      <Pressable
        onPress={() => { Keyboard.dismiss(); setSearchExpanded(false); setPurchasesOpen(true); }}
        hitSlop={Platform.OS === 'android' ? { top: 4, bottom: 4 } : undefined}
        style={({ pressed }) => [ownStyles.purchasesBtn, Platform.OS === 'android' && ownStyles.androidPurchasesBtn, pressed && ownStyles.purchasesBtnPressed]}
        accessibilityRole="button" accessibilityLabel={t('pantry.myPurchases')} testID="pantry-my-purchases">
        <Text style={ownStyles.purchasesBtnText}>{t('pantry.myPurchases')}</Text>
      </Pressable>
    </View>
    {tab === 'categorias'
      ? <CatalogSearchField placeholder={t('catalog.searchCategories')} value={catQuery} onChange={setCatQuery} testID="pantry-category-search" />
      : <View style={styles.prodSearchBlock}>
        <View style={styles.prodSearchRow}>
          <CatalogSearchField product placeholder={t('catalog.searchProducts')} value={query} onChange={setQuery}
            expanded={searchExpanded} onFocus={() => setSearchExpanded(true)} onBlur={() => setSearchExpanded(false)} testID="pantry-search-input" />
          {!searchExpanded && <>
            {GLUTEN_FILTER_STORES.has(store) && <CatalogFilterButton active={glutenOnly}
              onPress={() => setFilterOpen(true)} accessibilityLabel={t('catalog.filterA11y')} />}
            <View style={styles.prodViewGroup}><ViewModeToggle value={viewMode} onChange={setViewMode} /></View>
          </>}
        </View>
        {!searchExpanded && !!query && <Text style={styles.prodSearchQuery} numberOfLines={1}>{query}</Text>}
      </View>}
  </>;
  const shownCategories = sortByName(categories.filter((item) =>
    item.name.toLowerCase().includes(catQuery.trim().toLowerCase())), (item) => item.name);
  const retry = <Pressable onPress={() => products.length && tab === 'productos' ? void loadMore() : setAttempt((n) => n + 1)}
    accessibilityRole="button" style={ownStyles.retry}><Text style={styles.retryText}>{t('common.retry')}</Text></Pressable>;
  const lidlNeedsStore = store === 'lidl' && !lidlStoreId;
  const goBack = () => purchasesOpen ? setPurchasesOpen(false) : onClose();
  useEffect(() => {
    if (!focused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (purchasesOpen) setPurchasesOpen(false); else onClose();
      return true;
    });
    return () => subscription.remove();
  }, [focused, purchasesOpen, onClose, setPurchasesOpen]);
  return <View style={ownStyles.body} onAccessibilityEscape={goBack}>
        {purchasesOpen ? <View style={{ flex: 1, paddingTop: Math.max(0, headerTop - 14), paddingBottom: bottomPad }}><HistoryScreen onBack={() => setPurchasesOpen(false)} onAddPantryPurchase={onAddPurchase} pantrySection={section} /></View> : <View style={ownStyles.body}>
          {glassAvailable ? <View style={[styles.chrome, { zIndex: 1 }]} onLayout={(event) => setChromeHeight(event.nativeEvent.layout.height)}>
            <GlassSurface style={styles.chromeGlass} fallbackColor={colors.paper}>{chrome}</GlassSurface>
          </View> : chrome}
          {lidlNeedsStore ? <View style={[styles.centerBox, { paddingTop: topInset }]}>
            <Text style={styles.errorText}>{t('catalog.lidlStoreRequiredInCatalog')}</Text>
          </View> : tab === 'categorias' ? catsLoading ? <View style={[styles.centerBox, { paddingTop: topInset }]}><ActivityIndicator color={colors.accent} /></View>
            : catsError ? <View style={[styles.centerBox, { paddingTop: topInset }]}><Text style={styles.errorText}>{t('pantry.searchError')}</Text>{retry}</View>
            : <FlatList data={shownCategories} keyExtractor={(item) => item.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
              contentContainerStyle={[styles.list, { paddingTop: topInset + 4, paddingBottom: bottomPad + 4 }]}
              ItemSeparatorComponent={() => <View style={{ height: 8 }} />} testID="pantry-category-results"
              ListEmptyComponent={<Text style={styles.errorText}>{t('pantry.noCategories')}</Text>}
              renderItem={({ item }) => <CatalogCategoryRow testID={`pantry-category-${item.id}`}
                onMore={setCategoryActions} category={{
                  store, refId: item.id, name: item.name, subcount: item.children?.length ?? 0,
                  onOpen: () => {
                    Keyboard.dismiss();
                    openCatalogCategory(navigation, store, { ...item, children: item.children ?? [] });
                  },
                }} />} />
            : error && !products.length ? <View style={[styles.centerBox, { paddingTop: topInset }]}><Text style={styles.errorText}>{t('pantry.searchError')}</Text>{retry}</View>
              : <>
                <StoreProductList products={products} loading={loading} hideToolbar roundedCards keepOrder compactSelection
                  viewMode={viewMode} onViewModeChange={setViewMode} topInset={topInset}
                  onEndReached={error ? undefined : () => void loadMore()} loadingMore={loadingMore}
                  emptyText={t('pantry.noResults')}
                  onScrollBeginDrag={() => { Keyboard.dismiss(); setSearchExpanded(false); }}
                  selection={selection} />
                {error && <View style={ownStyles.moreError}><Text style={styles.errorText}>{t('pantry.searchError')}</Text>{retry}</View>}
          </>}
        </View>}
        {categoryActions && <CatalogCategoryActions category={categoryActions} onClose={() => setCategoryActions(null)} />}
        <CatalogFilterSheet visible={filterOpen} onClose={() => setFilterOpen(false)}
          glutenOnly={glutenOnly} onGlutenOnlyChange={setGlutenOnly} />
  </View>;
}

const themedStyles = () => StyleSheet.create({
  modalRoot: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.paper },
  body: { flex: 1, minHeight: 0 },
  androidTitle: { fontSize: 16, includeFontPadding: false },
  confirmBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 12 },
  spaceError: { paddingHorizontal: 16, paddingTop: 8 },
  confirmButton: { minHeight: 44, flex: 1, borderRadius: 22, backgroundColor: colors.accent,
    paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  confirmText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white, textAlign: 'center' },
  purchasesBtn: {
    minHeight: 44, maxWidth: '34%', paddingHorizontal: 12, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border,
  },
  purchasesBtnPressed: { backgroundColor: colors.accentLight },
  androidPurchasesBtn: { minHeight: 36, borderRadius: 18 },
  purchasesBtnText: { fontSize: 13, fontFamily: fonts.semibold, color: colors.accent, textAlign: 'center' },
  retry: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  moreError: { padding: 8, backgroundColor: colors.paper },
});
