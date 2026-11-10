import Svg, { Path } from 'react-native-svg';

/** Tienda: propuesta B elegida para la navegación del catálogo. */
export default function CatalogTabIcon({ size, color }: { size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"
    accessible={false}>
    <Path d="M4 10v11h16V10M3 3h18l1 5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0l1-5ZM7 3v5M12 3v5M17 3v5M8 21v-7h5v7M16 14h1v3h-1z" />
  </Svg>;
}
