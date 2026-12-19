import { loadSource } from './load-source.mjs';

export function loadCatalogClient(supabase, mercadona = {}, language = 'es') {
  const zones = loadSource('constants/retailerZones.ts');
  const languageModule = { getLanguage: () => language };
  const adapters = loadSource('lib/productAdapters.ts', { '../api/mercadona': mercadona });
  const cache = loadSource('lib/catalogRequestCache.ts');
  const catalog = loadSource('api/catalog.ts', {
    './hiperberLocation': { resolveHiperberLocationId: async () => 'H1' },
    '../lib/catalogRequestCache': cache, '../lib/supabase': { supabase },
    '../lib/offerTypes': loadSource('lib/offerTypes.ts'),
    '../lib/carrefourOffers': loadSource('lib/carrefourOffers.ts'),
    '../lib/productAdapters': adapters, '../i18n': languageModule,
    '../lib/sort': loadSource('lib/sort.ts', { '../i18n': languageModule }),
    '../constants/regions': loadSource('constants/regions.ts', {
      './stores': { CATALOG_STORE_KEYS: [] }, './retailerZones': zones,
    }),
    '../constants/retailerZones': zones,
    './mercadona': mercadona,
  });
  const browse = loadSource('api/catalogBrowse.ts', {
    './catalog': catalog, '../lib/productAdapters': adapters, '../lib/catalogRequestCache': cache,
    '../i18n': languageModule,
  });
  return { catalog, browse, cache };
}
