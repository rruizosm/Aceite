import type { PantryItem } from './pantryLayout';

/** Merge into live stock, never restore a stale snapshot over an edit or deletion. */
export function refreshPantryItemImages(
  items: PantryItem[], requested: readonly PantryItem[], urls: ReadonlyMap<string, string>,
  contents: ReadonlyMap<string, string | null> = new Map(),
  originalImages: ReadonlyMap<string, string> = new Map(),
  eligibility: ReadonlyMap<string, boolean> = new Map(),
): PantryItem[] {
  const originals = new Map(requested.map((item) => [item.instanceId, item.product]));
  let changed = false;
  const next = items.map((item) => {
    const original = originals.get(item.instanceId);
    const store = item.product.store ?? 'mercadona';
    if (!original || original.id !== item.product.id || (original.store ?? 'mercadona') !== store
      || original.illustrationUrl !== item.product.illustrationUrl) return item;
    const url = urls.get(`${store}:${item.product.id}`);
    const key = `${store}:${item.product.id}`;
    const metaLabel = contents.has(key) && original.metaLabel === item.product.metaLabel
      ? contents.get(key) : item.product.metaLabel;
    const originalImageUrl = original.originalImageUrl === item.product.originalImageUrl
      ? originalImages.get(key) ?? item.product.originalImageUrl : item.product.originalImageUrl;
    const shelfEligible = eligibility.get(key) ?? item.product.shelfEligible;
    const imageChanged = !!url && url !== item.product.illustrationUrl;
    if (shelfEligible === item.product.shelfEligible && !imageChanged && metaLabel === item.product.metaLabel && originalImageUrl === item.product.originalImageUrl) return item;
    changed = true;
    const product = { ...item.product,
      ...(shelfEligible !== undefined ? { shelfEligible } : {}),
      ...(originalImageUrl !== item.product.originalImageUrl ? { originalImageUrl } : {}),
      ...(metaLabel !== item.product.metaLabel ? { metaLabel } : {}),
      illustrationUrl: url ?? item.product.illustrationUrl };
    // List-only stock needs an explicit placement once catalogue artwork becomes available.
    const nextItem: PantryItem = item.product.shelfEligible === false && shelfEligible === true
      ? { ...item, product, manualPosition: undefined, pendingPlacement: true, awaitingPlacement: true }
      : { ...item, product };
    if (!imageChanged) return nextItem;
    const { visibleBounds: _bounds, boundsImageUrl: _url, ...rest } = nextItem;
    const x = item.visibleBounds && item.boundsImageUrl === original.illustrationUrl
      ? item.x + item.size * item.visibleBounds.left : item.x;
    return { ...rest, x };
  });
  return changed ? next : items;
}
