import { getMeta } from './categoryMeta';

/**
 * Agrupación de la lista por las categorías propias del supermercado.
 * Si se guarda una ruta completa N1 › N2, la cesta usa su primer nivel.
 * No se infiere una categoría por palabras clave ni por el nombre del producto.
 */
export interface ShopZone {
  key: string;
  label: string;
  emoji: string;
}

export const OTHER_ZONE: ShopZone = { key: 'otros', label: 'Otros', emoji: '🛒' };

export function categoryPath(name: string | null | undefined): string[] {
  return (name ?? '').split(/->|›|→/).map((part) => part.trim()).filter(Boolean);
}

function categoryKey(label: string): string {
  return label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

export type CatalogCategory = {
  id: string | number;
  parent_id: string | number | null;
  name: string;
  name_ca?: string | null;
};

export function indexCategoryRoots(categories: CatalogCategory[]) {
  const byId = new Map(categories.map((category) => [String(category.id), category]));
  const rootsById = new Map<string, CatalogCategory>();
  const rootsByName = new Map<string, CatalogCategory | null>();

  for (const category of categories) {
    const id = String(category.id);
    let root: CatalogCategory | undefined = category;
    const visited = new Set([id]);
    while (root?.parent_id != null) {
      const parentId = String(root.parent_id);
      if (visited.has(parentId)) {
        root = undefined;
        break;
      }
      visited.add(parentId);
      root = byId.get(parentId);
    }
    if (!root) continue;
    rootsById.set(id, root);
    for (const name of [category.name, category.name_ca]) {
      if (!name) continue;
      const key = categoryKey(name.trim());
      const known = rootsByName.get(key);
      rootsByName.set(key, known === undefined || known === root ? root : null);
    }
  }

  return {
    byId: rootsById,
    byName: (name: string) => rootsByName.get(categoryKey(name)),
  };
}

export function categoryOfItem(categoryName: string | null | undefined): ShopZone {
  const [label] = categoryPath(categoryName);
  if (!label) return OTHER_ZONE;

  return { key: categoryKey(label), label, emoji: getMeta(label).emoji };
}

/** Agrupa por categoría principal, en orden alfabético, con Otros al final. */
export function groupByZone<T extends { categoryName: string | null; rootCategoryName?: string | null }>(
  items: T[],
): { zone: ShopZone; data: T[] }[] {
  const groups = new Map<string, { zone: ShopZone; data: T[] }>();
  for (const item of items) {
    const zone = categoryOfItem(item.rootCategoryName ?? item.categoryName);
    const group = groups.get(zone.key);
    if (group) group.data.push(item);
    else groups.set(zone.key, { zone, data: [item] });
  }
  return [...groups.values()].sort((a, b) => {
    if (a.zone.key === OTHER_ZONE.key) return 1;
    if (b.zone.key === OTHER_ZONE.key) return -1;
    return a.zone.label.localeCompare(b.zone.label, 'es');
  });
}

/** Artículos pendientes primero y alfabéticos dentro de cada categoría. */
export function sortZoneItems<T extends { productName: string; inCart: boolean }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) => Number(a.inCart) - Number(b.inCart) || a.productName.localeCompare(b.productName, 'es'),
  );
}
