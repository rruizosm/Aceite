import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useProfile } from '../context/ProfileContext';

// Cohorte fija: las altas posteriores a la incorporación del reclamo no lo ven.
export const PANTRY_DISCOVERY_INTRODUCED_AT = Date.parse('2026-11-07T22:00:36Z');
const openedThisSession = new Set<string>();

export function pantryDiscoveryKey(userId: string, createdAt: string): string | null {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && created < PANTRY_DISCOVERY_INTRODUCED_AT
    ? `@pantry_discovery_opened:v1:${userId}` : null;
}

/** Primera apertura real; precargar la pantalla no consume el reclamo. */
export function usePantryDiscovery() {
  const { profile } = useProfile();
  const key = profile ? pantryDiscoveryKey(profile.id, profile.createdAt) : null;
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPendingKey(null);
    if (key && !openedThisSession.has(key)) {
      AsyncStorage.getItem(key).then(seen => {
        if (!cancelled && !seen && !openedThisSession.has(key)) setPendingKey(key);
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [key]);

  const dismiss = useCallback(() => {
    if (!key || openedThisSession.has(key)) return;
    openedThisSession.add(key);
    setPendingKey(null);
    void AsyncStorage.setItem(key, '1').catch(() => {});
  }, [key]);

  return { visible: key !== null && pendingKey === key, dismiss };
}
