import { normalizeBmProduct, flattenBmShippingAreas, selectPreferredBmLocation } from './bm.mjs';
import { buildBmTwoLevelNavigation, resolveBmProductNavigation, bmProductRow } from './bm-sync.mjs';

export const HIPERBER_API = 'https://tienda.hiperber.com/api/rest/V1.0';
export const HIPERBER_MIN_CENTERS = 6;
export function buildHiperberNavigation(menu, options = {}) {
  const navigation = buildBmTwoLevelNavigation(menu, options);
  const syncedAt = options.syncedAt ?? new Date().toISOString();
  // Some Hiperber products belong directly to a department (e.g. Bazar).
  // A virtual child preserves them in the app's Category -> Subcategory flow.
  for (const root of navigation.sourceRows.filter(row => row.parentId == null && row.id !== '99999')) {
    if (!navigation.categories.some(row => row.id === root.id)) navigation.categories.push({
      id:root.id, name:root.name, parent_id:null, product_count:0, published:true, synced_at:syncedAt });
    const childId = `${root.id}:general`;
    navigation.categories.push({ id:childId, name:root.name, parent_id:root.id,
      product_count:0, published:true, synced_at:syncedAt });
    navigation.navigationBySourceId.set(root.id, { rootCategoryId:root.id, rootCategoryName:root.name,
      categoryId:childId, categoryName:root.name, sourcePathIds:[root.id] });
  }
  return navigation;
}

export function hiperberLocations(payload) {
  const areas = flattenBmShippingAreas(payload, null).filter(a => a.enabled);
  const grouped = Map.groupBy(areas, a => a.zoneId);
  return [...grouped.values()].map(group => selectPreferredBmLocation(group))
    .filter(Boolean).sort((a,b) => Number(a.zoneId) - Number(b.zoneId));
}

export function hiperberHeaders(location) {
  return { 'X-TOL-LOCALE': 'es', 'X-TOL-ZONE': String(location.zoneId),
    'X-TOL-SHIPPING-ZONE': location.shippingZoneId, 'X-TOL-CHANNEL': '1', 'X-TOL-CURRENCY': 'EUR' };
}

export function hiperberProductRow(raw, location, navigation, syncedAt) {
  const named = raw?.productData;
  if (!String(raw?.code ?? '').trim() || !String(named?.name || named?.description || '').trim()) return null;
  const prices = (Array.isArray(raw?.priceData?.prices) ? raw.priceData.prices : [])
    .filter(price => ['PRICE', 'OFFER_PRICE'].includes(price?.id));
  // Number(null) and Number('') are zero; missing prices must never become free products.
  if (!prices.length || prices.some(price => {
    const value = price?.value?.centAmount;
    return !['number', 'string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(Number(value));
  })) return null;
  const now = new Date(syncedAt).getTime();
  const activeOffers = (raw.offers ?? []).filter(o =>
    (!o.from || Date.parse(o.from) <= now) && (!o.to || Date.parse(o.to) >= now));
  const source = { ...raw, productData: { ...named, name: named.name || named.description }, offers: activeOffers };
  const product = normalizeBmProduct(source, location);
  if (!Number.isFinite(product.effectivePrice) || product.effectivePrice < 0) return null;
  // Hiperber's numbered-unit discounts retain the individual price.
  if (product.offer && /\b\d+\s*(?:unidad|unidades)\b/i.test(product.offer.description ?? '')) product.offer.type = 'multibuy';
  const path = resolveBmProductNavigation(product, navigation.navigationBySourceId);
  const row = bmProductRow(raw, product, path, syncedAt);
  delete row.gluten_free_label; // BM category IDs are not Hiperber allergen evidence.
  // Discard implausible €/L or €/kg instead of inventing a corrected value.
  const quantity = product.name.match(/(\d+(?:[.,]\d+)?)\s*(ML|CL|L|KG|G)\b/i);
  if (quantity && !/\d+\s*[x×]/i.test(product.name)) {
    const unit = quantity[2].toUpperCase();
    const scale = ['ML','G'].includes(unit) ? 1000 : unit === 'CL' ? 100 : 1;
    const canonical = ['ML','CL','L'].includes(unit) ? 'l' : 'kg';
    const amount = Number(quantity[1].replace(',','.')) / scale;
    const expected = amount > 0 ? product.effectivePrice / amount : null;
    if (canonical === row.price_per_unit_unit && expected > 0 && row.price_per_unit != null
      && Math.abs(row.price_per_unit - expected) > Math.max(0.06, expected * 0.1)) row.price_per_unit = null;
  }
  return { ...row, location_id: location.shippingZoneId,
    cart_category_name: path ? `${path.rootCategoryName} › ${path.categoryName}` : null,
    raw: { ...row.raw, sourceOffers: raw.offers ?? [] } };
}

export function assertHiperberCoverage(summaries, expectedCenters) {
  if (!Number.isInteger(expectedCenters) || expectedCenters < HIPERBER_MIN_CENTERS || !Array.isArray(summaries) || summaries.length !== expectedCenters) throw new Error('Faltan centros Hiperber; no se escribe');
  for (const s of summaries) {
    if (![s.total, s.downloaded, s.accepted, s.rejected].every(n => Number.isInteger(n) && n >= 0)
      || s.total < 5000 || s.downloaded !== s.total || s.accepted + s.rejected !== s.total || s.accepted / s.total < 0.90)
      throw new Error(`Catálogo Hiperber ${s.locationId} incompleto o calidad insuficiente: ${JSON.stringify(s)}; no se escribe`);
  }
}
