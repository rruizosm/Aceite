import { canonicalPricePerUnit, toNumber } from './price.mjs';
import { hasGlutenFreeName } from './gluten-free-names.mjs';

const round4 = (value) => Math.round(value * 10000) / 10000;

function annotationText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function unitToken(raw) {
  const value = String(raw ?? '').toLowerCase();
  if (/^pieces?$/.test(value)) return 'ud';
  return value;
}

function quantityUnit(raw) {
  const text = annotationText(raw).toLowerCase().replace(/\s/g, '');
  const multi = text.match(/^(\d+(?:[.,]\d+)?)x(\d+(?:[.,]\d+)?)(ml|cl|l|g|kg|ud|pieces?)$/);
  if (multi) {
    const packs = toNumber(multi[1]);
    const quantity = toNumber(multi[2]);
    if (!packs || !quantity) return null;
    return { quantity: packs * quantity, unit: unitToken(multi[3]) };
  }
  const single = text.match(/^(\d+(?:[.,]\d+)?)(ml|cl|l|g|kg|ud|pieces?)$/);
  if (!single) return null;
  return { quantity: toNumber(single[1]), unit: unitToken(single[2]) };
}

function packagingLabel(raw) {
  const parsed = quantityUnit(raw);
  if (!parsed?.quantity || !parsed.unit) return annotationText(raw) || null;
  const quantity = Number.isInteger(parsed.quantity)
    ? String(parsed.quantity)
    : String(parsed.quantity).replace('.', ',');
  return `${quantity} ${parsed.unit}`;
}

function pricePerUnitFromQuantity(price, quantity, unit) {
  if (!price || !quantity || quantity <= 0) return null;
  if (unit === 'ud') return { value: round4(price / quantity), unit: 'ud' };
  return canonicalPricePerUnit(price, `${quantity}${unit}`);
}

/** Normaliza las anotaciones de precio que devuelve Product Catalog de Lidl. */
export function parseLidlPrice(priceData) {
  const unitPrice = toNumber(priceData?.priceWithoutDeposit ?? priceData?.price);
  const annotations = (priceData?.annotationsWithoutDeposit ?? priceData?.annotations ?? [])
    .map(annotationText)
    .filter(Boolean);

  let pricePerUnit = null;
  let packaging = null;
  for (const annotation of annotations) {
    const reference = annotation.match(/^(\d+(?:[.,]\d+)?)\s*(ml|cl|l|g|kg|pieces?)\s*=\s*(\d+(?:[.,]\d+)?)/i);
    if (reference && !pricePerUnit) {
      const quantity = toNumber(reference[1]);
      const amount = toNumber(reference[3]);
      const unit = unitToken(reference[2]);
      pricePerUnit = unit === 'ud'
        ? { value: round4(amount / quantity), unit: 'ud' }
        : canonicalPricePerUnit(amount, `${quantity}${unit}`);
      continue;
    }
    if (!annotation.includes('=')) packaging = packagingLabel(annotation);
  }

  if (!pricePerUnit && packaging) {
    const parsed = quantityUnit(packaging);
    if (parsed) pricePerUnit = pricePerUnitFromQuantity(unitPrice, parsed.quantity, parsed.unit);
  }

  return {
    unitPrice,
    packaging,
    pricePerUnit: pricePerUnit?.value ?? null,
    pricePerUnitUnit: pricePerUnit?.unit ?? null,
  };
}

function offerText(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.trim() || null;
  for (const key of ['title', 'description', 'text', 'label']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
  }
  return null;
}

function decodeHtmlEntities(value) {
  return annotationText(value)
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/** Condición de compra publicada en la ficha de la oferta de Lidl Plus. */
export function lidlOfferConditions(offer) {
  for (const value of [
    offer?.characteristicsDescription,
    offer?.characteristicsTitle,
    offer?.termsAndConditionsDescription,
  ]) {
    const text = decodeHtmlEntities(value);
    if (text) return text;
  }
  return null;
}

const normalizeOfferCode = (value) => {
  const digits = String(value ?? '').trim().replace(/\D/g, '');
  return digits ? digits.replace(/^0+(?=\d)/, '') : null;
};

const normalizeOfferTitle = (value) => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const offerCodes = (offer) => new Set(
  (Array.isArray(offer?.productIds) ? offer.productIds : [])
    .map(normalizeOfferCode)
    .filter(Boolean),
);

const catalogImageCodes = (product) => {
  const filename = String(product?.imageUrl ?? '').split('/').at(-1)?.split('?')[0] ?? '';
  return filename
    .split('_')
    .filter((part) => /^\d+$/.test(part))
    .map(normalizeOfferCode)
    .filter(Boolean);
};

const isoDate = (value) => {
  if (!value) return null;
  const timestamp = Date.parse(String(value));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
};

const positiveNumber = (value) => {
  const parsed = toNumber(value);
  return parsed != null && parsed > 0 ? parsed : null;
};

/** Solo considera las promociones de tienda activas en el instante indicado. */
export function isLiveLidlStoreOffer(offer, now = new Date()) {
  if (offer?.redemptionChannel !== 'Store') return false;
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(String(now));
  if (!Number.isFinite(nowMs)) return false;
  const startMs = offer.startValidityDate ? Date.parse(String(offer.startValidityDate)) : null;
  const endMs = offer.endValidityDate ? Date.parse(String(offer.endValidityDate)) : null;
  if (startMs != null && !Number.isFinite(startMs)) return false;
  if (endMs != null && !Number.isFinite(endMs)) return false;
  return (startMs == null || startMs <= nowMs) && (endMs == null || endMs >= nowMs);
}

/**
 * Preselección barata antes de consultar el detalle. El código incrustado en
 * la imagen o, como respaldo, nombre+precio ordinario reducen las peticiones;
 * nunca bastan por sí solos para guardar una oferta.
 */
export function isLidlOfferCandidate(product, offer) {
  const codes = offerCodes(offer);
  if (!codes.size) return false;
  if (catalogImageCodes(product).some((code) => codes.has(code))) return true;

  const offerTitle = normalizeOfferTitle(offer?.title);
  const productTitle = normalizeOfferTitle(product?.title);
  const regularPrice = positiveNumber(offer?.priceBox?.smallPartNumeric);
  const catalogPrice = positiveNumber(product?.price?.priceWithoutDeposit ?? product?.price?.price);
  return Boolean(offerTitle && productTitle === offerTitle && regularPrice != null && catalogPrice === regularPrice);
}

/** Confirmación canónica: productCodes del detalle debe contener un productId de la oferta. */
export function lidlOfferMatchesDetail(detail, offer) {
  const codes = offerCodes(offer);
  if (!codes.size) return false;
  return (Array.isArray(detail?.productCodes) ? detail.productCodes : [])
    .some((entry) => codes.has(normalizeOfferCode(entry?.code)));
}

function lidlOfferLabel(offer) {
  const percentage = annotationText(offer?.priceBox?.largePartString);
  const message = annotationText(offer?.priceBox?.discountMessage);
  const parts = [];
  const compactPercentage = percentage.replace(/\s+/g, '');
  const compactMessage = message.replace(/\s+/g, '');
  if (percentage && /^-\s*\d+\s*%$/.test(percentage) && !compactMessage.includes(compactPercentage)) {
    parts.push(compactPercentage);
  }
  if (message) parts.push(message);
  return parts.join(' · ') || percentage || message || 'Oferta';
}

/**
 * Lidl rellena `largePartNumeric` con el coste efectivo por unidad de algunos
 * lotes (p. ej. 0,49 para «3x1,49€»). Ese importe exige comprar varias
 * unidades, así que no es un precio individual directo.
 */
export function isLidlMinimumQuantityOffer(offer) {
  const text = [
    offer?.priceBox?.discountMessage,
    offer?.priceBox?.largePartString,
    offer?.priceBox?.smallPartString,
    offer?.packaging,
  ].map(annotationText).filter(Boolean).join(' ');
  return /\b\d+\s*[x×]\s*\d+(?:[.,]\d+)?\s*€?/iu.test(text)
    || /\bcompra\s+m[ií]n(?:imo|\.)?\s*\d+\s*(?:uds?\.?|unidades?)\b/iu.test(text);
}

/**
 * El feed de tienda distingue los precios exclusivos para clientes Lidl Plus
 * mediante StoreSpecialPriceDiscount. Se mantiene una lista cerrada para no
 * presentar como condicionada una promoción cuyo contrato aún no conocemos.
 */
export function isLidlPlusStoreOffer(offer) {
  return String(offer?.offerType ?? '').trim() === 'StoreSpecialPriceDiscount';
}

const madridDate = (value) => {
  const timestamp = Date.parse(String(value ?? ''));
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(timestamp)
    : null;
};

/**
 * Adapta al contrato del feed la oferta que Lidl incrusta en `price.lidlPlusOffer`
 * de cada producto. Es específica de la tienda consultada, así que no necesita
 * casarse con /offers. De las condiciones legales solo se conserva el límite.
 */
export function embeddedLidlPlusOffer(offer) {
  if (!offer || typeof offer !== 'object') return null;
  const limit = lidlDescriptionText(offer.termsAndConditionsDescription).match(/limitado a [^.]+/i);
  return {
    offerType: 'StoreSpecialPriceDiscount',
    priceBox: {
      largePartNumeric: offer.largePartNumeric,
      largePartString: offer.largePartString,
      smallPartNumeric: offer.smallPartNumeric,
      smallPartString: offer.smallPartString,
      discountMessage: offer.discountMessage,
    },
    packaging: offer.packaging,
    characteristicsDescription: limit?.[0] ?? null,
    startValidityDate: madridDate(offer.startValidityDateUtc),
    endValidityDate: madridDate(offer.endValidityDateUtc),
  };
}

/**
 * Aplica al contrato de BD una oferta ya verificada. El precio tachado es el
 * de catálogo de la tienda: la referencia de la oferta es común y puede diferir.
 * Una oferta que no mejora ese precio no se aplica.
 */
export function applyLidlOffer(row, offer) {
  const promoPrice = isLidlMinimumQuantityOffer(offer)
    ? null
    : positiveNumber(offer?.priceBox?.largePartNumeric);
  const listedPrice = positiveNumber(row?.unit_price);
  if (promoPrice != null && listedPrice != null && promoPrice >= listedPrice) return { ...row };
  const sourceBasePrice = positiveNumber(offer?.priceBox?.smallPartNumeric);
  const referencePrice = listedPrice ?? sourceBasePrice;
  const basePrice = promoPrice != null && referencePrice != null && referencePrice > promoPrice
    ? referencePrice
    : null;
  const promoName = lidlOfferLabel(offer);
  const sourcePromoText = lidlOfferConditions(offer);
  const promoText = sourcePromoText?.toLowerCase() === promoName.toLowerCase()
    ? null
    : sourcePromoText;
  return {
    ...row,
    promo_name: promoName,
    promo_text: promoText,
    promo_price: promoPrice,
    promo_base_price: basePrice,
    promo_start: isoDate(offer?.startValidityDate),
    promo_end: isoDate(offer?.endValidityDate),
    is_lidl_plus_offer: isLidlPlusStoreOffer(offer),
    raw: { ...(row?.raw ?? {}), offer },
  };
}

export function lidlCategoryId(parentId, categoryId) {
  return parentId ? `${parentId}:${categoryId}` : String(categoryId);
}

/**
 * Convierte un producto del listado público de Lidl al contrato común.
 * `id` y `retailer_product_id` son identificadores internos: nunca se infiere EAN.
 */
export function normalizeLidlProduct(product, category) {
  const parsed = parseLidlPrice(product?.price);
  const rawPrice = product?.price ?? {};
  const oldPrice = toNumber(rawPrice.oldPrice);
  const hasPublicDiscount = oldPrice != null && parsed.unitPrice != null && oldPrice > parsed.unitPrice;
  const hasLidlPlusOffer = Boolean(rawPrice.lidlPlusOffer);
  const id = String(product?.id ?? '').trim();
  const stockIndicator = String(product?.stockAvailability?.stockIndicator ?? '').trim() || null;
  const displayName = String(product?.title ?? '').trim();
  const symbol = String(rawPrice.symbol ?? '€').trim() || '€';

  const row = {
    id,
    retailer_product_id: id || null,
    ean: null,
    display_name: displayName,
    gluten_free_label: hasGlutenFreeName(displayName),
    brand: String(product?.brand ?? '').trim() || null,
    packaging: String(product?.subtitle ?? '').trim() || parsed.packaging,
    thumbnail: String(product?.imageUrl ?? '').trim() || null,
    category_id: category.id,
    category_name: category.name,
    category_ids: [...new Set([category.rootId, category.id].filter(Boolean))],
    unit_price: parsed.unitPrice,
    price_format: parsed.unitPrice != null
      ? `${parsed.unitPrice.toFixed(2).replace('.', ',')} ${symbol}`
      : null,
    price_per_unit: parsed.pricePerUnit,
    price_per_unit_unit: parsed.pricePerUnitUnit,
    promo_name: hasLidlPlusOffer ? 'Lidl Plus' : (hasPublicDiscount ? 'Oferta' : null),
    promo_text: offerText(rawPrice.lidlPlusOffer ?? rawPrice.discount),
    promo_price: null,
    promo_base_price: hasPublicDiscount ? oldPrice : null,
    promo_start: null,
    promo_end: null,
    is_lidl_plus_offer: hasLidlPlusOffer,
    available: stockIndicator === 'Available',
    stock_indicator: stockIndicator,
    product_line: String(product?.productLine ?? '').trim() || null,
    listing_type: String(product?.listingType ?? '').trim() || null,
    click_collect: product?.productValidForClickAndCollect === true,
    published: true,
    raw: product,
  };
  const plusOffer = embeddedLidlPlusOffer(rawPrice.lidlPlusOffer);
  return plusOffer ? applyLidlOffer(row, plusOffer) : row;
}

/** Texto plano de la descripción HTML de la ficha de Lidl. */
export function lidlDescriptionText(description) {
  return decodeHtmlEntities(String(description ?? '').replace(/<[^>]*>/g, ' '));
}

/**
 * Lidl solo declara algunas pastas sin gluten en la descripción de la ficha
 * («Pasta sin gluten.»), no en el título. Exige esa declaración explícita:
 * ingredientes y categoría nunca bastan.
 */
export function lidlGlutenFreeLabel(title, description) {
  return hasGlutenFreeName(title, lidlDescriptionText(description));
}

/**
 * Completa `gluten_free_label` sin descargar todas las fichas en cada tienda.
 * La etiqueta es de la ficha, compartida entre tiendas: solo se consulta el
 * detalle de productos nuevos, sin clasificar (NULL) o ya marcados por su
 * descripción, para que la señal no se pierda al reescribir el maestro. Un
 * fallo conserva el valor anterior y nunca bloquea el catálogo.
 */
export async function resolveLidlGlutenFreeLabels(rows, {
  known = new Map(), fetchDetail, maxDetails = 400, concurrency = 4,
}) {
  const pending = rows.filter((row) => row.gluten_free_label !== true && known.get(row.id) !== false);
  const queue = pending.slice(0, maxDetails);
  const stats = { checked: 0, failed: 0, skipped: pending.length - queue.length, labeled: 0 };
  for (const row of pending.slice(maxDetails)) row.gluten_free_label = known.get(row.id) ?? null;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const row = queue.shift();
      if (!row) break;
      try {
        const detail = await fetchDetail(row.id);
        row.gluten_free_label = lidlGlutenFreeLabel(row.display_name, detail?.description);
        stats.checked++;
        if (row.gluten_free_label) stats.labeled++;
      } catch {
        row.gluten_free_label = known.get(row.id) ?? null;
        stats.failed++;
      }
    }
  }));
  return stats;
}

/** Ficha compartida entre tiendas. Nunca conserva campos locales en `raw`. */
export function lidlProductMasterRow(row) {
  const raw = { ...(row.raw ?? {}) };
  delete raw.price;
  delete raw.stockAvailability;
  delete raw.productValidForClickAndCollect;
  delete raw.campaign;
  delete raw.offer;
  return {
    id: row.id,
    retailer_product_id: row.retailer_product_id,
    ean: row.ean,
    display_name: row.display_name,
    gluten_free_label: row.gluten_free_label,
    brand: row.brand,
    packaging: row.packaging,
    thumbnail: row.thumbnail,
    product_line: row.product_line,
    listing_type: row.listing_type,
    published: row.published,
    raw,
    synced_at: row.synced_at,
  };
}

/** Datos que solo son autoritativos para una tienda Lidl concreta. */
export function lidlStoreProductRow(row, storeId, sourceStoreId = storeId) {
  return {
    store_id: storeId,
    product_id: row.id,
    category_id: row.category_id,
    category_name: row.category_name,
    category_ids: row.category_ids,
    unit_price: row.unit_price,
    price_format: row.price_format,
    price_per_unit: row.price_per_unit,
    price_per_unit_unit: row.price_per_unit_unit,
    promo_name: row.promo_name,
    promo_text: row.promo_text,
    promo_price: row.promo_price,
    promo_base_price: row.promo_base_price,
    promo_start: row.promo_start,
    promo_end: row.promo_end,
    is_lidl_plus_offer: row.is_lidl_plus_offer,
    available: row.available,
    stock_indicator: row.stock_indicator,
    click_collect: row.click_collect,
    published: row.published,
    raw: {
      price: row.raw?.price ?? null,
      stockAvailability: row.raw?.stockAvailability ?? null,
      productValidForClickAndCollect: row.raw?.productValidForClickAndCollect ?? null,
      campaign: row.raw?.campaign ?? null,
      offer: row.raw?.offer ?? null,
      ...(sourceStoreId !== storeId ? { fallbackSourceStoreId: sourceStoreId } : {}),
    },
    observed_at: row.synced_at,
    synced_at: row.synced_at,
  };
}

export function lidlStoreCategoryRow(category, storeId) {
  return {
    store_id: storeId,
    category_id: category.id,
    product_count: category.product_count,
    published: category.published,
    synced_at: category.synced_at,
  };
}
