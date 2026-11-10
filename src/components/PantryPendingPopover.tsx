import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from '../hooks/useReducedMotion';

/** Keep the floating panel mounted so closing and reversing do not cut its animation. */
export default function PantryPendingPopover({ open, hidden = false, testID, style, children }: {
  open: boolean;
  hidden?: boolean;
  testID: string;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const [rendered, setRendered] = useState(open);
  const progress = useRef(new Animated.Value(0)).current;
  const visibility = useRef(new Animated.Value(hidden ? 0 : 1)).current;
  const visibilityTarget = useRef(hidden);
  // Keep opacity attached to the native graph throughout the drag. Switching
  // from a native Animated.Value to a static zero can leave the native value
  // in control, so the panel remains visible even though hidden is true.
  useEffect(() => {
    // Closing the last pending product must not fade the tray back in first.
    if (!open) return;
    if (reducedMotion) {
      visibility.stopAnimation();
      visibility.setValue(hidden ? 0 : 1);
      visibilityTarget.current = hidden;
      return;
    }
    if (visibilityTarget.current === hidden) return;
    visibilityTarget.current = hidden;
    const animation = Animated.timing(visibility, {
      toValue: hidden ? 0 : 1,
      duration: hidden ? 160 : 240,
      easing: hidden ? Easing.bezier(0.4, 0, 1, 1) : Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [hidden, open, reducedMotion, visibility]);
  useEffect(() => {
    if (open) setRendered(true);
    if (reducedMotion) {
      progress.stopAnimation();
      progress.setValue(open ? 1 : 0);
      if (!open) setRendered(false);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: open ? 280 : 200,
      easing: open ? Easing.bezier(0.16, 1, 0.3, 1) : Easing.bezier(0.4, 0, 1, 1),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !open) setRendered(false);
    });
    return () => animation.stop();
  }, [open, progress, reducedMotion]);

  if (!open && !rendered) return null;
  return <Animated.View testID={testID} pointerEvents={open ? 'auto' : 'none'}
    accessibilityElementsHidden={!open || hidden} importantForAccessibility={open && !hidden ? 'auto' : 'no-hide-descendants'}
    style={[style, {
      opacity: Animated.multiply(progress, visibility),
      transformOrigin: 'left bottom',
      transform: [
        { translateY: Animated.add(
          progress.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }),
          visibility.interpolate({ inputRange: [0, 1], outputRange: [10, 0] })) },
        { scaleX: Animated.multiply(progress.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }),
          visibility.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] })) },
        { scaleY: Animated.multiply(progress.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }),
          visibility.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] })) },
      ],
    }]}>
    {children}
  </Animated.View>;
}
