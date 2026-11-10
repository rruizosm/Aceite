import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing } from 'react-native';
import { TabBarScrollRouteContext } from './TabBarScrollContext';

const FloatingNavigationContext = createContext<{
  progress: Animated.Value;
  hidden: boolean;
  setHidden: (route: string, hidden: boolean) => void;
} | null>(null);

/** One native animation drives the navigation bar and the screen's fixed controls. */
export function FloatingNavigationProvider({ activeRoute, reducedMotion, children }: {
  activeRoute: string; reducedMotion: boolean; children: ReactNode;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const [owner, setOwner] = useState<string | null>(null);
  const hidden = owner === activeRoute;
  const ownerRef = useRef<string | null>(null);
  const config = useRef({ activeRoute, reducedMotion });
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const target = useRef<number | null>(null);
  const animate = useRef((hide: boolean) => {
    const next = hide ? 1 : 0;
    if (target.current === next) return;
    target.current = next;
    animation.current?.stop();
    animation.current = Animated.timing(progress, {
      toValue: next, duration: config.current.reducedMotion ? 0 : 280,
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.current.start();
  }).current;
  const setHidden = useRef((route: string, hide: boolean) => {
    const next = hide ? route : ownerRef.current === route ? null : ownerRef.current;
    ownerRef.current = next;
    // Dispatch to the native driver directly from the press, before React renders the panel.
    animate(next === config.current.activeRoute);
    setOwner(next);
  }).current;
  useLayoutEffect(() => {
    config.current = { activeRoute, reducedMotion };
    target.current = null;
    animate(ownerRef.current === activeRoute);
  }, [activeRoute, reducedMotion, animate]);
  useEffect(() => () => animation.current?.stop(), []);
  return <FloatingNavigationContext.Provider value={{ progress, hidden, setHidden }}>{children}</FloatingNavigationContext.Provider>;
}

export function useFloatingNavigation() { return useContext(FloatingNavigationContext); }

export function usePendingNavigation(open: boolean, distance: number) {
  const navigation = useFloatingNavigation();
  const route = useContext(TabBarScrollRouteContext);
  const setHidden = navigation?.setHidden;
  useLayoutEffect(() => { setHidden?.(route, open); }, [route, open, setHidden]);
  useEffect(() => () => setHidden?.(route, false), [route, setHidden]);
  return { setOpen: (visible: boolean) => setHidden?.(route, visible), style: { transform: [{ translateY: navigation?.progress.interpolate({
    inputRange: [0, 1], outputRange: [0, distance],
  }) ?? 0 }] } };
}
