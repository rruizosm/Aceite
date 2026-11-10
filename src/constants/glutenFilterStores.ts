import type { CatalogStore } from './stores';

export const GLUTEN_FILTER_STORES: ReadonlySet<CatalogStore | 'all'> = new Set([
  'mercadona', 'esclat', 'bonarea', 'carrefour', 'aldi', 'condis', 'dia',
  'froiz', 'gadis', 'plusfresc', 'sorli', 'ahorramas', 'bm', 'caprabo', 'consum', 'eroski',
  'ametller', 'eljamon', 'hiperdino', 'lidl', 'alcampo',
]);
