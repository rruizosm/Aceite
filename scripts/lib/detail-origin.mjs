// Origen leído de la ficha de cada producto, de forma incremental, para los súpers que
// solo lo publican en el detalle (Froiz, Plusfresc, Lidl). Escribe en cada fila
// origin / origin_countries / origin_region / origin_checked_at.
import { cleanOriginText, originColumns } from './origin-normalizer.mjs';

const DAY_MS = 86_400_000;

/**
 * Decide qué filas se releen, lee su ficha y rellena las cuatro columnas en TODAS las
 * filas (el upsert exige las mismas claves).
 *
 *   stored         Map id → { origin, origin_checked_at } guardado en la base.
 *   readOrigin     async (row) → texto de origen o null; lanza si la lectura falla.
 *   isTarget       filas cuya ficha puede traer origen (el resto conserva lo guardado).
 *   isFrequent     filas que se releen siempre (fruta, carne… cambian de origen).
 *   ttlDays        el resto se relee cuando su comprobación es más antigua.
 *   max            tope de fichas por ejecución; las pendientes esperan al siguiente sync.
 *
 * Un fallo de lectura conserva lo guardado. Si se leen al menos `minReadsForGuard`
 * fichas y ninguna trae origen, se supone un cambio de la API y no se cambia nada.
 */
export async function fillDetailOrigins(rows, {
  stored = new Map(), readOrigin, isTarget = () => true, isFrequent = () => false,
  ttlDays = 30, max = Infinity, concurrency = 4, maxConsecutiveErrors = 20,
  minReadsForGuard = 50, columns = originColumns, now = new Date(),
}) {
  const nowIso = now.toISOString();
  const cutoff = now.getTime() - ttlDays * DAY_MS;
  const due = rows.filter((row) => {
    if (!isTarget(row)) return false;
    const checked = stored.get(row.id)?.origin_checked_at;
    return isFrequent(row) || !checked || Date.parse(checked) < cutoff;
  });
  // Las nunca comprobadas primero, después las más antiguas.
  due.sort((a, b) => (Date.parse(stored.get(a.id)?.origin_checked_at ?? '') || 0)
    - (Date.parse(stored.get(b.id)?.origin_checked_at ?? '') || 0));
  const queue = due.slice(0, max);
  const stats = { due: due.length, targets: queue.length, read: 0, found: 0, failed: 0, guarded: false };
  const fresh = new Map();
  let consecutive = 0;
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (queue.length && consecutive < maxConsecutiveErrors) {
      const row = queue.shift();
      try {
        const text = cleanOriginText(await readOrigin(row)) || null;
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
  stats.guarded = stats.read >= minReadsForGuard && stats.found === 0;
  for (const row of rows) {
    const prev = stored.get(row.id);
    const read = !stats.guarded && fresh.has(row.id);
    const origin = read ? fresh.get(row.id) : prev?.origin ?? null;
    Object.assign(row, {
      origin,
      origin_checked_at: read ? nowIso : prev?.origin_checked_at ?? null,
    }, columns(origin));
  }
  return stats;
}

/** Lee id, origin y origin_checked_at de una tabla (paginado). Sin las columnas devuelve null. */
export async function readStoredOrigins({ url, key, table, select = 'id,origin,origin_checked_at' }) {
  const map = new Map();
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${url}/rest/v1/${table}?select=${select}&order=id&offset=${offset}&limit=1000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(40000),
    });
    // 42703: la migración de origen aún no está aplicada → el sync omite la pasada.
    if (res.status === 400 && /42703|origin/.test(await res.clone().text())) return null;
    if (!res.ok) throw new Error(`leer origen de ${table} ${res.status}: ${await res.text()}`);
    const page = await res.json();
    for (const row of page) map.set(String(row.id), row);
    if (page.length < 1000) return map;
  }
}

/**
 * Froiz: `details.features` trae «Origen : Italia» en fruta y verdura; el resto usa
 * `country_of_origin` y `place_of_origin`. Se unen sin repetir.
 */
export function froizOriginText(product) {
  const details = product?.details ?? {};
  const feature = String(details.features ?? '')
    .match(/(?:^|\n)[ \t]*(?:pa[ií]s de )?origen[ \t]*:[ \t]*([^\n]+)/i)?.[1];
  const parts = [feature, details.country_of_origin, details.place_of_origin]
    .map((value) => cleanOriginText(value))
    .filter(Boolean);
  const seen = new Set();
  const unique = parts.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.join('. ') || null;
}

/** Plusfresc: `filedetails.descriptions` es un mapa título → valor; «Origen» va ahí. */
export function plusfrescOriginText(detail) {
  const descriptions = detail?.filedetails?.descriptions ?? {};
  const key = Object.keys(descriptions).find((title) => /^(pa[ií]s de )?(origen|origin|proced[eè]ncia)$/i.test(title.trim()));
  return key ? cleanOriginText(descriptions[key]) || null : null;
}

/** Lidl: `countryOfOrigin` de /products/{id} («España» o «Brasil, Chile, …»). */
export function lidlOriginText(detail) {
  return cleanOriginText(detail?.countryOfOrigin) || null;
}

/** Condis: solo los productos a granel traen `in_bulk_info.origin` en la ficha. */
export function condisOriginText(product) {
  return cleanOriginText(product?.in_bulk_info?.origin) || null;
}

/**
 * Bonpreu: línea «Origen: França.» de la descripción adicional (`bopData.fields`,
 * título furtherDescription), con HTML. Se aceptan solo líneas que empiezan por
 * «Origen», «País d'origen» o «Procedència»: «Origen de la llet» o «Denominació d'Origen»
 * no describen el producto.
 */
export function bonpreuOriginText(payload) {
  const fields = payload?.bopData?.fields ?? payload?.product?.bopData?.fields ?? [];
  const text = fields
    .filter((field) => ['furtherDescription', 'detailedDescription'].includes(field?.title))
    .map((field) => String(field.content ?? ''))
    .concat(String(payload?.bopData?.detailedDescription ?? ''))
    .join('\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const match = text.match(/(?:^|\n)[ \t]*(?:pa[ií]s (?:de |d['’] ?)origen|origen|proced[eè]ncia)[ \t]*:[ \t]*([^\n]+)/i);
  return match ? cleanOriginText(match[1]).replace(/\.$/, '') || null : null;
}
