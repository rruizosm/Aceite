import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { colors } from '../constants/colors';
import { useTheme } from '../context/ThemeContext';
import { useReducedMotion } from '../hooks/useReducedMotion';

/** Halo vivo y reflejo diagonal; no intercepta el área táctil de la pestaña. */
export default function PantryDiscoveryShine({ width, height }: { width: number; height: number }) {
  const { scheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    progress.setValue(0);
    if (reducedMotion) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(progress, {
        toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad),
        useNativeDriver: true, isInteraction: false,
      }),
      Animated.delay(2300),
      Animated.timing(progress, { toValue: 0, duration: 0, useNativeDriver: true, isInteraction: false }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [progress, reducedMotion]);

  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants" style={styles.root}>
    <View style={[styles.halo, { borderRadius: height / 2,
      backgroundColor: `${colors.accent}${scheme === 'dark' ? '80' : '66'}`,
      borderColor: colors.accent }]}>
      {!reducedMotion && <Animated.View style={[styles.reflection, {
        opacity: progress.interpolate({ inputRange: [0, 0.15, 0.8, 1], outputRange: [0, 1, 1, 0] }),
        height: height + 16,
        transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-40, width + 14] }) },
          { rotate: '22deg' }],
      }]}>
        <LinearGradient colors={['rgba(255,255,255,0)', '#ffffff', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
      </Animated.View>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  halo: { flex: 1, borderWidth: 1, overflow: 'hidden' },
  reflection: { position: 'absolute', left: 0, top: -8, width: 26 },
});
