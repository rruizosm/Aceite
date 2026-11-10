import Svg, { Path, Rect } from 'react-native-svg';

/** Armario con baldas: icono de la navegación principal. */
export default function PantryTabIcon({ size, color }: { size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"
    accessible={false}>
    <Rect x={4} y={2.5} width={16} height={19} rx={2} />
    <Path d="M4 12h16M4 19h16M7 21.5v1M17 21.5v1" />
    <Rect x={7} y={7} width={4} height={5} rx={0.8} />
    <Path d="M7 7V5.5h4V7M14 9h3v3M8 16h8" />
  </Svg>;
}
