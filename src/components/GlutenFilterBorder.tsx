import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors } from '../constants/colors';
import { useReducedMotion } from '../hooks/useReducedMotion';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const BORDER_WIDTH = 1.25;
const RADIUS = 16;

/** El borde seleccionado sustituye progresivamente al borde neutro, desde arriba. */
export default function GlutenFilterBorder({ selected, onComplete }: {
  selected: boolean;
  onComplete?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  // Extremos del tramo coloreado, en vueltas desde el centro superior.
  // Rellenar mueve el final; vaciar mueve el inicio, siempre en sentido horario.
  const segment = useSharedValue({ start: 0, end: selected ? 1 : 0 });
  const previousSelected = useRef(selected);
  const pendingCompletion = useRef(false);
  const animationId = useRef(0);
  const completion = useRef(onComplete);
  useEffect(() => { completion.current = onComplete; }, [onComplete]);
  const finish = useCallback((id: number) => {
    if (animationId.current !== id || !pendingCompletion.current) return;
    pendingCompletion.current = false;
    completion.current?.();
  }, []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (previousSelected.current !== selected) pendingCompletion.current = true;
    previousSelected.current = selected;
    const id = ++animationId.current;
    cancelAnimation(segment);
    const { start, end } = segment.get();
    const target = selected ? { start, end: start + 1 } : { start: end, end };
    const distance = selected ? target.end - end : target.start - start;
    segment.set(withTiming(target, {
      duration: reducedMotion ? 0 : 650 * Math.max(0, Math.min(1, distance)),
      easing: Easing.linear,
    }, finished => {
      if (finished) runOnJS(finish)(id);
    }));
    return () => {
      animationId.current = id + 1;
      cancelAnimation(segment);
    };
  }, [selected, reducedMotion, segment, finish]);

  const inset = BORDER_WIDTH / 2;
  const width = Math.max(0, size.width - BORDER_WIDTH);
  const height = Math.max(0, size.height - BORDER_WIDTH);
  const radius = Math.min(RADIUS - inset, width / 2, height / 2);
  const length = 2 * (width + height - 4 * radius) + 2 * Math.PI * radius;
  const right = inset + width;
  const bottom = inset + height;
  const middle = inset + width / 2;
  const path = `M ${middle} ${inset} H ${right - radius} A ${radius} ${radius} 0 0 1 ${right} ${inset + radius} V ${bottom - radius} A ${radius} ${radius} 0 0 1 ${right - radius} ${bottom} H ${inset + radius} A ${radius} ${radius} 0 0 1 ${inset} ${bottom - radius} V ${inset + radius} A ${radius} ${radius} 0 0 1 ${inset + radius} ${inset} H ${middle} Z`;
  const animatedProps = useAnimatedProps(() => {
    const filled = Math.max(0, Math.min(1, segment.value.end - segment.value.start)) * length;
    return {
      // Un periodo igual al perímetro conserva el tramo al cruzar la unión superior.
      strokeDasharray: [filled, length - filled],
      strokeDashoffset: -(segment.value.start % 1) * length,
      strokeOpacity: filled <= 0 ? 0 : 1,
    };
  });

  return <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}
    onLayout={({ nativeEvent: { layout } }) => setSize(previous =>
      previous.width === layout.width && previous.height === layout.height
        ? previous : { width: layout.width, height: layout.height })}>
    {width > 0 && height > 0 && <Svg width={size.width} height={size.height}>
      <Path d={path} fill="none" stroke={colors.border} strokeWidth={BORDER_WIDTH} />
      <AnimatedPath d={path} fill="none" stroke={colors.accentMid} strokeWidth={BORDER_WIDTH}
        animatedProps={animatedProps} />
    </Svg>}
  </View>;
}
