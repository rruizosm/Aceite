import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { screenRoot } from './helpers/react-screen.mjs';
import * as jsxRuntime from 'react/jsx-runtime';
import * as pager from '../../src/lib/multiStorePager.ts';
import * as scope from '../../src/lib/catalogSearchScope.ts';
import { loadSource } from './helpers/load-source.mjs';

const generation = loadSource('hooks/useCatalogSearchGeneration.ts', { react: React, '../lib/catalogSearchScope': scope });
const hooks = loadSource('hooks/useStoreFeed.ts', {
  react: React, '../lib/catalogSearchScope': scope, '../lib/multiStorePager': pager,
  './useCatalogSearchGeneration': generation,
});
const sort = loadSource('lib/sort.ts', { '../i18n': { getLanguage: () => 'es' } });
const keys = ['dia','aldi','carrefour','consum','esclat','plusfresc','gadis'];
const stores = keys.map(key => ({ key, name: key }));
const product = (store, i) => ({ store, id: String(i), name: 'Pan ' + i, unitPrice: i, categoryName: 'Pan' });
const products = (store, offset, limit) => Array.from({ length: limit }, (_, i) => product(store, offset + i));
const tick = () => new Promise(resolve => setImmediate(resolve));

async function screen(t, name, api, initial = {}) {
  const root = screenRoot(t);
  const current = {};
  const capture = key => props => { current[key] = props; return null; };
  const Empty = () => null;
  const View = ({ children }) => children;
  const Button = props => {
    if (props.accessibilityLabel?.startsWith('catalog.searchProducts')) current.open = props.onPress;
    return props.children;
  };
  let timer;
  const settings = { store: 'dia', glutenOnly: false, setStore() {}, setGlutenOnly() {}, ...initial };
  const catalog = { OFFER_STORES: keys, offerTypesForStore: () => [], peekWeeklyNewProducts() {},
    peekPriceChanges() {}, peekStoreOffers() {}, ...api };
  const facets = loadSource('hooks/useFeedCategories.ts', {
    react: React, '../api/catalog': catalog, '../lib/sort': sort, './useCatalogSearchGeneration': generation,
  });
  const timers = { setTimeout(fn) { timer = fn; return fn; }, clearTimeout(fn) { if (fn === timer) timer = null; } };
  const search = loadSource('hooks/useCatalogProductSearch.ts', {
    react: React, '../api/catalog': catalog, '../lib/catalogSearch': api,
    '../constants/stores': { CATALOG_STORE_KEYS: keys }, './useStoreFeed': hooks, '../lib/sort': sort,
  }, timers);
  const Screen = loadSource('screens/' + name + 'Screen.tsx', {
    react: { ...React, default: React }, 'react/jsx-runtime': jsxRuntime,
    'react-native': {
      View, Text: Empty, StatusBar: Empty, TouchableOpacity: Button, TextInput: capture('input'), Platform:{ OS:'ios' },
      Pressable: Button, ActivityIndicator: Empty, Image: Empty, Modal: Empty,
      Animated: { View, Value: class { setValue() {} interpolate() { return 0; } } },
      StyleSheet: { create: value => value },
    },
    '@react-navigation/native': { useNavigation: () => ({}), useIsFocused: () => true }, '@expo/vector-icons/Ionicons': Empty,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '../hooks/useHeaderTopPadding': { useHeaderTopPadding: () => 0 },
    '../hooks/useHiperberAvailability': { useHiperberAvailability: () => false },
    '../hooks/useReducedMotion': { useReducedMotion: () => true },
    '../context/ProfileContext': { useProfile: () => ({ profile: { catalogStores: keys }, isPremium: true }) },
    '../context/LanguageContext': { useTranslation: () => ({ t: (key, values) => key + JSON.stringify(values), lang:'es' }) },
    '../context/ThemeContext': { useTheme: () => ({ scheme:'light' }), useThemedStyles: () => ({}) },
    '../context/CatalogStoreContext': { useCatalogStore: () => settings },
    '../constants/colors': { colors: {} }, '../constants/typography': { fonts: {} },
    '../constants/limits': { limitsApply: () => false, catalogStoreRequiresPlus: () => false, allStoresRequiresPlus: () => false },
    '../constants/stores': { CATALOG_STORES: stores, CATALOG_STORE_KEYS: keys, storesWithLidlSecond: data => data },
    '../constants/regions': { storeInRegion: () => true, regionFromPostalCode: () => null },
    '../components/GlassSurface': { glassAvailable: false, default: View },
    '../components/StoreProductList': capture('list'), '../components/FeedRetry': capture('retry'),
    '../components/CatalogFilterButton': capture('filter'), '../components/ProductFilterSheet': capture('sheet'),
    '../components/StoreDropdown': Empty, '../components/ViewModeToggle': Empty,
    '../components/PaywallModal': Empty, '../components/SlidingSegments': Empty,
    '../hooks/useStoreFeed': hooks, '../hooks/useFeedCategories': facets,
    '../hooks/useCatalogProductSearch': search, '../hooks/useCatalogSearchGeneration': generation,
    '../hooks/useTabBarBottomPadding': { useTabBarBottomPadding: () => 0 },
    '../components/bottom-tabs-pager/PagerNativeScroll': { PagerNativeScrollView: View, PagerNativeFlatList: Empty },
    '../api/catalogBrowse': { peekBrowsePage() {}, loadBrowsePage: async () => ({ items:[], nextCursor:null }), ...api },
    '../components/catalogBrowserStyles': {}, '../components/CatalogCategoryRow': { CatalogCategoryActions: Empty, CatalogCategoryRow: Empty },
    '../components/CatalogFilterSheet': Empty, '../components/CatalogTabSelector': capture('tabs'),
    '../components/CatalogSearchField': capture('input'), '../components/LidlStoreButton': Empty,
    '../components/AllStoresInfoModal': Empty, '../components/StoreInfoButton': Empty,
    '../components/StoreFavoriteButton': Empty, '../components/LidlStorePicker': Empty,
    '../constants/glutenFilterStores': { GLUTEN_FILTER_STORES: new Set(keys) },
    '../navigation/openCatalogCategory': {}, '../api/mercadona': {}, '../api/profile': {}, '../lib/multiStorePager': pager,
    '../lib/sort': sort, '../api/catalog': catalog,
  }, timers).default;
  current.render = async (change = {}) => act(async () => {
    Object.assign(settings, change);
    root.render(React.createElement(Screen));
  });
  current.query = async (value) => {
    if (!current.input) await act(async () => current.open());
    await act(async () => (current.input.onChangeText ?? current.input.onChange)(value));
    await act(async () => { timer?.(); });
  };
  current.more = async () => act(async () => {
    current.list.onEndReached();
    current.list.onEndReached();
    await tick();
  });
  await current.render();
  return current;
}

for (const name of ['NewArrivals','Offers']) {
  test(name + ' descarta una respuesta antigua y desbloquea el cambio a una tienda en caché', async t => {
    const slow = Promise.withResolvers();
    const requests = [];
    const page = (store, offset) => {
      const items = products(store, offset, 50);
      const next = offset ? null : 50;
      return name === 'Offers'
        ? { items: items.map(product => ({ product })), nextCursor: next && { name: next, id: '49' } }
        : { items, nextOffset: next };
    };
    const load = (store, offset) => {
      requests.push([store, offset]);
      return store === 'dia' && offset ? slow.promise : Promise.resolve(page(store, offset));
    };
    const peek = store => store === 'aldi' ? page(store, 0) : undefined;
    const c = await screen(t, name, {
      peekWeeklyNewProducts: peek, peekStoreOffers: peek,
      fetchStoreOffers: (store, cursor) => load(store, cursor?.name ?? 0),
      fetchWeeklyNewProducts: (store, _region, _cp, _limit, offset) => load(store, offset),
    });
    const old = c.list.onEndReached;
    await c.more();
    assert.equal(c.list.loadingMore, true);
    await c.render({ store:'aldi' });
    assert.equal(c.list.loadingMore, false);
    await act(async () => { old(); slow.resolve(page('dia', 50)); await tick(); });
    await c.more();
    assert.equal(c.list.products.length,100);
    assert.ok(c.list.products.every(p => p.store === 'aldi'));
    assert.equal(new Set(c.list.products.map(p => p.id)).size,100);
    assert.deepEqual(requests,[['dia',0],['dia',50],['aldi',50]]);
  });
}

test('Ofertas completa una página filtrada en caché y reserva el sobrante sin descargarla otra vez', async t => {
  const calls = [];
  const offers = (start, limit) => products('dia', start, limit).map(product => ({ product }));
  const c = await screen(t, 'Offers', {
    peekStoreOffers: () => ({ items: offers(0, 1), nextCursor: { name: 1, id: '0' } }),
    fetchStoreOffers: async (_store, cursor, _region, _cp, limit) => {
      calls.push(cursor.name);
      return { items: offers(cursor.name, limit), nextCursor: null };
    },
  });
  assert.equal(c.list.products.length, 50);
  await c.more();
  assert.deepEqual(c.list.products.map(p => p.id), products('dia', 0, 51).map(p => p.id));
  assert.deepEqual(calls, [1]);
});

test('la misma búsqueda de Novedades conserva 50, 100 y 150 filas y una nueva vuelve a 50', async t => {
  const calls = [];
  const c = await screen(t, 'NewArrivals', {
    fetchWeeklyNewProducts: async (store, _region, _cp, limit, offset, filters) => {
      calls.push([filters.search,offset]);
      return { items: products(store, offset, limit), nextOffset: offset + limit };
    },
  });
  await c.query('pan');
  assert.equal(c.list.products.length,50);
  await c.more();
  assert.equal(c.list.products.length,100);
  await c.more();
  await c.render();
  assert.equal(c.list.products.length,150);
  await c.query('pera');
  assert.equal(c.list.products.length,50);
  assert.deepEqual(calls, [['',0],['pan',0],['pan',50],['pan',100],['pera',0]]);
});

for (const name of ['NewArrivals', 'PriceChanges']) {
  test(name + ': sin gluten y búsqueda conservan la página previa y no reintentan automáticamente', async t => {
    const calls = [];
    let fail = true;
    const load = (store, limit, offset, filters) => {
      if (!filters.search) return { items: [], nextOffset: null };
      assert.equal(filters.search, 'pan');
      assert.equal(filters.glutenOnly, true);
      calls.push(offset);
      if (offset > 0 && fail) throw new Error('timeout');
      const items = products(store, offset, limit);
      return {
        items: name === 'NewArrivals' ? items : items.map(product => ({
          product, prevPrice: 3, newPrice: 2, deltaPct: -33.3,
        })),
        nextOffset: offset ? null : limit,
      };
    };
    const c = await screen(t, name, {
      fetchWeeklyNewProducts: async (store, _region, _cp, limit, offset, filters) => load(store, limit, offset, filters),
      fetchPriceChanges: async (store, _dir, _region, _cp, limit, offset, _sort, _lidl, filters) => load(store, limit, offset, filters),
    }, { glutenOnly:true });
    await c.query('pan');
    await c.more();
    for (let n=0; n<4; n++) { await c.render(); await c.more(); }
    assert.equal(c.list.products.length,50);
    assert.deepEqual(calls,[0,50]);
    assert.deepEqual(c.retry.stores,['dia']);
    assert.equal(c.list.error,false);
    fail = false;
    await act(async () => { c.retry.onRetry(); c.retry.onRetry(); });
    assert.equal(c.list.products.length,100);
    assert.deepEqual(c.retry.stores,[]);
    assert.deepEqual(calls,[0,50,50]);
    if (name === 'PriceChanges') {
      assert.equal(c.list.products[1].unitPrice,1);
      assert.equal(c.list.products[1].priceChange,undefined);
      assert.match(c.list.products[1].priceEventLabel,/2,00 €/);
      assert.equal(c.list.products[2].priceChange.direction,'down');
    }
  });
}

test('seis tiendas disponibles y un timeout, con reintento selectivo y sin perder identidades', async t => {
  const calls = [];
  let fail = true;
  const c = await screen(t, 'NewArrivals', {
    fetchWeeklyNewProducts: async (store, _region, _cp, limit) => {
      calls.push([store,limit]);
      if (store === 'dia' && fail) throw new Error('timeout');
      const items = [product(store, 1 + keys.indexOf(store))];
      return { items: items.concat(items), nextOffset:null };
    },
  },{store:'all'});
  assert.equal(c.list.products.length,6);
  assert.deepEqual(c.retry.stores,['dia']);
  assert.equal(c.list.error,false);
  assert.deepEqual(calls,keys.map(key => [key,12]));
  fail = false;
  await act(async () => c.retry.onRetry());
  assert.deepEqual(calls.slice(7),[['dia',12]]);
  assert.deepEqual(c.list.products.map(p => p.store),keys);
  assert.deepEqual(c.retry.stores,[]);
});

test('si fallan todas se para hasta el reintento, incluso tras volver a renderizar', async t => {
  let calls = 0;
  let fail = true;
  const c = await screen(t, 'Offers', {
    fetchStoreOffers: async (store) => {
      calls++;
      if (fail) throw new Error('offline');
      return { items: [{ product: product(store,1) }], nextCursor:null };
    },
  },{store:'all'});
  await c.render();
  await c.more();
  assert.equal(c.list.error,true);
  assert.deepEqual(c.retry.stores,keys);
  assert.equal(calls,7);
  fail = false;
  await act(async () => c.retry.onRetry());
  assert.equal(calls,14);
  assert.equal(c.list.products.length,7);
  assert.equal(c.list.error,false);
});

test('Ofertas mezcla siete tiendas intercaladas con 84 filas iniciales y reutiliza los sobrantes', async t => {
  const calls = [];
  const c = await screen(t, 'Offers', {
    fetchStoreOffers: async (store, cursor, _region, _cp, limit) => {
      const offset = cursor?.name ?? 0;
      calls.push([store,offset,limit]);
      const items = Array.from({ length:limit }, (_,i) => ({
        product: product(store, (i+offset)*keys.length + keys.indexOf(store)),
      }));
      return { items, nextCursor:{ name:offset+limit, id:store } };
    },
  },{store:'all'});
  assert.deepEqual(calls, keys.map(store=>[store,0,12]));
  assert.deepEqual(c.list.products.map(p => p.unitPrice), Array.from({length:50},(_,i)=>i));
  await c.more();
  assert.deepEqual(c.list.products.map(p => p.unitPrice), Array.from({length:100},(_,i)=>i));
  assert.equal(calls.filter(([,offset]) => offset===0).length,7);
});

test('cambiar de cuenta invalida respuestas, caché y callbacks de paginación anteriores', async t => {
  const pending = Promise.withResolvers();
  let requests = 0;
  const c = await screen(t, 'NewArrivals', {
    fetchWeeklyNewProducts: async (store) => ++requests === 1
      ? pending.promise : { items:[product(store,2)], nextOffset:null },
  });
  const old = c.list.onEndReached;
  await act(async () => scope.invalidateCatalogSearch());
  await act(async () => { old(); pending.resolve({ items:[product('dia',1)], nextOffset:1 }); });
  assert.equal(requests,2);
  assert.deepEqual(c.list.products.map(p => p.id),['2']);
});

test('las categorías se solicitan al abrir los filtros y no durante la carga inicial', async t => {
  let calls = 0;
  const c = await screen(t, 'NewArrivals', {
    fetchWeeklyNewProducts: async () => ({ items:[], nextOffset:null }),
    fetchFeedCategories: async () => { calls++; return ['Pan','Agua']; },
  });
  assert.equal(calls,0);
  await act(async () => c.filter.onPress());
  assert.equal(calls,1);
  assert.deepEqual(c.sheet.categories,['Agua','Pan']);
});

test('un error de categorías de Ofertas se distingue de una lista vacía y permite reintentar',async t=>{
  let calls=0;
  const c=await screen(t,'Offers',{
    fetchStoreOffers:async()=>({items:[],nextCursor:null}),
    fetchFeedCategories:async(feed)=>{
      assert.equal(feed,'offer');
      if(++calls===1) throw new Error('timeout');
      return ['Pan','Agua'];
    },
  });
  assert.equal(calls,0);
  await act(async()=>c.filter.onPress());
  assert.equal(typeof c.sheet.onRetryCategories,'function');
  await act(async()=>c.sheet.onRetryCategories());
  assert.deepEqual(c.sheet.categories,['Agua','Pan']);
  assert.equal(c.sheet.onRetryCategories,undefined);
  assert.equal(calls,2);
});

test('la precarga respeta el perfil de la sesión, el filtro sin gluten y el cambio de tienda', async t => {
  const root = screenRoot(t);
  const timers = new Set();
  const calls = [];
  let selection;
  let profile = { id: 'anterior', catalogStores: ['dia','aldi'] };
  const page = name => async store => { calls.push(name + '-' + store); return { items: [] }; };
  const { CatalogStoreProvider, useCatalogStore } = loadSource('context/CatalogStoreContext.tsx', {
    react: React, 'react/jsx-runtime': jsxRuntime,
    './AuthContext': { useAuth: () => ({ session: { user: { id: 'actual' } } }) },
    './ProfileContext': { useProfile: () => ({ profile, isPremium: true }) },
    './LanguageContext': { useTranslation: () => ({ lang: 'es' }) },
    '../constants/limits': { catalogStoreRequiresPlus: () => false },
    '../constants/regions': { storeInRegion: () => true },
    '../lib/catalogFavoriteStore': { readCatalogFavoriteStore: async () => 'dia' },
    '../lib/prefetchProductImages': { prefetchProductImages: () => () => {} },
    '../api/catalogBrowse': { loadBrowsePage: page('catalog') },
    '../api/catalog': {
      OFFER_STORES: keys, fetchStoreOffers: page('offers'), fetchWeeklyNewProducts: page('new'), fetchPriceChanges: page('changes'),
    },
  }, {
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
  });
  const Consumer = () => { selection = useCatalogStore(); return null; };
  const render = () => act(async () => root.render(React.createElement(CatalogStoreProvider, null, React.createElement(Consumer))));
  await render();
  assert.equal(timers.size, 0);
  profile = { ...profile, id: 'actual' };
  await render();
  assert.equal(selection.store, 'dia');
  assert.equal(timers.size, 1);
  await act(async () => selection.setGlutenOnly(true));
  await act(async () => selection.setStore('aldi'));
  assert.equal(timers.size, 0);
  await act(async () => selection.setGlutenOnly(false));
  assert.equal(timers.size, 1);
  await [...timers][0]();
  assert.deepEqual(calls, ['catalog-aldi', 'new-aldi', 'changes-aldi', 'offers-aldi']);
});

test('Catálogo reintenta solo la página fallida y avanza según las filas recibidas aunque se repita un producto', async t => {
  const calls = [];
  let failing = true;
  const c = await screen(t,'Catalog',{
    searchCatalogStore: async (store, text, _region, _cp, _signal, limit, offset, order, language) => {
      assert.deepEqual([text, limit, order, language],['pan',50,'relevance','es']);
      calls.push(offset);
      if (failing) throw new Error('timeout');
      return offset === 100 ? [product(store,99)] : products(store,offset ? 49 : 0,limit);
    },
  });
  await c.query('pan');
  assert.equal(c.list.error,true);
  assert.deepEqual(c.retry.stores,['dia']);
  await c.more();
  assert.deepEqual(calls,[0]);
  failing = false;
  await act(async () => c.retry.onRetry());
  assert.equal(c.list.products.length,50);
  failing = true;
  await c.more();
  await c.more();
  assert.deepEqual(calls,[0,0,50]);
  assert.equal(c.list.error,false);
  assert.equal(c.list.products.length,50);
  failing = false;
  await act(async () => c.retry.onRetry());
  assert.equal(c.list.products.length,99);
  await c.more();
  await c.more();
  assert.deepEqual(calls,[0,0,50,50,100]);
  assert.deepEqual(c.list.products,products('dia',0,100));
});

test('Catálogo cancela la consulta anterior y conserva cada texto solo en su tienda y sesión', async t => {
  const calls = [];
  const delayed = Promise.withResolvers();
  const c = await screen(t,'Catalog',{
    loadBrowsePage: async store => ({items:[product(store,0)], nextCursor:null}),
    searchCatalogStore: async (store, text, _region, _cp, signal) => {
      calls.push({store,text,signal});
      return text === 'pa' ? delayed.promise : [product(store, text === 'pan' ? 1 : 2)];
    },
  });
  await c.query('p');
  assert.equal(calls.length,0);
  await c.query('pa');
  const stale = c.list.onEndReached;
  await c.query('pan');
  assert.equal(calls[0].signal.aborted,true);
  await act(async () => { stale(); delayed.resolve([product('dia',99)]); await tick(); });
  assert.deepEqual(c.list.products,[product('dia',1)]);
  await c.render({store:'aldi'});
  assert.equal(c.input.value,'');
  await c.query('leche');
  assert.deepEqual(c.list.products,[product('aldi',2)]);
  await c.render({store:'dia'});
  assert.equal(c.input.value,'pan');
  await c.query('pan');
  assert.deepEqual(c.list.products,[product('dia',1)]);
  await act(async () => { scope.invalidateCatalogSearch(); await tick(); });
  assert.equal(c.input.value,'');
  assert.deepEqual(c.list.products,[product('dia',0)]);
  await c.render({store:'aldi'});
  assert.equal(c.input.value,'');
  assert.deepEqual(calls.map(r=>[r.store,r.text]),[
    ['dia','pa'],['dia','pan'],['aldi','leche'],['dia','pan'],
  ]);
});

test('Catálogo en Todos recupera solo el origen fallido y respeta el límite de 200 en búsqueda', async t => {
  let failed = true;
  const calls = [];
  const c = await screen(t,'Catalog',{
    searchCatalogStore: async (store, _text, _region, _cp, _signal, limit, offset) => {
      calls.push([store,limit,offset]);
      if (store === 'dia' && failed) throw new Error('timeout');
      return products(store,offset,limit);
    },
  },{store:'all'});
  await c.query('pan');
  assert.equal(c.list.products.length,50);
  assert.deepEqual(c.retry.stores,['dia']);
  assert.deepEqual(calls.slice(0,7),keys.map(key=>[key,12,0]));
  const beforeRetry = calls.length;
  failed = false;
  await act(async () => c.retry.onRetry());
  assert.deepEqual(c.retry.stores,[]);
  assert.ok(calls.slice(beforeRetry).every(([store])=>store==='dia'));
  assert.ok(c.list.products.some(p=>p.store==='dia'));
  await c.more();
  await c.more();
  assert.equal(c.list.products.length,200);
  assert.equal(new Set(c.list.products.map(p => p.store + ':' + p.id)).size,200);
  const atLimit = calls.length;
  await c.more();
  assert.equal(calls.length,atLimit);
});

test('Catálogo sin gluten no lanza la búsqueda normal en paralelo y no continúa sin desplazamiento', async t => {
  const calls = [];
  const c = await screen(t,'Catalog',{
    loadBrowsePage: async () => { calls.push('browse'); return {items:[],nextCursor:null}; },
    searchCatalogStore: async () => { calls.push('ordinary'); return []; },
    fetchGlutenFreePage: async (store, cursor, _region, _cp, _lidl, text, order, limit) => {
      calls.push([store,cursor?.id,text,order,limit]);
      const items = text ? [product(store,999)] : products(store, cursor ? 50 : 0, limit);
      return { items, nextCursor: cursor || text ? null : {name:'49',id:'49',effective:true} };
    },
  }, {glutenOnly:true});
  await c.render();
  assert.equal(c.list.products.length,50);
  assert.equal(calls.length,1);
  await c.more();
  assert.equal(c.list.products.length,100);
  await c.query('pan');
  assert.deepEqual(c.list.products,[product('dia',999)]);
  assert.deepEqual(calls,[
    ['dia',undefined,'','priceAsc',50],['dia','49','','priceAsc',50],['dia',undefined,'pan','relevance',50],
  ]);
});
