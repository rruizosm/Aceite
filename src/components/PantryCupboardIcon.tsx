import Svg, { Path, Rect } from 'react-native-svg';

/** Armario cerrado para los selectores de sección y vista de la despensa. */
export default function PantryCupboardIcon({ size, color }: { size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"
    accessible={false}>
    <Rect x={3.5} y={2} width={17} height={19} rx={1.7} />
    <Path d="M12 2v19M9.5 10v3M14.5 10v3M6 21v2M18 21v2" />
  </Svg>;
}
