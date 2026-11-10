import { usePendingNavigation } from '../context/FloatingNavigationContext';
import type { ViewInstance } from 'react-native';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BlurTargetView } from 'expo-blur';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Animated as NativeAnimated, Alert, SectionList, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { PagerGestureContext } from '../components/bottom-tabs-pager/PagerGestureContext';
import PaywallModal from '../components/PaywallModal';
import { FREE_PANTRY_SHELF_LIMIT, limitsApply } from '../constants/limits';
import PantryPendingPopover from '../components/PantryPendingPopover';
import PantryProductPicker from '../components/PantryProductPicker';
import PantryShelf, { type PantryPendingDrop, type PantryPendingMove } from '../components/PantryShelf';
import PantryPendingProduct from '../components/PantryPendingProduct';
import PantryImageBoundsProbe from '../components/PantryImageBoundsProbe';
import PantryNoteButton from '../components/PantryNoteButton';
import PantryExpiryAlarm from '../components/PantryExpiryAlarm';
import { fetchAmetllerProduct, fetchBonareaProduct, fetchBonpreuProduct, fetchCarrefourProduct, fetchLidlProduct, fetchProductMirror } from '../api/catalog';
import { fetchProduct } from '../api/mercadona';
import { useCart } from '../context/CartContext';
import PantryProductFocus from '../components/PantryProductFocus';
import StoreProductModal from '../components/StoreProductModal';
import PantryWoodBackground from '../components/PantryWoodBackground';
import PantryFridge from '../components/PantryFridge';
import SlidingSegments from '../components/SlidingSegments';
import PantryCupboardIcon from '../components/PantryCupboardIcon';
import ProductImage from '../components/ProductImage';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { CATALOG_STORES } from '../constants/stores';
import { useTranslation } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useProfile } from '../context/ProfileContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useTabBarBottomPadding } from '../hooks/useTabBarBottomPadding';
import { usePantryInventory } from '../hooks/usePantryInventory';
import { usePantryToday } from '../hooks/usePantryToday';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { prefetchPantryImages } from '../lib/prefetchProductImages';
import { syncPantryExpiryNotifications } from '../lib/pantryExpiryNotifications';
import { arrangePantryItems, clampPantryPlacement, defaultPantryPlacement, findPantryPlacementInGroup, pantryShelfGroupIndex, pantryShelfIndex, pantryExpiryStatus,
  insertPantryPlacement, isPantryExpiryDate, isPantryImageUrl, pantryQuantity, PANTRY_MAX_NOTES_LENGTH, PANTRY_MAX_LOCATION_LENGTH,
  type PantryItem, type PantryPlacement, type PantryProduct, type PantryPurchaseProduct, type PantrySection, type PantryShelfLabel } from '../lib/pantryLayout';

const PANTRY_ACTION_TOUCH_SIZE = 44;
const PANTRY_ACTION_VISUAL_SIZE = 34.32;
const PANTRY_ACTION_NAV_GAP = 10;
const PENDING_STORE_LOGOS: Record<string, number> = {
  Mercadona: require('../../assets/stores/mercadona.png'),
  Lidl: require('../../assets/stores/lidl.png'),
  BonArea: require('../../assets/stores/bonarea.png'),
};

export default function PantryScreen() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { activeCart, hydrated } = useCart();
  const groupId = hydrated ? activeCart?.groupId ?? null : null;
  const styles = useThemedStyles(themedStyles);
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const bottomPadding = useTabBarBottomPadding(16);
  // Remount before rendering another group's data or accepting a stale picker callback.
  if (!hydrated) return null;
  if (!groupId) return <View testID="pantry-no-active-group" style={[styles.container,
    { paddingTop: insets.top, paddingBottom: bottomPadding }]}>
    <ScrollView contentContainerStyle={styles.noGroupContent}>
      <Ionicons name="people-outline" size={48} color={colors.inkFaint} />
      <Text accessibilityRole="header" style={styles.noGroupTitle}>{t('pantry.noGroupTitle')}</Text>
      <Text style={styles.noGroupText}>{t('pantry.noGroupText')}</Text>
    </ScrollView>
  </View>;
  return <PantryScreenContent key={`${userId ?? 'signed-out'}:${groupId}`} userId={userId} groupId={groupId} />;
}

export function PantryScreenContent({ userId, groupId }: { userId: string | null; groupId: string }) {
  const today = usePantryToday();
  const styles = useThemedStyles(themedStyles);
  const { scheme } = useTheme();
  const { t } = useTranslation();
  const backgroundRef = useRef<ViewInstance>(null);
  const rootRef = useRef<ViewInstance>(null);
  const dropViewportRef = useRef<ViewInstance>(null);
  const overlayOrigin = useRef({ x: 0, y: 0 });
  const dragPosition = useRef(new NativeAnimated.ValueXY()).current;
  const pantryDropRef = useRef<PantryPendingDrop | null>(null);
  const fridgeDropRef = useRef<PantryPendingDrop | null>(null);
  const pantryMoveRef = useRef<PantryPendingMove | null>(null);
  const fridgeMoveRef = useRef<PantryPendingMove | null>(null);
  const dragSession = useRef<{ item: PantryItem; section: PantrySection; view: 'cupboard' | 'list'; point: { x: number; y: number } } | null>(null);
  const [draggedProduct, setDraggedProduct] = useState<PantryItem | null>(null);
  const { activeCart, addToActiveCart } = useCart();
  const { profile, isPremium } = useProfile();
  const maxShelfCount = limitsApply(isPremium) ? FREE_PANTRY_SHELF_LIMIT : Infinity;
  const [paywallVisible, setPaywallVisible] = useState(false);
  const insets = useSafeAreaInsets();
  const bottomPadding = useTabBarBottomPadding(16);
  const tabBarOffset = useTabBarBottomPadding(0);
  // Stable, independent stores: switching tabs never rehydrates one section into the other.
  const pantry = usePantryInventory(userId, 'pantry', groupId, maxShelfCount);
  const fridge = usePantryInventory(userId, 'fridge', groupId, maxShelfCount);
  const pantryItems = pantry.items;
  const fridgeItems = fridge.items;
  useEffect(() => {
    if (!userId || !pantry.ready || !fridge.ready) return;
    void syncPantryExpiryNotifications(userId, { groupId, pantry: { items: pantryItems }, fridge: { items: fridgeItems } });
  }, [userId, groupId, pantry.ready, pantryItems, fridge.ready, fridgeItems]);
  const [section, setSection] = useState<PantrySection>('pantry');
  const { items, shelfCount, ready, loadError, saveError, conflict, update, retryLoad, retrySave } = section === 'pantry' ? pantry : fridge;
  const [fridgeVisited, setFridgeVisited] = useState(false);
  useEffect(() => {
    if (!pantry.ready || !fridge.ready || fridgeVisited) return;
    const task = requestIdleCallback(() => setFridgeVisited(true));
    return () => cancelIdleCallback(task);
  }, [pantry.ready, fridge.ready, fridgeVisited]);
  const pantryPhotoKey = JSON.stringify([...new Set(pantry.items.map(item => item.product.illustrationUrl))]);
  const fridgePhotoKey = JSON.stringify([...new Set(fridge.items.map(item => item.product.illustrationUrl))]);
  useEffect(() => {
    if (!pantry.ready) return;
    return prefetchPantryImages(JSON.parse(pantryPhotoKey));
  }, [pantry.ready, pantryPhotoKey]);
  useEffect(() => {
    if (!fridge.ready) return;
    return prefetchPantryImages(JSON.parse(fridgePhotoKey));
  }, [fridge.ready, fridgePhotoKey]);
  const pantryImageUrls = useMemo<string[]>(() => JSON.parse(pantryPhotoKey), [pantryPhotoKey]);
  const fridgeImageUrls = useMemo<string[]>(() => JSON.parse(fridgePhotoKey), [fridgePhotoKey]);
  const [view, setView] = useState<'cupboard' | 'list'>('cupboard');
  const [listVisited, setListVisited] = useState<Record<PantrySection, boolean>>({ pantry: false, fridge: false });
  const [deletingProducts, setDeletingProducts] = useState(false);
  const deleteMode = useMemo(() => ({ section, enabled: deletingProducts, ready }), [section, deletingProducts, ready]);
  const deleteModeRef = useRef<typeof deleteMode | null>(deleteMode);
  deleteModeRef.current = deleteMode;
  useEffect(() => {
    deleteModeRef.current = deleteMode;
    return () => { deleteModeRef.current = null; };
  }, [deleteMode]);
  const [editingLabels, setEditingLabels] = useState(false);
  const editingLabelsRef = useRef<PantrySection | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pickerMounted, setPickerMounted] = useState(false);
  const pickerProgress = useRef(new NativeAnimated.Value(0)).current;
  const { height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const deleteExpansion = useRef(new NativeAnimated.Value(0)).current;
  useEffect(() => {
    const animation = NativeAnimated.timing(deleteExpansion, { toValue: deletingProducts ? 1 : 0,
      duration: reducedMotion ? 0 : 280, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [deleteExpansion, deletingProducts, reducedMotion]);
  useEffect(() => {
    if (searchOpen && !pickerMounted) {
      setPickerMounted(true);
      return;
    }
    if (!pickerMounted) return;
    const animation = NativeAnimated.timing(pickerProgress, {
      toValue: searchOpen ? 1 : 0,
      duration: reducedMotion ? 0 : 280,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !searchOpen) setPickerMounted(false);
    });
    return () => animation.stop();
  }, [searchOpen, pickerMounted, pickerProgress, reducedMotion]);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [addAt, setAddAt] = useState<{ section: PantrySection; placement: PantryPlacement | null } | null>(null);
  const [selection, setSelection] = useState<{ section: PantrySection; id: string; sourceRef?: RefObject<ViewInstance | null> } | null>(null);
  const [sourceHidden, setSourceHidden] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const select = useCallback((id: string, sourceRef?: RefObject<ViewInstance | null>) => {
    if (editingLabelsRef.current) return;
    setSourceHidden(false);
    setSelection({ section: 'pantry', id, sourceRef });
  }, []);
  const selectFridge = useCallback((id: string, sourceRef?: RefObject<ViewInstance | null>) => {
    if (editingLabelsRef.current) return;
    setSourceHidden(false);
    setSelection({ section: 'fridge', id, sourceRef });
  }, []);
  const closeFocus = useCallback(() => { setDetailOpen(false); setSelection(null); setSourceHidden(false); }, []);
  const hideSource = useCallback(() => setSourceHidden(true), []);
  const [noSpace, setNoSpace] = useState<PantrySection | null>(null);
  const pantryScene = useMemo(() => arrangePantryItems(pantry.items, pantry.shelfCount), [pantry.items, pantry.shelfCount]);
  const fridgeScene = useMemo(() => arrangePantryItems(fridge.items, fridge.shelfCount), [fridge.items, fridge.shelfCount]);
  const unplaced = useMemo(() => (section === 'pantry' ? pantryScene : fridgeScene).unplaced
    .filter(item => isPendingTrayProduct(item.product)), [section, pantryScene, fridgeScene]);
  const movePendingDrag = useCallback((x: number, y: number, instanceId?: string) => {
    if (instanceId && dragSession.current?.item.instanceId !== instanceId) return;
    dragPosition.setValue({ x: x - overlayOrigin.current.x, y: y - overlayOrigin.current.y });
    const session = dragSession.current;
    if (session) {
      session.point = { x, y };
      (session.section === 'pantry' ? pantryMoveRef : fridgeMoveRef).current?.(session.item, x, y);
    }
  }, [dragPosition]);
  const startPendingDrag = useCallback((item: PantryItem, x: number, y: number) => {
    if (!isPendingTrayProduct(item.product) || dragSession.current || editingLabelsRef.current || deletingProducts || view !== 'cupboard') return;
    const session = { item, section, view, point: { x, y } };
    dragSession.current = session;
    // Pager pages mount offscreen. Their onLayout origin is stale after the
    // tab slides into view, which could draw the held image outside the screen.
    // Measure now and only hide the tray when the floating image is positioned.
    const show = (left: number, top: number) => {
      if (dragSession.current !== session) return;
      overlayOrigin.current = { x: left, y: top };
      movePendingDrag(session.point.x, session.point.y);
      setDraggedProduct(item);
    };
    if (rootRef.current) rootRef.current.measureInWindow(show);
    else show(overlayOrigin.current.x, overlayOrigin.current.y);
  }, [deletingProducts, view, section, movePendingDrag]);
  const endPendingDrag = useCallback((x: number, y: number, success: boolean, instanceId: string) => {
    const session = dragSession.current;
    if (session && session.item.instanceId !== instanceId) return;
    const complete = () => {
      if (dragSession.current !== session) return;
      if (session) (session.section === 'pantry' ? pantryMoveRef : fridgeMoveRef).current?.(null);
      dragSession.current = null;
      setDraggedProduct(null);
    };
    if (!session || !success || editingLabelsRef.current) { complete(); return; }
    const viewport = dropViewportRef.current;
    if (!viewport) { complete(); return; }
    viewport.measureInWindow((left, top, width, height) => {
      if (dragSession.current !== session || x < left || x > left + width || y < top || y > top + height - bottomPadding) {
        complete(); return;
      }
      const drop = (session.section === 'pantry' ? pantryDropRef : fridgeDropRef).current;
      if (drop) drop(session.item, x, y, complete);
      else complete();
    });
  }, [bottomPadding]);
  useEffect(() => {
    pantryMoveRef.current?.(null);
    fridgeMoveRef.current?.(null);
    dragSession.current = null;
    setDraggedProduct(null);
  }, [section, view, editingLabels, deletingProducts]);
  useEffect(() => { if (!unplaced.length) setPendingOpen(false); }, [unplaced.length]);
  const place = usePlaceProduct(pantry, 'pantry', setNoSpace, editingLabelsRef);
  const placeFridge = usePlaceProduct(fridge, 'fridge', setNoSpace, editingLabelsRef);
  const pager = useContext(PagerGestureContext);
  const scrollGesture = useMemo(() => {
    const native = Gesture.Native();
    return pager ? native.requireExternalGestureToFail(pager) : native;
  }, [pager]);
  const pendingScrollGesture = useMemo(() => {
    const native = Gesture.Native();
    // En la bandeja horizontal, el scroll tiene prioridad sobre las pestañas.
    return pager ? native.blocksExternalGesture(pager) : native;
  }, [pager]);
  const listScrollGesture = useMemo(() => {
    const native = Gesture.Native();
    return pager ? native.requireExternalGestureToFail(pager) : native;
  }, [pager]);
  const fridgeListScrollGesture = useMemo(() => {
    const native = Gesture.Native();
    return pager ? native.requireExternalGestureToFail(pager) : native;
  }, [pager]);
  const pantryListSections = useMemo(() => pantrySectionsByStore([...pantryScene.placed, ...pantryScene.unplaced]), [pantryScene]);
  const fridgeListSections = useMemo(() => pantrySectionsByStore([...fridgeScene.placed, ...fridgeScene.unplaced]), [fridgeScene]);
  const kitchenLocationOptions = useMemo(() => {
    const locations = (selection?.section ?? section) === 'pantry' ? pantry.kitchenLocations : fridge.kitchenLocations;
    return locations ?? Array.from({ length: 3 }, (_, index) =>
      t('pantry.defaultKitchenLocation', { number: index + 1 }));
  }, [section, selection?.section, pantry.kitchenLocations, fridge.kitchenLocations, t]);
  const updateKitchenLocationOptions = (selection?.section ?? section) === 'pantry' ? pantry.setKitchenLocations : fridge.setKitchenLocations;
  const setKitchenLocationOptions = useCallback((options: string[], removedIndex?: number) =>
    updateKitchenLocationOptions(options, kitchenLocationOptions, removedIndex), [updateKitchenLocationOptions, kitchenLocationOptions]);
  const changeView = useCallback((next: 'cupboard' | 'list') => {
    closeFocus();
    setPendingOpen(false);
    if (next === 'list') setListVisited((previous) => ({ ...previous, [section]: true }));
    setView(next);
  }, [closeFocus, section]);
  const { update: updatePantry } = pantry;
  const { update: updateFridge } = fridge;
  const removePantryProduct = useCallback((id: string) => {
    updatePantry((previous) => previous.filter((item) => item.instanceId !== id));
    setNoSpace(null);
  }, [updatePantry]);
  const removeFridgeProduct = useCallback((id: string) => {
    updateFridge((previous) => previous.filter((item) => item.instanceId !== id));
    setNoSpace(null);
  }, [updateFridge]);
  const renderListItem = useCallback(({ item }: { item: PantryItem }) => <PantryListRow
    item={item} today={today} onSelect={select} disabled={editingLabels} notesEnabled={section === 'pantry' && view === 'list' && !searchOpen}
    onRemove={deletingProducts ? removePantryProduct : undefined} />, [today, select, editingLabels, section, view, searchOpen, deletingProducts, removePantryProduct]);
  const renderFridgeListItem = useCallback(({ item }: { item: PantryItem }) => <PantryListRow
    item={item} today={today} onSelect={selectFridge} disabled={editingLabels} section="fridge"
    notesEnabled={section === 'fridge' && view === 'list' && !searchOpen}
    onRemove={deletingProducts ? removeFridgeProduct : undefined} />, [today, selectFridge, editingLabels, section, view, searchOpen, deletingProducts, removeFridgeProduct]);
  const selectedSection = selection?.section ?? section;
  const selectedInventory = selectedSection === 'pantry' ? pantry : fridge;
  const selected = selection ? selectedInventory.items.find((item) => item.instanceId === selection.id) : undefined;
  const selectedShelfCount = selectedInventory.shelfCount;
  const selectedShelfLabels = selectedInventory.shelfLabels;
  const selectedShelfGroup = selected && !selected.pendingPlacement
    ? pantryShelfGroupIndex(pantryShelfIndex(selected, selectedShelfCount), selectedShelfCount, selectedShelfLabels) : null;
  const changeSelectedShelf = (groupIndex: number): boolean => {
    if (!selected || !selectedInventory.ready || editingLabelsRef.current) return false;
    let moved = false;
    selectedInventory.update((previous) => {
      const item = previous.find(entry => entry.instanceId === selected.instanceId);
      if (!item || pantryShelfGroupIndex(groupIndex, selectedShelfCount, selectedShelfLabels) !== groupIndex) return previous;
      if (!item.pendingPlacement && pantryShelfGroupIndex(pantryShelfIndex(item, selectedShelfCount), selectedShelfCount, selectedShelfLabels) === groupIndex) {
        moved = true;
        return previous;
      }
      const occupied = arrangePantryItems(previous, selectedShelfCount).placed.filter(entry => entry.instanceId !== item.instanceId);
      const placement = findPantryPlacementInGroup(item, occupied, groupIndex, selectedShelfCount, selectedShelfLabels);
      if (!placement) return previous;
      moved = true;
      return previous.map(entry => {
        if (entry.instanceId !== item.instanceId) return entry;
        const next = { ...entry, ...placement, manualPosition: true as const };
        delete next.pendingPlacement;
        delete next.awaitingPlacement;
        return next;
      });
    });
    if (moved) setNoSpace(null);
    return moved;
  };
  const otherSection = selectedSection === 'pantry' ? 'fridge' : 'pantry';
  const otherInventory = otherSection === 'fridge' ? fridge : pantry;
  const changeSelectedSection = () => {
    if (!selected || !selectedInventory.ready || !otherInventory.ready || editingLabelsRef.current) return;
    let moved = false;
    otherInventory.update(previous => {
      if (previous.some(entry => entry.instanceId === selected.instanceId)) return previous;
      moved = true;
      return [...previous, { ...selected, pendingPlacement: true, awaitingPlacement: true }];
    });
    if (!moved) return;
    selectedInventory.update(previous => previous.filter(entry => entry.instanceId !== selected.instanceId));
    setNoSpace(null);
    setSourceHidden(false);
    setDetailOpen(false);
    setSelection({ section: otherSection, id: selected.instanceId });
  };
  const changeSelectedOtherShelf = (groupIndex: number): boolean => {
    if (!selected || !selectedInventory.ready || !otherInventory.ready || editingLabelsRef.current) return false;
    if (pantryShelfGroupIndex(groupIndex, otherInventory.shelfCount, otherInventory.shelfLabels) !== groupIndex) return false;
    let moved = false;
    // Reserve the destination first. A full or unavailable shelf leaves the source intact.
    otherInventory.update(previous => {
      if (previous.some(entry => entry.instanceId === selected.instanceId)) return previous;
      const occupied = arrangePantryItems(previous, otherInventory.shelfCount).placed;
      const placement = findPantryPlacementInGroup(selected, occupied, groupIndex, otherInventory.shelfCount, otherInventory.shelfLabels);
      if (!placement) return previous;
      const next = { ...selected, ...placement, manualPosition: true as const };
      delete next.pendingPlacement;
      delete next.awaitingPlacement;
      moved = true;
      return [...previous, next];
    });
    if (!moved) return false;
    selectedInventory.update(previous => previous.filter(entry => entry.instanceId !== selected.instanceId));
    setNoSpace(null);
    setSourceHidden(false);
    setDetailOpen(false);
    setSelection({ section: otherSection, id: selected.instanceId });
    return true;
  };
  const editSelected = (patch: { quantity?: number; notes?: string; kitchenLocation?: string; expiryDate?: string | null }) => {
    if (!selected) return;
    selectedInventory.update((previous) => previous.map((item) => {
      if (item.instanceId !== selected.instanceId) return item;
      const next: PantryItem = {
        ...item,
        ...(patch.quantity !== undefined ? { quantity: pantryQuantity(patch.quantity) } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes.slice(0, PANTRY_MAX_NOTES_LENGTH) } : {}),
        ...(patch.kitchenLocation !== undefined ? { kitchenLocation: patch.kitchenLocation.slice(0, PANTRY_MAX_LOCATION_LENGTH) } : {}),
      };
      if (patch.expiryDate !== undefined) {
        if (patch.expiryDate === null) delete next.expiryDate;
        else next.expiryDate = patch.expiryDate;
      }
      return next;
    }));
  };
  const finishSelected = () => {
    if (!selected) return;
    selectedInventory.update((previous) => previous.filter((item) => item.instanceId !== selected.instanceId));
    closeFocus();
    setNoSpace(null);
  };
  const addSelectedToCart = async () => {
    if (!selected) return;
    if (!activeCart) throw new Error(t('product.noCartMsg'));
    try {
      if (selected.product.store && !['mercadona', 'lidl', 'esclat', 'bonarea', 'carrefour', 'ametller'].includes(selected.product.store)) {
        const product = await import('../api/pantryListCatalog').then(api => api.fetchPantryListProduct(
          selected.product.store!, selected.product.id, profile?.region ?? null, profile?.postalCode ?? null)).catch(() => null);
        await addToActiveCart([{ storeKey: selected.product.store, storeProductId: product?.id ?? selected.product.id,
          productName: product?.displayName ?? selected.product.name, quantity: 1, unit: 'ud', categoryName: product?.categoryName ?? null,
          unitPrice: product?.unitPrice ?? null, imageUrl: product?.thumbnail ?? selected.product.originalImageUrl ?? null }]);
        return;
      }
      if (selected.product.store === 'lidl') {
        const product = await fetchLidlProduct(selected.product.id, profile?.lidlStoreId ?? null);
        if (!product) throw new Error('Product unavailable');
        await addToActiveCart([{
          storeKey: 'lidl', productName: product.displayName, quantity: 1, unit: 'ud',
          categoryName: product.categoryName, unitPrice: product.unitPrice,
          imageUrl: product.thumbnail ?? selected.product.illustrationUrl,
          storeProductId: product.id,
        }]);
        return;
      }
      if (selected.product.store === 'esclat' || selected.product.store === 'bonarea' || selected.product.store === 'carrefour' || selected.product.store === 'ametller') {
        const store = selected.product.store;
        const product = store === 'carrefour'
          ? await fetchCarrefourProduct(selected.product.id, profile?.region ?? null)
          : store === 'esclat' ? await fetchBonpreuProduct(selected.product.id)
          : store === 'ametller' ? await fetchAmetllerProduct(selected.product.id)
          : await fetchBonareaProduct(selected.product.id);
        if (!product) throw new Error('Product unavailable');
        await addToActiveCart([{
          storeKey: store, productName: product.displayName, quantity: 1, unit: 'ud',
          categoryName: product.categoryName, unitPrice: product.unitPrice,
          imageUrl: product.thumbnail ?? selected.product.illustrationUrl,
          storeProductId: product.id,
        }]);
        return;
      }
      const mirror = await fetchProductMirror(selected.product.id);
      const product = await fetchProduct(selected.product.id, mirror.wh ?? undefined);
      const price = Number.parseFloat(product.price_instructions?.unit_price ?? '');
      await addToActiveCart([{
        storeKey: 'mercadona', productName: product.display_name, quantity: 1, unit: 'ud',
        categoryName: product.categories?.[0]?.name ?? mirror.categoryName ?? null,
        unitPrice: Number.isFinite(price) ? price : null,
        imageUrl: product.thumbnail ?? selected.product.illustrationUrl,
        mercadonaProductId: product.id, storeProductId: product.id,
      }]);
    } catch {
      throw new Error(t('product.addErrorSingle'));
    }
  };
  const openProductSearch = useCallback(() => {
    if (editingLabelsRef.current) return;
    setDeletingProducts(false);
    setPendingOpen(false);
    setAddAt({ section, placement: null });
    setNoSpace(null);
    setSearchOpen(true);
  }, [section]);
  const addPurchase = (products: readonly PantryPurchaseProduct[]): boolean => {
    if (!products.length || !addAt || addAt.section !== section || editingLabelsRef.current || !ready) return false;
    update(previous => [...previous, ...products.map(({ product, quantity }, index) => ({
      instanceId: `${product.store ?? 'mercadona'}:${product.id}-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 9)}`,
      product, quantity: pantryQuantity(quantity), ...defaultPantryPlacement(0, shelfCount),
      pendingPlacement: true, awaitingPlacement: true,
    }))]);
    setSearchOpen(false);
    setAddAt(null);
    setNoSpace(null);
    if (view === 'cupboard') setPendingOpen(true);
    Keyboard.dismiss();
    return true;
  };
  const add = (products: readonly PantryProduct[]): boolean =>
    addPurchase(products.map(product => ({ product, quantity: 1 })));
  const requestDeleteAll = () => {
    if (!ready || !deletingProducts || !items.length) return;
    Alert.alert(t('pantry.deleteAllTitle'), t(section === 'fridge' ? 'pantry.deleteAllFridgeMessage' : 'pantry.deleteAllMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('pantry.deleteAll'), style: 'destructive', onPress: () => {
        if (deleteModeRef.current !== deleteMode) return;
        update(previous => previous.length ? [] : previous);
        setDeletingProducts(false);
        setPendingOpen(false);
        setNoSpace(null);
      } },
    ]);
  };
  const toggleLabelEditing = () => {
    if (!ready) return;
    setDeletingProducts(false);
    setPendingOpen(false);
    const next = !editingLabelsRef.current;
    editingLabelsRef.current = next ? section : null;
    setEditingLabels(next);
    closeFocus();
    setSearchOpen(false);
    setAddAt(null);
    setNoSpace(null);
    Keyboard.dismiss();
    if (next) setView('cupboard');
  };
  const { setShelfLabel: setPantryShelfLabel, insertShelfBelow: insertPantryShelfBelow, removeShelf: deletePantryShelf } = pantry;
  const { setShelfLabel: setFridgeShelfLabel, insertShelfBelow: insertFridgeShelfBelow, removeShelf: deleteFridgeShelf } = fridge;
  const changeShelfLabel = useCallback((index: number, label: PantryShelfLabel | null) => {
    if (editingLabelsRef.current === 'pantry') setPantryShelfLabel(index, label);
  }, [setPantryShelfLabel]);
  const changeFridgeShelfLabel = useCallback((index: number, label: PantryShelfLabel | null) => {
    if (editingLabelsRef.current === 'fridge') setFridgeShelfLabel(index, label);
  }, [setFridgeShelfLabel]);
  const insertPantryShelf = useCallback((index: number) => {
    if (editingLabelsRef.current !== 'pantry') return;
    if (pantry.shelfCount >= maxShelfCount) { setPaywallVisible(true); return; }
    insertPantryShelfBelow(index);
    setNoSpace(null);
  }, [insertPantryShelfBelow, pantry.shelfCount, maxShelfCount]);
  const insertFridgeShelf = useCallback((index: number) => {
    if (editingLabelsRef.current !== 'fridge') return;
    if (fridge.shelfCount >= maxShelfCount) { setPaywallVisible(true); return; }
    insertFridgeShelfBelow(index);
    setNoSpace(null);
  }, [insertFridgeShelfBelow, fridge.shelfCount, maxShelfCount]);
  const requestShelfRemoval = useCallback((inventorySection: PantrySection, index: number) => {
    if (editingLabelsRef.current !== inventorySection) return;
    const inventory = inventorySection === 'pantry' ? pantry : fridge;
    const remove = () => {
      if (editingLabelsRef.current !== inventorySection) return;
      (inventorySection === 'pantry' ? deletePantryShelf : deleteFridgeShelf)(index);
      setNoSpace(null);
    };
    const hasProducts = inventory.items.some(item => !item.awaitingPlacement && (item.product.shelfEligible !== false || item.manualPosition) && pantryShelfIndex(item, inventory.shelfCount) === index);
    if (!hasProducts) {
      remove();
      return;
    }
    Alert.alert(t('pantry.removeShelfTitle'), t('pantry.removeShelfMessage', { number: index + 1 }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: remove },
    ]);
  }, [pantry, fridge, deletePantryShelf, deleteFridgeShelf, t]);
  const removePantryShelf = useCallback((index: number) => requestShelfRemoval('pantry', index), [requestShelfRemoval]);
  const removeFridgeShelf = useCallback((index: number) => requestShelfRemoval('fridge', index), [requestShelfRemoval]);
  const viewSelector = <SlidingSegments style={styles.viewSelector} compact currentOnly circularCurrentOnly emphasized height={40}
      selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
      transparentTrack={Platform.OS === 'android'} disabled={deletingProducts}
      segments={[
        { key: 'cupboard', accessibilityLabel: t(section === 'fridge' ? 'pantry.fridgeView' : 'pantry.cupboardView'),
          icon: section === 'fridge' ? 'snow-outline' : undefined,
          iconComponent: section === 'pantry' ? PantryCupboardIcon : undefined },
        { key: 'list', accessibilityLabel: t('pantry.listView'), icon: 'list-outline' },
      ]} value={view} onChange={changeView} />;
  const status = <>
    {!ready && !loadError && !conflict && <ActivityIndicator color={colors.accent} accessibilityLabel={t('common.loading')} />}
    {loadError && !conflict && <Pressable onPress={retryLoad} style={styles.error} accessibilityRole="button">
      <Text style={styles.errorText}>{t(section === 'fridge' ? 'pantry.fridgeLoadError' : 'pantry.loadError')} · {t('common.retry')}</Text>
    </Pressable>}
    {conflict && <Pressable onPress={retryLoad} style={styles.error} accessibilityRole="button">
      <Text style={styles.errorText}>{t('pantry.sharedConflict')}</Text>
    </Pressable>}
    {saveError && !conflict && <Pressable onPress={retrySave} style={styles.error} accessibilityRole="button">
      <Text style={styles.errorText}>{t('pantry.saveError')} · {t('common.retry')}</Text>
    </Pressable>}
    {noSpace === section && <Text testID="pantry-no-space" accessibilityRole="alert" accessibilityLiveRegion="polite"
      style={[styles.error, styles.errorText]}>{t('pantry.noSpace')}</Text>}
  </>;
  // Product focus temporarily hides the open tray without closing placement mode.
  // Keep its native visibility animation mounted so dismissing focus fades it back in.
  const pendingActive = view === 'cupboard' && pendingOpen && unplaced.length > 0 && !searchOpen;
  const pendingNavigation = usePendingNavigation(pendingActive, Math.max(0, tabBarOffset - insets.bottom));
  const pendingProducts = <PantryPendingPopover open={pendingActive} hidden={!!draggedProduct || !!selected}
    testID={`${section}-unplaced`} style={[styles.pendingPanel, {
      bottom: tabBarOffset + PANTRY_ACTION_NAV_GAP + PANTRY_ACTION_TOUCH_SIZE + 8,
      left: Math.max(16, insets.left + 8), right: Math.max(16, insets.right + 8),
    }]}>
    <View style={styles.pendingHeader}>
      <View style={styles.pendingHeaderIcon}><Ionicons name="file-tray-outline" size={19} color={colors.accent} /></View>
      <View style={styles.pendingHeading}>
        <Text accessibilityRole="header" style={styles.pendingTitle}>{t('pantry.pendingTitle')}</Text>
        <Text style={styles.pendingSubtitle}>{t('pantry.pendingCompactHint')}</Text>
      </View>
      <Pressable testID={`${section}-close-pending`} onPress={() => setPendingOpen(false)}
        accessibilityRole="button" accessibilityLabel={t('common.close')}
        style={({ pressed }) => [styles.pendingClose, pressed && styles.pressed]}>
        <Ionicons name="close" size={20} color={colors.inkSoft} />
      </Pressable>
    </View>
    <GestureDetector gesture={pendingScrollGesture}><ScrollView testID={`${section}-pending-scroll`} style={styles.pendingScroll}
      horizontal directionalLockEnabled keyboardShouldPersistTaps="handled" nestedScrollEnabled scrollEnabled={!draggedProduct}
      showsHorizontalScrollIndicator contentContainerStyle={styles.pendingRow}>
      {unplaced.map(item => <PantryPendingProduct key={item.instanceId} item={item}
        testID={`${section}-pending-${item.instanceId}`} disabled={!ready || editingLabels || deletingProducts}
        style={styles.pendingProduct} imageStyle={styles.pendingImage} scrollGesture={pendingScrollGesture}
        onStart={startPendingDrag} onMove={movePendingDrag} onEnd={endPendingDrag}
        onSelect={() => (section === 'pantry' ? select : selectFridge)(item.instanceId)} />)}
    </ScrollView></GestureDetector>
    <View style={styles.pendingAvailability}>
      <Ionicons name="information-circle-outline" size={16} color={colors.inkSoft} accessible={false} />
      <View style={styles.pendingAvailabilityContent} accessible accessibilityLabel={t('pantry.pendingShelfAvailability')}>
        {t('pantry.pendingShelfAvailability').split(/(Mercadona,|Lidl|BonArea\.)/g).map((part, index) => {
          const name = part.replace(/[,.]$/, '');
          const logo = PENDING_STORE_LOGOS[name];
          return logo ? <View key={index} style={styles.pendingStore}>
            <Text style={styles.pendingAvailabilityText} accessible={false}>{name}</Text>
            <Image source={logo} style={styles.pendingStoreLogo} resizeMode="contain" accessible={false} />
            {part !== name && <Text style={styles.pendingAvailabilityText} accessible={false}>{part.slice(-1)}</Text>}
          </View> : <Text key={index} style={styles.pendingAvailabilityText} accessible={false}>{part.trim()}</Text>;
        })}
      </View>
    </View>
  </PantryPendingPopover>;
  const cupboardVisible = section === 'pantry' && view === 'cupboard';
  const fridgeVisible = section === 'fridge' && view === 'cupboard';
  const fridgeBackground = { backgroundColor: scheme === 'dark' ? '#152E42' : '#D6EAF5' };
  const pantryBackground = { backgroundColor: scheme === 'dark' ? '#49392D' : '#E8D7C3' };
  const renderInventoryList = (inventorySection: PantrySection) => {
    if (!listVisited[inventorySection]) return null;
    const isFridge = inventorySection === 'fridge';
    const visible = section === inventorySection && view === 'list';
    const inventoryReady = isFridge ? fridge.ready : pantry.ready;
    return <View key={inventorySection} testID={`${inventorySection}-list-view`}
      style={[styles.viewLayer, isFridge ? fridgeBackground : pantryBackground, !visible && styles.hiddenView]}
      pointerEvents={visible ? 'auto' : 'none'} accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
      <GestureDetector gesture={isFridge ? fridgeListScrollGesture : listScrollGesture}><SectionList testID={`${inventorySection}-list`} style={styles.body}
        sections={isFridge ? fridgeListSections : pantryListSections} keyExtractor={pantryItemKey}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section: storeSection }) => <View
          testID={`${inventorySection}-store-${storeSection.key}`} style={styles.storeHeader}
          accessible accessibilityRole="header" accessibilityLabel={storeSection.name}>
          {storeSection.icon != null && <Image source={storeSection.icon} style={styles.storeLogo}
            resizeMode="contain" accessible={false} />}
          <Text style={styles.storeName}>{storeSection.name}</Text>
        </View>}
        renderItem={isFridge ? renderFridgeListItem : renderListItem}
        initialNumToRender={10} maxToRenderPerBatch={8} windowSize={5}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, styles.productList, { paddingBottom: bottomPadding + 88 }]}
        ListFooterComponent={visible ? status : undefined}
        ListEmptyComponent={inventoryReady ? <Text style={styles.emptyList}>
          {t(isFridge ? 'pantry.emptyFridgeList' : 'pantry.emptyList')}
        </Text> : undefined} />
      </GestureDetector>
    </View>;
  };
  const headerColors = section === 'fridge'
    ? { backgroundColor: scheme === 'dark' ? '#203F56' : '#DDEEF8',
      borderBottomColor: scheme === 'dark' ? '#456B84' : '#B8D7E9' }
    : { ...pantryBackground,
      borderBottomColor: scheme === 'dark' ? '#66503E' : '#CEB698' };
  return (
    <View ref={rootRef} testID="pantry-screen" style={styles.container}>
      <PaywallModal visible={paywallVisible} onClose={() => setPaywallVisible(false)} />
      <BlurTargetView ref={backgroundRef} style={styles.body}>
      <View testID="pantry-header" style={[styles.header, { paddingTop: insets.top + 4,
        ...headerColors }]}>
        <View style={styles.headerControls}>
          <SlidingSegments
            style={styles.sectionSelector}
            disabled={deletingProducts}
            emphasized
            height={40}
            selectedContentColor={scheme === 'dark' ? '#fff' : undefined}
            transparentTrack={Platform.OS === 'android'}
            segments={[
              { key: 'pantry', label: t('pantry.title'), iconComponent: PantryCupboardIcon },
              { key: 'fridge', label: t('pantry.fridge'), icon: 'snow-outline' },
            ]}
            value={section}
            onChange={(next) => {
              closeFocus();
              setSearchOpen(false);
              setPendingOpen(false);
              setAddAt(null);
              setNoSpace(null);
              editingLabelsRef.current = null;
              setEditingLabels(false);
              setDeletingProducts(false);
              Keyboard.dismiss();
              if (next === 'fridge') setFridgeVisited(true);
              if (view === 'list') setListVisited(previous => ({ ...previous, [next]: true }));
              setSection(next);
            }}
          />
          <View style={styles.viewSelectorSlot}>{viewSelector}</View>
        </View>
      </View>
      <View ref={dropViewportRef} collapsable={false} style={styles.body}>
        {pantry.ready && <PantryImageBoundsProbe urls={pantryImageUrls} items={pantry.items}
          onBounds={pantry.setImageBounds} />}
        {fridgeVisited && fridge.ready && <PantryImageBoundsProbe
          urls={fridgeImageUrls} items={fridge.items} onBounds={fridge.setImageBounds} />}
        {/* Preserve the native images, SVG boards, gestures and scroll offset across view changes. */}
        <View testID="pantry-cupboard" style={[styles.viewLayer, !cupboardVisible && styles.hiddenView]}
          pointerEvents={cupboardVisible ? 'auto' : 'none'} accessibilityElementsHidden={!cupboardVisible}
          importantForAccessibility={cupboardVisible ? 'auto' : 'no-hide-descendants'}>
          <PantryWoodBackground />
          <GestureDetector gesture={scrollGesture}><ScrollView style={styles.body}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.content, styles.shelfContent, { paddingBottom: bottomPadding + 88 }]}>
            {pantry.ready && <PantryShelf pendingMoveRef={pantryMoveRef} pendingDropRef={pantryDropRef} items={pantryScene.placed} today={today} shelfCount={pantry.shelfCount}
              selectedId={selection?.section === 'pantry' ? selection.id : null}
              hiddenId={sourceHidden && selection?.section === 'pantry' ? selection.id : null} onSelect={select} onPlace={place}
              editingLabels={section === 'pantry' && editingLabels} shelfLabels={pantry.shelfLabels} onChangeShelfLabel={changeShelfLabel} onInsertShelfBelow={insertPantryShelf}
              onRemoveShelf={removePantryShelf} removableShelfIndices={pantry.removableShelfIndices}
              onRemove={section === 'pantry' && deletingProducts ? removePantryProduct : undefined}
              notesEnabled={cupboardVisible && !selection && !searchOpen && !deletingProducts}
              showAddSlots={false} canAdd={pantry.ready} scrollGesture={scrollGesture} />}
            <Pressable disabled={!pantry.ready || editingLabels || deletingProducts} testID="pantry-add-shelf"
              accessibilityRole="button" accessibilityLabel={t('pantry.addShelf')}
              accessibilityState={{ disabled: !pantry.ready || editingLabels || deletingProducts }}
              onPress={() => { if (!editingLabelsRef.current) { if (pantry.shelfCount >= maxShelfCount) { setPaywallVisible(true); return; } pantry.addShelf(); setNoSpace(null); } }}
              style={({ pressed }) => [styles.addShelfButton, (!pantry.ready || editingLabels || deletingProducts || pressed) && styles.pressed]}>
              <Ionicons name="add" size={18} color="#FFF4E3" />
              <Text style={styles.addShelfLabel}>{t('pantry.addShelf')}</Text>
            </Pressable>
            {section === 'pantry' && status}
          </ScrollView></GestureDetector>
        </View>
        {renderInventoryList('pantry')}
        {renderInventoryList('fridge')}
        {fridgeVisited && <View testID="pantry-fridge" style={[styles.viewLayer, !fridgeVisible && styles.hiddenView]}
          pointerEvents={fridgeVisible ? 'auto' : 'none'} accessibilityElementsHidden={!fridgeVisible}
          importantForAccessibility={fridgeVisible ? 'auto' : 'no-hide-descendants'}>
          <PantryFridge pendingMoveRef={fridgeMoveRef} pendingDropRef={fridgeDropRef} bottomPadding={bottomPadding} items={fridgeScene.placed} today={today} shelfCount={fridge.shelfCount}
            selectedId={selection?.section === 'fridge' ? selection.id : null}
            hiddenId={sourceHidden && selection?.section === 'fridge' ? selection.id : null}
            onSelect={selectFridge} onPlace={placeFridge} showAddSlots={false} canAdd={fridge.ready}
            editingLabels={section === 'fridge' && editingLabels} shelfLabels={fridge.shelfLabels}
            onRemove={section === 'fridge' && deletingProducts ? removeFridgeProduct : undefined}
            notesEnabled={fridgeVisible && !selection && !searchOpen && !deletingProducts}
            addingShelfDisabled={deletingProducts}
            onChangeShelfLabel={changeFridgeShelfLabel} onInsertShelfBelow={insertFridgeShelf}
            onRemoveShelf={removeFridgeShelf} removableShelfIndices={fridge.removableShelfIndices}
            onAddShelf={() => { if (!editingLabelsRef.current) { if (fridge.shelfCount >= maxShelfCount) { setPaywallVisible(true); return; } fridge.addShelf(); setNoSpace(null); } }}
            footer={fridgeVisible ? status : null} />
        </View>}
        <NativeAnimated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, pendingNavigation.style]}>
          {pendingProducts}
        </NativeAnimated.View>
        {view === 'cupboard' && !selected && !searchOpen && unplaced.length > 0 && <NativeAnimated.View pointerEvents="box-none"
          style={[styles.pendingAction, pendingNavigation.style, {
            bottom: tabBarOffset + PANTRY_ACTION_NAV_GAP - (PANTRY_ACTION_TOUCH_SIZE - PANTRY_ACTION_VISUAL_SIZE) / 2,
            left: Math.max(16, insets.left + 8),
          }]}>
          <Pressable testID={`${section}-pending-products`} disabled={!ready || editingLabels || deletingProducts}
            onPress={() => { pendingNavigation.setOpen(!pendingOpen); setView('cupboard'); setPendingOpen(previous => !previous); Keyboard.dismiss(); }}
            accessibilityRole="button" accessibilityLabel={t('pantry.pendingProducts', { count: unplaced.length })}
            accessibilityState={{ disabled: !ready || editingLabels || deletingProducts, expanded: pendingOpen }}
            style={({ pressed }) => [styles.floatingAction, (!ready || editingLabels || deletingProducts || pressed) && styles.pressed]}>
            <View style={[styles.floatingActionFace, section === 'fridge' && styles.fridgeFloatingActionFace,
              pendingOpen && styles.floatingActionSelected]}>
              <Ionicons name="file-tray-full-outline" size={16.5} color="#FFF4E3" />
              {!pendingOpen && <View testID={`${section}-pending-badge`} pointerEvents="none" accessible={false} style={styles.pendingBadge}>
                <Ionicons name="alert" size={11} color="#FFFFFF" />
              </View>}
            </View>
          </Pressable>
        </NativeAnimated.View>}
        {(view === 'list' || !selected) && !searchOpen && <NativeAnimated.View testID={`${section}-floating-actions`} pointerEvents="box-none"
          style={[styles.floatingActions, pendingNavigation.style, {
            bottom: tabBarOffset + PANTRY_ACTION_NAV_GAP - (PANTRY_ACTION_TOUCH_SIZE - PANTRY_ACTION_VISUAL_SIZE) / 2,
            right: Math.max(16, insets.right + 8),
          }]}>
          <View style={styles.deleteGroup}>
          <NativeAnimated.View pointerEvents="none" style={[styles.deleteBackplate, {
            width: deleteExpansion.interpolate({ inputRange: [0, 1], outputRange: [0, 118] }),
            opacity: deleteExpansion.interpolate({ inputRange: [0, 0.18, 0.3, 1], outputRange: [0, 0, 1, 1], extrapolate: 'clamp' }),
          }]} />
          <NativeAnimated.View pointerEvents={deletingProducts ? 'auto' : 'none'}
            accessibilityElementsHidden={!deletingProducts} importantForAccessibility={deletingProducts ? 'auto' : 'no-hide-descendants'}
            style={[styles.deleteAllClip, { width: deleteExpansion.interpolate({ inputRange: [0, 1], outputRange: [0, 96] }) }]}>
          <Pressable testID={`${section}-delete-all`} disabled={!ready || !items.length || !deletingProducts}
            onPress={requestDeleteAll} accessibilityRole="button" accessibilityLabel={t('pantry.deleteAll')}
            accessibilityState={{ disabled: !ready || !items.length }}
            style={({ pressed }) => [styles.deleteAllAction, (!ready || !items.length || pressed) && styles.pressed]}>
            <NativeAnimated.View style={[styles.deleteAllFace, { opacity: deleteExpansion }]}>
              <Text style={styles.deleteAllText}>{t('pantry.deleteAll')}</Text>
            </NativeAnimated.View>
          </Pressable>
          </NativeAnimated.View>
          <Pressable testID={`${section}-delete-products`} disabled={!ready} onPress={() => {
            if (!ready) return;
            editingLabelsRef.current = null;
            setEditingLabels(false);
            setDeletingProducts((previous) => !previous);
            setPendingOpen(false);
            closeFocus();
            setNoSpace(null);
            Keyboard.dismiss();
          }} accessibilityRole="button"
            accessibilityLabel={t(deletingProducts ? 'pantry.finishDeletingProducts' : 'pantry.deleteProducts')}
            accessibilityState={{ disabled: !ready, selected: deletingProducts }}
            style={[styles.floatingAction, !ready && styles.pressed]}>
            <NativeAnimated.View style={[styles.floatingActionFace, section === 'fridge' && styles.fridgeFloatingActionFace,
              { backgroundColor: deleteExpansion.interpolate({ inputRange: [0, 1], outputRange: [section === 'fridge' ? '#285C7F' : '#3D2413', '#FFFFFF'] }) },
              deletingProducts && styles.deleteSphereSelected]}>
              <NativeAnimated.View style={{ opacity: deleteExpansion.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
                <Ionicons name="trash-outline" size={16.5} color="#FFF4E3" />
              </NativeAnimated.View>
              <NativeAnimated.View style={[styles.deleteIconOverlay, { opacity: deleteExpansion }]}>
                <Ionicons name="trash-outline" size={16.5} color="#D32F2F" />
              </NativeAnimated.View>
            </NativeAnimated.View>
          </Pressable>
          </View>
          <Pressable testID={`${section}-add-product`} disabled={!ready || editingLabels || deletingProducts} onPress={openProductSearch}
            accessibilityRole="button" accessibilityLabel={t(section === 'fridge' ? 'pantry.addFridgeProduct' : 'pantry.addProduct')}
            accessibilityState={{ disabled: !ready || editingLabels || deletingProducts }}
            style={({ pressed }) => [styles.floatingAction, (!ready || editingLabels || deletingProducts || pressed) && styles.pressed]}>
            <View style={[styles.floatingActionFace, section === 'fridge' && styles.fridgeFloatingActionFace]}>
              <Ionicons name="nutrition-outline" size={16.5} color="#FFF4E3" />
            </View>
          </Pressable>
          <Pressable testID={`${section}-edit`} disabled={!ready || deletingProducts} onPress={toggleLabelEditing} accessibilityRole="button"
            accessibilityLabel={t(editingLabels ? 'pantry.finishShelfEditing' : section === 'fridge' ? 'pantry.editFridge' : 'pantry.editPantry')}
            accessibilityState={{ disabled: !ready || deletingProducts, selected: editingLabels }}
            style={({ pressed }) => [styles.floatingAction, (!ready || deletingProducts || pressed) && styles.pressed]}>
            <View style={[styles.floatingActionFace, section === 'fridge' && styles.fridgeFloatingActionFace, editingLabels && styles.floatingActionSelected]}>
              <Ionicons name={editingLabels ? 'checkmark' : 'pencil-outline'} size={15.4} color="#FFF4E3" />
            </View>
          </Pressable>
        </NativeAnimated.View>}
      </View>
      </BlurTargetView>
      {draggedProduct && <NativeAnimated.View testID="pantry-pending-drag-preview" pointerEvents="none"
        style={[styles.pendingDragPreview, { transform: dragPosition.getTranslateTransform() }]}>
        <ProductImage uri={draggedProduct.product.illustrationUrl} style={styles.pendingImage} transparentBackground />
      </NativeAnimated.View>}
      {selected && !searchOpen && <PantryProductFocus key={`${selected.instanceId}:${activeCart?.listId ?? 'no-cart'}`}
        product={selected.product} sourceRef={selection?.sourceRef} backgroundRef={backgroundRef}
        section={selectedSection}
        onChangeSection={changeSelectedSection} canChangeSection={selectedInventory.ready && otherInventory.ready}
        quantity={pantryQuantity(selected.quantity)} notes={selected.notes ?? ''}
        kitchenLocation={selected.kitchenLocation ?? ''} kitchenLocationOptions={kitchenLocationOptions}
        onKitchenLocationOptionsChange={setKitchenLocationOptions}
        shelfLabels={selectedShelfLabels ?? {}} selectedShelfGroup={selectedShelfGroup} onChooseShelf={changeSelectedShelf}
        otherShelfLabels={otherInventory.shelfLabels ?? {}} onChooseOtherShelf={changeSelectedOtherShelf}
        expiryDate={selected.expiryDate ?? null}
        today={today}
        onEdit={editSelected} saveError={selectedInventory.saveError} onRetrySave={selectedInventory.retrySave}
        onFinish={finishSelected} onAddToCart={addSelectedToCart} onShowDetails={() => setDetailOpen(true)}
        onReady={hideSource} onClose={closeFocus}>
        <StoreProductModal roundedTop target={detailOpen
          ? { store: selected.product.store ?? 'mercadona', id: selected.product.id }
          : null} onClose={() => setDetailOpen(false)} />
      </PantryProductFocus>}
      {(searchOpen || pickerMounted) && <NativeAnimated.View testID="pantry-picker-transition"
        pointerEvents={searchOpen ? 'auto' : 'none'} accessibilityElementsHidden={!searchOpen}
        importantForAccessibility={searchOpen ? 'auto' : 'no-hide-descendants'}
        style={[StyleSheet.absoluteFill, { transform: [{ translateY: pickerProgress.interpolate({
          inputRange: [0, 1], outputRange: [screenHeight, 0],
        }) }] }]}>
        <PantryProductPicker section={section} onConfirm={add} onAddPurchase={addPurchase} onClose={() => {
          Keyboard.dismiss();
          setSearchOpen(false);
          setAddAt(null);
        }} />
      </NativeAnimated.View>}
    </View>
  );
}

/** Bind late gesture commits to their original inventory, even after a section change. */
function usePlaceProduct({ update, shelfCount }: ReturnType<typeof usePantryInventory>, section: PantrySection,
  setNoSpace: (section: PantrySection | null) => void, locked?: RefObject<PantrySection | null>) {
  return useCallback((instanceId: string, placement: PantryPlacement, beforeId?: string | null) => {
    if (locked?.current) return;
    update((previous) => {
      if (!previous.some(item => item.instanceId === instanceId)) return previous;
      const { placed: shelf, unplaced: pending } = arrangePantryItems(previous, shelfCount);
      const current = [...shelf, ...pending].find(item => item.instanceId === instanceId)!;
      const positions = Object.fromEntries(shelf.map(item => [item.instanceId, clampPantryPlacement(item, shelfCount)]));
      positions[instanceId] ??= clampPantryPlacement(current, shelfCount);
      const next = insertPantryPlacement(positions, instanceId, placement, shelfCount, beforeId);
      setNoSpace(next ? null : section);
      if (!next) return previous;
      return [...shelf, ...pending].map(item => {
        if (!next[item.instanceId]) return item;
        const { pendingPlacement: _pending, awaitingPlacement: _awaiting, ...placedItem } = item;
        return { ...placedItem, ...next[item.instanceId] };
      });
    });
  }, [update, shelfCount, section, setNoSpace, locked]);
}

// illustrationUrl can contain a thumbnail fallback: only explicit catalogue eligibility confirms artwork.
function isPendingTrayProduct(product: PantryProduct): boolean {
  return ['mercadona', 'lidl', 'bonarea'].includes(product.store ?? 'mercadona')
    && product.shelfEligible === true && isPantryImageUrl(product.illustrationUrl);
}

function pantrySectionsByStore(items: PantryItem[]) {
  return CATALOG_STORES.map((store) => ({ ...store,
    data: items.filter((item) => (item.product.store ?? 'mercadona') === store.key),
  })).filter((store) => store.data.length > 0);
}

const pantryItemKey = (item: PantryItem) => item.instanceId;

const PantryListRow = memo(function PantryListRow({ item, today, onSelect, disabled, onRemove, notesEnabled, section = 'pantry' }: {
  item: PantryItem;
  today?: string;
  onSelect: (id: string) => void;
  onRemove?: (id: string) => void;
  notesEnabled: boolean;
  disabled: boolean;
  section?: PantrySection;
}) {
  const styles = useThemedStyles(themedStyles);
  const { t } = useTranslation();
  const quantity = pantryQuantity(item.quantity);
  const quantityLabel = t(quantity === 1 ? 'pantry.oneUnit' : 'pantry.units', { count: quantity });
  const expiryDate = isPantryExpiryDate(item.expiryDate)
    ? `${item.expiryDate.slice(8, 10)}/${item.expiryDate.slice(5, 7)}/${item.expiryDate.slice(0, 4)}` : null;
  const expiryStatus = pantryExpiryStatus(item.expiryDate, today);
  const expiryLabel = expiryStatus ? t(expiryStatus === 'expired' ? 'pantry.expired' : 'pantry.expiringSoon') : '';
  const accessibilityLabel = `${item.product.name}. ${quantityLabel}${expiryDate ? `. ${t('pantry.expiry')}: ${expiryDate}` : ''}${expiryLabel ? `. ${expiryLabel}` : ''}`;
  const hasNote = !expiryStatus && !!item.notes?.trim() && !onRemove && !disabled;
  return <Pressable testID={`${section}-list-item-${item.instanceId}`}
    disabled={disabled} accessibilityState={{ disabled }}
    accessible={!onRemove && !hasNote} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    onPress={() => { if (!onRemove) onSelect(item.instanceId); }}
    style={({ pressed }) => [styles.productRow, pressed && styles.pressed]}>
    <ProductImage uri={item.product.originalImageUrl ?? ''} style={styles.productImage} transparentBackground />
    <View style={styles.productText} accessible={hasNote} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityActions={hasNote ? [{ name: 'activate' }] : []}
      onAccessibilityAction={({ nativeEvent }) => { if (hasNote && nativeEvent.actionName === 'activate') onSelect(item.instanceId); }}
      onAccessibilityTap={() => { if (hasNote) onSelect(item.instanceId); }}>
      <View style={styles.productTitleRow}>
        <Text style={styles.productName}>{item.product.name}</Text>
        {quantity > 1 && <View style={styles.quantityBadge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.quantityBadgeText}>{quantity}</Text>
        </View>}
      </View>
      {expiryDate && <Text style={styles.productExpiry}>{t('pantry.expiry')}: {expiryDate}</Text>}
    </View>
    {onRemove && <Pressable testID={`${section}-delete-item-${item.instanceId}`}
      style={({ pressed }) => [styles.deleteProductButton, pressed && styles.pressed]}
      accessibilityRole="button" accessibilityLabel={t('pantry.deleteProduct', { name: item.product.name })}
      onPress={(event) => { event.stopPropagation(); onRemove(item.instanceId); }}>
      <Ionicons name="trash" size={16} color="#D32F2F" />
    </Pressable>}
    {expiryStatus && !onRemove && !disabled && <View testID={`${section}-expiry-alarm-${item.instanceId}`}
      pointerEvents="none" style={styles.productNoteButton}><PantryExpiryAlarm /></View>}
    {hasNote && <View style={styles.productNoteCorner}>
      <PantryNoteButton notes={item.notes!} name={item.product.name}
        testID={`${section}-note-item-${item.instanceId}`} enabled={notesEnabled} />
    </View>}
    {!disabled && !onRemove && <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />}
  </Pressable>;
});

const themedStyles = () => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.paper },
  noGroupContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 40, paddingTop: 24, paddingBottom: 160, gap: 10 },
  noGroupTitle: { fontSize: 17, fontFamily: fonts.bold, color: colors.ink, textAlign: 'center' },
  noGroupText: { fontSize: 14, lineHeight: 20, fontFamily: fonts.medium, color: colors.inkSoft, textAlign: 'center' },
  header: {
    alignItems: 'center', paddingHorizontal: 16, paddingBottom: 6,
    borderBottomWidth: 1,
  },
  headerControls: { width: '100%', maxWidth: 460, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  sectionSelector: { flex: 1, minWidth: 0, maxWidth: 360 },
  viewSelectorSlot: { width: 44, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  viewSelector: { width: 40, flexShrink: 0 },
  body: { flex: 1 },
  // Keep both scroll viewports measured, including their offsets and image sizes.
  viewLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  hiddenView: { opacity: 0 },
  deleteProductButton: { alignSelf: 'flex-start', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  productNoteButton: { alignSelf: 'flex-start' },
  // Center the 44 pt button on the rounded 14 pt corner (about 4 pt from each edge).
  productNoteCorner: { position: 'absolute', top: -18, left: -18, zIndex: 1 },
  deleteSphereSelected: { borderColor: '#FFFFFF' },
  deleteIconOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  floatingActions: { position: 'absolute', flexDirection: 'row', gap: 0, zIndex: 2 },
  deleteGroup: { flexDirection: 'row', alignItems: 'center' },
  deleteBackplate: { position: 'absolute', right: PANTRY_ACTION_TOUCH_SIZE / 2,
    height: PANTRY_ACTION_VISUAL_SIZE, backgroundColor: '#D32F2F',
    borderTopLeftRadius: PANTRY_ACTION_VISUAL_SIZE / 2, borderBottomLeftRadius: PANTRY_ACTION_VISUAL_SIZE / 2 },
  deleteAllClip: { height: PANTRY_ACTION_TOUCH_SIZE, overflow: 'hidden', alignItems: 'flex-end' },
  deleteAllAction: { width: 96, height: PANTRY_ACTION_TOUCH_SIZE, justifyContent: 'center', paddingLeft: 4 },
  deleteAllFace: { minHeight: PANTRY_ACTION_VISUAL_SIZE, borderTopLeftRadius: PANTRY_ACTION_VISUAL_SIZE / 2, borderBottomLeftRadius: PANTRY_ACTION_VISUAL_SIZE / 2,
    paddingHorizontal: 10, justifyContent: 'center', alignItems: 'center' },
  deleteAllText: { fontFamily: fonts.semibold, fontSize: 12, color: '#FFF4E3', textAlign: 'center' },
  floatingAction: { width: PANTRY_ACTION_TOUCH_SIZE, height: PANTRY_ACTION_TOUCH_SIZE,
    alignItems: 'center', justifyContent: 'center' },
  floatingActionFace: { width: PANTRY_ACTION_VISUAL_SIZE, height: PANTRY_ACTION_VISUAL_SIZE,
    borderRadius: PANTRY_ACTION_VISUAL_SIZE / 2,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(61, 36, 19, 0.94)', borderWidth: 1, borderColor: 'rgba(255, 240, 212, 0.55)',
    shadowColor: '#25150C', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.22, shadowRadius: 4,
    elevation: 3 },
  fridgeFloatingActionFace: { backgroundColor: '#285C7F', borderColor: '#A9D3EB', shadowColor: '#102A3C' },
  pendingBadge: { position: 'absolute', top: -5, right: -5, width: 17, height: 17, borderRadius: 9,
    backgroundColor: '#D32F2F', borderWidth: 1.5, borderColor: colors.paper,
    alignItems: 'center', justifyContent: 'center' },
  floatingActionSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  pressed: { opacity: 0.65 },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  shelfContent: { paddingHorizontal: 10 },
  productList: { gap: 7 },
  storeHeader: { flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingVertical: 5, marginTop: 8, borderRadius: 14,
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  storeLogo: { width: 24, height: 24, borderRadius: 4.8 },
  storeName: { flex: 1, fontFamily: fonts.semibold, fontSize: 13.5, color: colors.ink },
  productRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6, paddingVertical: 4, marginHorizontal: 8,
    borderRadius: 14, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  productImage: { width: 44, height: 40, borderRadius: 8 },
  productText: { flex: 1, gap: 2 },
  productTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  productName: { flex: 1, flexShrink: 1, fontFamily: fonts.semibold, fontSize: 13, color: colors.ink },
  productExpiry: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 14, color: colors.inkSoft },
  quantityBadge: { minWidth: 24, height: 24, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.accent, borderRadius: 12, backgroundColor: colors.accentLight },
  quantityBadgeText: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16, color: colors.accent },
  emptyList: { padding: 24, textAlign: 'center', fontFamily: fonts.regular, fontSize: 14,
    lineHeight: 21, color: colors.inkSoft },
  addShelfButton: { minHeight: 40, alignSelf: 'center', maxWidth: '100%', flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 15, paddingVertical: 8,
    borderRadius: 24, backgroundColor: 'rgba(61, 36, 19, 0.9)',
    borderWidth: 1, borderColor: 'rgba(255, 240, 212, 0.4)' },
  addShelfLabel: { flexShrink: 1, color: '#FFF4E3', fontFamily: fonts.semibold, fontSize: 13 },
  info: { minHeight: 34, color: colors.inkSoft, fontSize: 13, lineHeight: 17,
    fontFamily: fonts.regular, padding: 8, backgroundColor: colors.white, borderRadius: 12 },
  error: { borderRadius: 12, padding: 12, backgroundColor: colors.surfaceAlt, minHeight: 44, justifyContent: 'center' },
  errorText: { fontFamily: fonts.medium, color: colors.red, fontSize: 13, textAlign: 'center' },
  pendingAction: { position: 'absolute', zIndex: 2 },
  pendingPanel: { position: 'absolute', borderRadius: 26, backgroundColor: colors.paper,
    borderWidth: 1, borderColor: colors.border, padding: 12, zIndex: 3,
    shadowColor: '#000000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.18, shadowRadius: 20, elevation: 12 },
  pendingHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 2, paddingBottom: 12 },
  pendingHeaderIcon: { width: 38, height: 38, borderRadius: 14, backgroundColor: colors.accentLight,
    alignItems: 'center', justifyContent: 'center' },
  pendingHeading: { flex: 1, gap: 3 },
  pendingTitle: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink },
  pendingSubtitle: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.inkSoft },
  pendingClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  pendingScroll: { height: 104, flexGrow: 0, flexShrink: 0 },
  pendingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 2, paddingBottom: 14 },
  pendingAvailability: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 8 },
  pendingAvailabilityContent: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, rowGap: 4 },
  pendingAvailabilityText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.inkSoft },
  pendingStore: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 0 },
  pendingStoreLogo: { width: 18, height: 18, flexShrink: 0 },
  pendingDragPreview: { position: 'absolute', left: -50, top: -50, width: 100, height: 100, zIndex: 100,
    shadowColor: '#000000', shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 8 },
  pendingProduct: { width: 76, height: 88, flexShrink: 0, borderRadius: 17, padding: 8,
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center' },
  pendingImage: { width: '100%', height: '100%', borderRadius: 10 },

});
