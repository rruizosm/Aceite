import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyLidlOffer,
  isLidlOfferCandidate,
  isLidlMinimumQuantityOffer,
  isLidlPlusStoreOffer,
  isLiveLidlStoreOffer,
  lidlCategoryId,
  lidlDescriptionText,
  lidlGlutenFreeLabel,
  lidlOfferConditions,
  lidlOfferMatchesDetail,
  lidlProductMasterRow,
  lidlStoreCategoryRow,
  lidlStoreProductRow,
  normalizeLidlProduct,
  parseLidlPrice,
  resolveLidlGlutenFreeLabels,
} from './lidl.mjs';

test('normaliza el precio por kg y el envase de la butifarra', () => {
  assert.deepEqual(parseLidlPrice({
    price: 3.69,
    annotations: ['1kg = 5.27', '700g'],
  }), {
    unitPrice: 3.69,
    packaging: '700 g',
    pricePerUnit: 5.27,
    pricePerUnitUnit: 'kg',
  });
});

test('deriva precio por unidad cuando Lidl solo publica el número de piezas', () => {
  assert.deepEqual(parseLidlPrice({ price: 2.35, annotations: ['6pieces'] }), {
    unitPrice: 2.35,
    packaging: '6 ud',
    pricePerUnit: 0.3917,
    pricePerUnitUnit: 'ud',
  });
});

test('convierte referencias de 100 ml a euros por litro', () => {
  assert.equal(parseLidlPrice({ price: 2.15, annotations: ['100ml = 0.43', '500ml'] }).pricePerUnit, 4.3);
});

test('conserva el id interno y nunca lo presenta como EAN', () => {
  const row = normalizeLidlProduct({
    id: '8807709681515_ES',
    title: 'Butifarra fresca de cerdo',
    brand: 'Realvalle',
    imageUrl: 'https://example.test/butifarra.png',
    price: { price: 3.69, symbol: '€', annotations: ['1kg = 5.27', '700g'] },
    stockAvailability: { stockIndicator: 'Available' },
    productLine: 'Food',
    listingType: 'Assortment',
    productValidForClickAndCollect: true,
  }, { id: '30', rootId: '30', name: 'Carne' });

  assert.equal(row.id, '8807709681515_ES');
  assert.equal(row.retailer_product_id, '8807709681515_ES');
  assert.equal(row.ean, null);
  assert.equal(row.display_name, 'Butifarra fresca de cerdo');
  assert.equal(row.price_per_unit, 5.27);
  assert.equal(row.available, true);
});

test('namespaces subcategory ids that Lidl reuses below different roots', () => {
  assert.equal(lidlCategoryId('40', '01'), '40:01');
  assert.equal(lidlCategoryId(null, '30'), '30');
});

const bananaOffer = {
  id: 'offer-banana',
  title: 'Banana',
  redemptionChannel: 'Store',
  productIds: ['0080000'],
  offerType: 'StoreSpecialPriceDiscount',
  startValidityDate: '2026-08-31T00:00:00Z',
  endValidityDate: '2026-09-06T23:59:59Z',
  priceBox: {
    largePartNumeric: 0.99,
    smallPartNumeric: 1.49,
    discountMessage: '-33%',
  },
};

test('preselecciona por código de imagen pero exige productCodes del detalle', () => {
  const product = {
    title: 'Banana',
    imageUrl: 'https://static-product-catalog.lidlplus.com/images/123_80000_v1.png',
    price: { price: 1.49 },
  };
  assert.equal(isLidlOfferCandidate(product, bananaOffer), true);
  assert.equal(lidlOfferMatchesDetail({ productCodes: [{ code: '0080000' }] }, bananaOffer), true);
  assert.equal(lidlOfferMatchesDetail({ productCodes: [{ code: '0080001' }] }, bananaOffer), false);
});

test('descarta canales online y ofertas fuera de vigencia', () => {
  assert.equal(isLiveLidlStoreOffer(bananaOffer, '2026-09-04T12:00:00Z'), true);
  assert.equal(isLiveLidlStoreOffer({ ...bananaOffer, redemptionChannel: 'OnlineShop' }, '2026-09-04T12:00:00Z'), false);
  assert.equal(isLiveLidlStoreOffer(bananaOffer, '2026-09-07T00:00:00Z'), false);
});

test('normaliza precio, base, etiqueta y fechas de una oferta verificada', () => {
  const row = applyLidlOffer({ id: 'banana', raw: { title: 'Banana' } }, bananaOffer);
  assert.equal(row.promo_name, '-33%');
  assert.equal(row.promo_price, 0.99);
  assert.equal(row.promo_base_price, 1.49);
  assert.equal(row.promo_start, '2026-08-31');
  assert.equal(row.promo_end, '2026-09-06');
  assert.equal(row.is_lidl_plus_offer, true);
  assert.equal(row.promo_text, null);
  assert.equal(row.raw.offer.id, 'offer-banana');
});

test('clasifica solo el tipo confirmado como precio exclusivo Lidl Plus', () => {
  assert.equal(isLidlPlusStoreOffer({ offerType: 'StoreSpecialPriceDiscount' }), true);
  assert.equal(isLidlPlusStoreOffer({ offerType: 'StorePercentageOnProductDiscount' }), false);
  assert.equal(isLidlPlusStoreOffer({ offerType: 'StorePercentageOnXUnitDiscount' }), false);
  assert.equal(isLidlPlusStoreOffer({}), false);
});

test('una oferta posterior sustituye un indicador Lidl Plus anterior', () => {
  const row = applyLidlOffer({ is_lidl_plus_offer: true }, {
    ...bananaOffer,
    offerType: 'StorePercentageOnXUnitDiscount',
  });
  assert.equal(row.is_lidl_plus_offer, false);
});

test('extrae de la ficha de oferta la condición real de compra', () => {
  const offer = {
    ...bananaOffer,
    characteristicsTitle: 'Limitado a 4 uds. o kg en artículos de peso variable',
    characteristicsDescription: 'Limitado a 4 uds. o kg en artículos de peso variable',
    termsAndConditionsDescription: 'Promoción válida. Oferta sujeta a disponibilidad.',
  };
  const row = applyLidlOffer({}, offer);

  assert.equal(lidlOfferConditions(offer), 'Limitado a 4 uds. o kg en artículos de peso variable');
  assert.equal(row.promo_text, 'Limitado a 4 uds. o kg en artículos de peso variable');
});

test('usa las condiciones completas si Lidl no publica una característica corta', () => {
  assert.equal(lidlOfferConditions({
    termsAndConditionsDescription: 'Promoción válida. Haz click en &#39;código de los productos&#39;.',
  }), "Promoción válida. Haz click en 'código de los productos'.");
});

test('conserva promos de segunda unidad sin inventar precio directo', () => {
  const row = applyLidlOffer({}, {
    ...bananaOffer,
    priceBox: { largePartNumeric: null, smallPartNumeric: null, discountMessage: '-50% 2a ud' },
  });
  assert.equal(row.promo_name, '-50% 2a ud');
  assert.equal(row.promo_price, null);
  assert.equal(row.promo_base_price, null);
});

test('no convierte el coste efectivo de un lote Lidl en precio individual', () => {
  const offer = {
    ...bananaOffer,
    title: 'Floopies',
    packaging: 'Compra min. 3 uds',
    priceBox: {
      largePartNumeric: 0.49,
      smallPartNumeric: 0.59,
      discountMessage: '3x1,49€',
    },
  };
  const row = applyLidlOffer({ unit_price: 0.59 }, offer);

  assert.equal(isLidlMinimumQuantityOffer(offer), true);
  assert.equal(row.promo_name, '3x1,49€');
  assert.equal(row.promo_text, null);
  assert.equal(row.promo_price, null);
  assert.equal(row.promo_base_price, null);
  assert.equal(row.unit_price, 0.59);
});

test('detecta el lote por el 3x aunque Lidl omita la compra mínima', () => {
  assert.equal(isLidlMinimumQuantityOffer({
    priceBox: { discountMessage: '3 x 1.49 €', largePartNumeric: 0.49 },
  }), true);
});

test('separa la ficha maestra de precio, stock y oferta locales', () => {
  const normalized = {
    ...normalizeLidlProduct({
      id: 'p1',
      title: 'Leche entera',
      price: { price: 1.05, annotations: ['1l'] },
      stockAvailability: { stockIndicator: 'Available' },
      productValidForClickAndCollect: true,
    }, { id: '10', rootId: '10', name: 'Lácteos' }),
    synced_at: '2026-09-04T12:00:00.000Z',
  };
  const promoted = applyLidlOffer(normalized, bananaOffer);
  promoted.raw.campaign = { key: 'weekly', offerRegion: '38' };
  const master = lidlProductMasterRow(promoted);
  const local = lidlStoreProductRow(promoted, 'ES3572');

  assert.equal(master.id, 'p1');
  assert.equal('unit_price' in master, false);
  assert.equal('stockAvailability' in master.raw, false);
  assert.equal('price' in master.raw, false);
  assert.equal('campaign' in master.raw, false);
  assert.equal('offer' in master.raw, false);
  assert.equal(local.store_id, 'ES3572');
  assert.equal(local.product_id, 'p1');
  assert.equal(local.unit_price, 1.05);
  assert.equal(local.available, true);
  assert.equal(local.raw.campaign.key, 'weekly');
  assert.equal(local.raw.offer.id, 'offer-banana');
});

test('genera el conteo de categoría por tienda', () => {
  assert.deepEqual(lidlStoreCategoryRow({
    id: '10:2', product_count: 17, published: true, synced_at: 'now',
  }, 'ES2103'), {
    store_id: 'ES2103', category_id: '10:2', product_count: 17,
    published: true, synced_at: 'now',
  });
});

test('registra la procedencia solo cuando una tienda usa el catálogo maestro', () => {
  const row = { id: 'p1', category_ids: [], raw: {}, synced_at: 'now' };
  assert.equal(lidlStoreProductRow(row, 'ES0951', 'ES3572').raw.fallbackSourceStoreId, 'ES3572');
  assert.equal('fallbackSourceStoreId' in lidlStoreProductRow(row, 'ES3572').raw, false);
});

test('la etiqueta sin gluten exige una declaración explícita en el título o la descripción', () => {
  assert.equal(lidlDescriptionText('<ul><li>Pasta sin gluten.</li></ul>'), 'Pasta sin gluten.');
  assert.equal(lidlGlutenFreeLabel('Macarrones de guisantes', '<ul><li>Pasta sin gluten.</li></ul>'), true);
  assert.equal(lidlGlutenFreeLabel('Magdalenas sin gluten', '<ul><li>4 unidades.</li></ul>'), true);
  for (const description of [
    '<ul><li>Pasta de guisantes.</li></ul>',
    'INGREDIENTES: Harina de trigo, gluten de trigo.',
    'Puede contener trazas de los siguientes alérgenos: Cereales que contienen gluten.',
    null,
  ]) assert.equal(lidlGlutenFreeLabel('Macarrón', description), false);
});

test('el detalle solo se consulta para productos sin clasificar o marcados por descripción', async () => {
  const product = (id, title) => normalizeLidlProduct({ id, title, price: { price: 1 } }, { id: 'c1', name: 'Pasta' });
  const rows = [
    product('nuevo', 'Macarrones de guisantes'),
    product('pendiente', 'Macarrón'),
    product('descripcion', 'Fusilli de garbanzos'),
    product('falso', 'Spaghetti'),
    product('titulo', 'Magdalenas sin gluten'),
  ];
  const requested = [];
  const stats = await resolveLidlGlutenFreeLabels(rows, {
    known: new Map([['pendiente', null], ['descripcion', true], ['falso', false], ['titulo', true]]),
    fetchDetail: async (id) => {
      requested.push(id);
      return { description: id === 'pendiente' ? 'Pasta de trigo.' : '<ul><li>Pasta sin gluten.</li></ul>' };
    },
  });
  assert.deepEqual(requested.sort(), ['descripcion', 'nuevo', 'pendiente']);
  assert.deepEqual(rows.map((row) => row.gluten_free_label), [true, false, true, false, true]);
  assert.deepEqual(stats, { checked: 3, failed: 0, skipped: 0, labeled: 2 });
  assert.equal(lidlProductMasterRow(rows[0]).gluten_free_label, true);
});

test('un fallo o el límite de fichas conservan el valor anterior sin bloquear el catálogo', async () => {
  const product = (id) => normalizeLidlProduct({ id, title: 'Pasta', price: { price: 1 } }, { id: 'c1', name: 'Pasta' });
  const rows = ['marcado', 'nuevo', 'aplazado'].map(product);
  const stats = await resolveLidlGlutenFreeLabels(rows, {
    known: new Map([['marcado', true]]),
    fetchDetail: async () => { throw new Error('HTTP 503'); },
    maxDetails: 2,
    concurrency: 1,
  });
  assert.deepEqual(rows.map((row) => row.gluten_free_label), [true, null, null]);
  assert.deepEqual(stats, { checked: 0, failed: 2, skipped: 1, labeled: 0 });
});

const embeddedOffer = (overrides = {}) => ({
  largePartNumeric: 1.19,
  smallPartNumeric: 1.75,
  largePartString: null,
  smallPartString: null,
  priceSymbol: '€/kg',
  discountMessage: '-32%',
  packaging: null,
  startValidityDateUtc: '2026-11-01T23:00:01Z',
  endValidityDateUtc: '2026-11-08T22:59:59Z',
  termsAndConditionsDescription: '<p>Promoción válida del 02/11/2026 al 08/11/2026. Limitado a 4 unidad/es o kg (en artículos de peso variable). Oferta sujeta a disponibilidad.</p>',
  ...overrides,
});
const listedProduct = (price, lidlPlusOffer) => normalizeLidlProduct({
  id: '8800478701419_ES',
  title: 'Patata granel',
  imageUrl: 'https://mam.cdn.schwarz/m/6422697_m.png',
  price: { price, priceWithoutDeposit: price, symbol: '€', annotations: ['1kg'], lidlPlusOffer },
}, { id: '1001:1001', rootId: '1001', name: 'Verduras' });

test('toma el precio Lidl Plus del producto aunque la referencia difiera del catálogo', () => {
  const row = listedProduct(1.79, embeddedOffer());
  assert.equal(row.unit_price, 1.79);
  assert.equal(row.promo_price, 1.19);
  assert.equal(row.promo_base_price, 1.79);
  assert.equal(row.promo_name, '-32%');
  assert.equal(row.promo_text, 'Limitado a 4 unidad/es o kg (en artículos de peso variable)');
  assert.equal(row.promo_start, '2026-11-02');
  assert.equal(row.promo_end, '2026-11-08');
  assert.equal(row.is_lidl_plus_offer, true);
});

test('los lotes y descuentos sin precio directo conservan la etiqueta y el precio normal', () => {
  for (const [offer, label] of [
    [{ largePartNumeric: null, smallPartNumeric: null, largePartString: 'Oferta', discountMessage: '3x1,49€' }, '3x1,49€'],
    [{ largePartNumeric: 0.49, smallPartNumeric: 0.65, discountMessage: '3x1,49€' }, '3x1,49€'],
    [{ largePartNumeric: null, smallPartNumeric: null, largePartString: '-20%', discountMessage: 'Desde 0,63€' }, '-20% · Desde 0,63€'],
  ]) {
    const row = listedProduct(0.79, embeddedOffer(offer));
    assert.equal(row.promo_price, null);
    assert.equal(row.promo_base_price, null);
    assert.equal(row.promo_name, label);
    assert.equal(row.is_lidl_plus_offer, true);
  }
});

test('una oferta que no baja del precio de catálogo no cambia el producto', () => {
  const row = listedProduct(0.65, embeddedOffer({ largePartNumeric: 0.69, smallPartNumeric: 0.85, discountMessage: '-18%' }));
  assert.equal(row.promo_name, 'Lidl Plus');
  assert.equal(row.promo_price, null);
  assert.equal(row.promo_base_price, null);
  assert.equal(row.is_lidl_plus_offer, true);
});

test('sin oferta incrustada el producto no recibe promoción', () => {
  const row = listedProduct(1.79, null);
  assert.equal(row.promo_name, null);
  assert.equal(row.promo_price, null);
  assert.equal(row.is_lidl_plus_offer, false);
});
