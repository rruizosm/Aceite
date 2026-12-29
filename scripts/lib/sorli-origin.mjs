// País de origen de Sorli. Solo lo publica la etiqueta de la ficha
// (/articulos/{id}/informacionadicional) y, en la práctica, en fruta y verdura.
import { normalizeOriginText, sorliOriginColumns, cleanOriginText } from './origin-normalizer.mjs';

export const SORLI_ORIGIN_CATEGORY = 'frutas y verduras';

/** Texto del párrafo «Origen» de la etiqueta, o null si la ficha no lo trae. */
export function sorliOriginText(payload) {
  const paragraph = payload?.informacionEtiquetado?.parrafos
    ?.find((p) => normalizeOriginText(p?.titulo) === 'origen');
  return cleanOriginText(paragraph?.texto) || null;
}

/**
 * Rellena origin/origin_countries/origin_region en todas las filas (el upsert exige
 * las mismas claves). `stored` es Map id → texto guardado; `readInfo(id)` devuelve
 * la ficha (null si no hay) o lanza. Un fallo de lectura conserva lo guardado; una
 * lectura correcta sin origen lo borra, porque la fruta cambia de origen con la
 * temporada. Si ninguna ficha leída trae origen, se supone que ha cambiado la API
 * y no se borra nada.
 */
export async function fillSorliOrigins(rows, {
  stored, categoryId, readInfo, concurrency = 6, maxConsecutiveErrors = 20,
}) {
  const queue = categoryId ? rows.filter((r) => r.category_ids.includes(categoryId)) : [];
  const stats = { targets: queue.length, read: 0, found: 0, failed: 0 };
  const fresh = new Map();
  let consecutive = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length && consecutive < maxConsecutiveErrors) {
      const row = queue.shift();
      try {
        const text = sorliOriginText(await readInfo(row.id));
        fresh.set(row.id, text);
        stats.read++;
        if (text) stats.found++;
        consecutive = 0;
      } catch {
        stats.failed++;
        consecutive++;
      }
    }
  }));
  for (const row of rows) {
    const origin = stats.found && fresh.has(row.id) ? fresh.get(row.id) : stored.get(row.id) ?? null;
    Object.assign(row, { origin }, sorliOriginColumns(origin));
  }
  return stats;
}
