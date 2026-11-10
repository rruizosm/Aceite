import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const dismissed = new Set<string>();

/** Independent of the navigation shine; preloading the pager is not a visit. */
export function usePantryWelcome(userId: string | null, active: boolean) {
  const key = userId ? `@pantry_welcome_seen:v1:${userId}` : null;
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setPendingKey(null);
    if (active && key && !dismissed.has(key)) {
      void AsyncStorage.getItem(key).then(seen => {
        if (!cancelled && !seen && !dismissed.has(key)) setPendingKey(key);
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [key, active]);

  const dismiss = useCallback(() => {
    if (!key) return;
    dismissed.add(key);
    setPendingKey(null);
    void AsyncStorage.setItem(key, '1').catch(() => {});
  }, [key]);

  return { visible: active && key !== null && pendingKey === key, dismiss };
}
