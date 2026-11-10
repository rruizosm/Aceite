import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Path, Rect, Ellipse } from 'react-native-svg';
import PantryWoodShelf from './PantryWoodShelf';
import PantryWoodBackground from './PantryWoodBackground';
import { useReducedMotion } from '../hooks/useReducedMotion';

/** Local, illustrative products: no network or changes to the real inventory. */
function DemoProduct({ kind }: { kind: 'milk' | 'pasta' | 'oil' | 'jar' | 'rice' }) {
  if (kind === 'oil') return <Svg width="100%" height="100%" viewBox="0 0 44 72">
    <Rect x={16} y={2} width={12} height={9} rx={2} fill="#344638" />
    <Path d="M17 11h10v10l7 8v38q0 4-4 4H14q-4 0-4-4V29l7-8Z" fill="#687A35" stroke="#40522B" />
    <Rect x={12} y={36} width={20} height={23} rx={2} fill="#F3E7B5" />
    <Path d="M19 53q-4-9 7-12M22 48q-6 0-5-5M23 46q6 0 5-5" fill="none" stroke="#627340" strokeWidth={2} />
    <Path d="M14 29v35" stroke="#FFF" strokeOpacity={0.25} strokeWidth={3} />
  </Svg>;
  if (kind === 'jar') return <Svg width="100%" height="100%" viewBox="0 0 44 72">
    <Rect x={7} y={23} width={30} height={47} rx={7} fill="#BA4A36" stroke="#853727" />
    <Rect x={6} y={20} width={32} height={8} rx={3} fill="#526449" />
    <Rect x={9} y={36} width={26} height={22} rx={3} fill="#F5E9CC" />
    <Ellipse cx={22} cy={47} rx={7} ry={6} fill="#D25136" />
    <Path d="m18 41 4 3 5-4M22 44v-6" stroke="#526449" strokeWidth={2} fill="none" />
    <Path d="M11 31v31" stroke="#FFF" strokeOpacity={0.22} strokeWidth={3} />
  </Svg>;
  const milk = kind === 'milk';
  const color = milk ? '#5590B9' : kind === 'rice' ? '#5B8A63' : '#C58A3B';
  return <Svg width="100%" height="100%" viewBox="0 0 44 72">
    <Path d="M7 17 13 5h20l5 12v53H7Z" fill={milk ? '#F8F3E6' : '#EED5A0'} stroke="#B7A986" />
    <Path d="m7 17 6-12v12h25M13 5h20l5 12" fill={color} />
    <Rect x={8} y={29} width={29} height={25} fill={color} />
    {milk ? <Path d="M22 33s-7 8-7 12a7 7 0 0 0 14 0c0-4-7-12-7-12Z" fill="#FFFDF5" />
      : <><Rect x={15} y={34} width={15} height={15} rx={4} fill="#F7EBC7" />
        <Path d="m19 37 6 9m-7-3 7-4m-4 7 4-8" stroke={kind === 'rice' ? '#D0C4A4' : '#D7A447'} strokeWidth={2} /></>}
    <Path d="M12 58h20M12 62h13" stroke={color} strokeWidth={2} />
    <Path d="M34 19v47" stroke="#000" strokeOpacity={0.09} strokeWidth={3} />
  </Svg>;
}

export default function PantryWelcomeDemo({ label }: { label: string }) {
  const [width, setWidth] = useState(0);
  const reducedMotion = useReducedMotion();
  const first = useRef(new Animated.Value(0)).current;
  const second = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reducedMotion) {
      first.setValue(1); second.setValue(1); fade.setValue(1);
      return;
    }
    first.setValue(0); second.setValue(0); fade.setValue(1);
    const place = (value: Animated.Value) => Animated.timing(value, {
      toValue: 1, duration: 1150, easing: Easing.inOut(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(850), place(first), Animated.delay(350), place(second), Animated.delay(2100),
      Animated.timing(fade, { toValue: 0, duration: 250, useNativeDriver: true, isInteraction: false }),
      Animated.parallel([first, second].map(value => Animated.timing(value, {
        toValue: 0, duration: 0, useNativeDriver: true, isInteraction: false,
      }))),
      Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: true, isInteraction: false }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [reducedMotion, first, second, fade]);

  const product = (kind: Parameters<typeof DemoProduct>[0]['kind'], x: number, bottom: number) => (
    <View key={kind} style={[styles.product, { left: width * x - 19, top: bottom - 62 }]}><DemoProduct kind={kind} /></View>
  );
  return <View accessible accessibilityRole="image" accessibilityLabel={label} style={styles.scene}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <PantryWoodBackground />
      {width > 0 && <>
        <PantryWoodShelf width={width} surfaceY={85} />
        <PantryWoodShelf width={width} surfaceY={170} />
        {product('milk', 0.18, 85)}{product('pasta', 0.4, 85)}{product('oil', 0.23, 170)}
        <View style={styles.tray} />
        {(['jar', 'rice'] as const).map((kind, index) => {
          const value = index === 0 ? first : second;
          return <Animated.View key={kind} style={[styles.product, {
            left: width * (index === 0 ? 0.48 : 0.71) - 19, top: 174, opacity: fade,
            transform: [
              { translateX: value.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0, width * (index === 0 ? 0.23 : -0.17)] }) },
              { translateY: value.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, -40, index === 0 ? -151 : -66] }) },
              { scale: value.interpolate({ inputRange: [0, 0.2, 0.85, 1], outputRange: [1, 1.09, 1.09, 1] }) },
            ],
          }]}><DemoProduct kind={kind} /></Animated.View>;
        })}
      </>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  scene: { height: 248, borderRadius: 20, overflow: 'hidden' },
  product: { position: 'absolute', width: 38, height: 62 },
  tray: { position: 'absolute', bottom: 7, left: '35%', right: '16%', height: 56,
    borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: '#826C50', backgroundColor: 'rgba(255,249,232,0.45)' },
});
