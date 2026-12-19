import { supabase } from '../lib/supabase';
import { hiperberShippingUrl, selectHiperberLocation } from '../lib/hiperberLocation';

const cache = new Map<string, { expiresAt: number; request: Promise<string | null> }>();
/** The cache holds public delivery routing only, keyed by the exact postal code. */
export function resolveHiperberLocationId(postalCode: string | null): Promise<string | null> {
  const url = hiperberShippingUrl(postalCode);
  if (!url || !postalCode) return Promise.resolve(null);
  const cached = cache.get(postalCode);
  if (cached && cached.expiresAt > Date.now()) return cached.request;
  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Hiperber shipping HTTP ${response.status}`);
      const id = selectHiperberLocation(await response.json());
      if (!id) return null;
      // A retailer opening is visible only once its catalogue has been imported.
      const { data, error } = await supabase.from('hiperber_locations').select('id')
        .eq('id', id).eq('enabled', true).eq('published', true).maybeSingle();
      if (error) throw error;
      return data?.id ?? null;
    } finally { clearTimeout(timeout); }
  })();
  const entry = { expiresAt: Date.now() + 5 * 60_000, request };
  cache.set(postalCode, entry);
  const cleanup = () => { if (cache.get(postalCode) === entry) cache.delete(postalCode); };
  request.then(id => { if (!id) entry.expiresAt = Date.now() + 60_000; }, cleanup);
  return request;
}
