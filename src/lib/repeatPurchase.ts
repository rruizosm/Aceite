import type { NewListItem } from '../api/lists';

/** Lidl requiere Plus para quien repite la compra, aunque la cesta sea compartida. */
export function filterRepeatedPurchase(items: NewListItem[], isPremium: boolean) {
  const allowed = isPremium ? items : items.filter((item) => item.storeKey !== 'lidl');
  return { items: allowed, skippedLidl: items.length - allowed.length };
}
