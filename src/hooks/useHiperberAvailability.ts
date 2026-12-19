import { useEffect, useState } from 'react';
import { resolveHiperberLocationId } from '../api/hiperberLocation';

/** A regional selector is only a candidate gate; availability requires exact postal coverage. */
export function useHiperberAvailability(postalCode: string | null, enabled = true): boolean {
  const [resolved, setResolved] = useState<{ postalCode: string | null; available: boolean } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    resolveHiperberLocationId(postalCode).then(location => {
      if (active) setResolved({ postalCode, available: !!location });
    }).catch(() => { if (active) setResolved({ postalCode, available: false }); });
    return () => { active = false; };
  }, [enabled, postalCode]);
  return enabled && resolved?.postalCode === postalCode && resolved.available;
}
