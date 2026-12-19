import { assertHiperberCoverage } from './hiperber.mjs';

export function validateHiperberSnapshot(data, { now = Date.now() } = {}) {
  const age = now - Date.parse(data?.syncedAt);
  if (!data?.complete || ![1, 2].includes(data.version) || !Number.isFinite(age) || age < -300000 || age > 86400000)
    throw new Error('Snapshot parcial, inválido o de más de 24 horas');
  if (![data.locations, data.categories, data.products, data.summaries].every(Array.isArray)) throw new Error('Snapshot sin inventario');
  assertHiperberCoverage(data.summaries, data.locations.length);
  const centers = new Set(data.locations.map(row => row.id));
  if (centers.size !== data.locations.length || new Set(data.locations.map(row => row.zone_id)).size !== centers.size
    || data.locations.some(row => !row.id || !row.zone_id || !row.enabled || !row.published || row.synced_at !== data.syncedAt)
    || new Set(data.summaries.map(row => row.locationId)).size !== centers.size
    || data.summaries.some(row => !centers.has(row.locationId))) throw new Error('Centros inconsistentes');
  if (data.products.some(row => !centers.has(row.location_id)) || data.categories.some(row => !centers.has(row.location_id))) throw new Error('Filas de un centro ajeno');
  for (const summary of data.summaries) {
    const rows = data.products.filter(row => row.location_id === summary.locationId);
    const categories = data.categories.filter(row => row.location_id === summary.locationId);
    const byId = new Map(categories.map(row => [row.id, row]));
    if (rows.length !== summary.accepted || new Set(rows.map(row => row.id)).size !== rows.length
      || !rows.every(row => row.id && row.display_name?.trim() && Number.isFinite(row.unit_price) && row.unit_price >= 0 && row.synced_at === data.syncedAt && row.published)) throw new Error('Productos inconsistentes');
    if (categories.length < 10 || byId.size !== categories.length || categories.some(row => !row.id || !row.name?.trim()
      || row.synced_at !== data.syncedAt || !row.published || (row.parent_id != null && (!byId.has(row.parent_id) || byId.get(row.parent_id).parent_id != null)))) throw new Error('Categorías inconsistentes');
    if (rows.some(row => (row.category_id != null && !byId.has(row.category_id))
      || (row.root_category_id != null && (!byId.has(row.root_category_id) || byId.get(row.root_category_id).parent_id != null))
      || (row.category_id != null && byId.get(row.category_id).parent_id !== row.root_category_id))) throw new Error('Producto con categoría ajena');
  }
  return data;
}
