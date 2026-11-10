import { memo, useId } from 'react';
import { View } from 'react-native';
import Svg, { ClipPath, Defs, G, Image, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

const OAK_SHELF = require('../../assets/pantry/oak-shelf-source.png');
const VIEWBOX_WIDTH = 2000;
const VIEWBOX_HEIGHT = 210;
const BOARD_TOP = 307;
const VIEWBOX_TOP = 280;
export const PANTRY_SHELF_WIDTH_RATIO = 1.12;

/** Shared front-facing board and supports; wood texture or a flat blue fridge finish. */
function PantryWoodShelf({ width, surfaceY, finish = 'wood', dark = false }: {
  width: number;
  surfaceY: number;
  finish?: 'wood' | 'ice';
  dark?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `oak-wood-${id}`;
  const shadowId = `oak-shadow-${id}`;
  const snowId = `ice-snow-${id}`;
  const scale = width / VIEWBOX_WIDTH;
  const shelfWidth = width * PANTRY_SHELF_WIDTH_RATIO;
  const ice = finish === 'ice';
  const shadowColor = ice ? '#24618E' : '#49301c';
  return <View pointerEvents="none" accessible={false} testID="pantry-wood-shelf" style={{
    position: 'absolute', left: (width - shelfWidth) / 2, top: surfaceY - (BOARD_TOP - VIEWBOX_TOP) * scale,
    width: shelfWidth, height: VIEWBOX_HEIGHT * scale,
  }}>
    <Svg width={shelfWidth} height={VIEWBOX_HEIGHT * scale}
      viewBox={`40 ${VIEWBOX_TOP} ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`} preserveAspectRatio="none">
      <Defs>
        <ClipPath id={clipId}>
          <Rect x={70} y={BOARD_TOP} width={1942} height={58} rx={16} />
          <Rect x={109} y={355} width={120} height={59} rx={22} />
          <Rect x={1847} y={355} width={121} height={59} rx={22} />
        </ClipPath>
        <RadialGradient id={shadowId} cx="50%" cy="30%" rx="50%" ry="65%">
          <Stop offset="0" stopColor={shadowColor} stopOpacity={0.23} />
          <Stop offset="0.5" stopColor={shadowColor} stopOpacity={0.09} />
          <Stop offset="1" stopColor={shadowColor} stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id={snowId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={dark ? '#E8F7FF' : '#FFFFFF'} />
          <Stop offset="1" stopColor={dark ? '#A9D2E9' : '#D5EDF9'} />
        </LinearGradient>
      </Defs>
      <Rect x={58} y={350} width={1966} height={114} fill={`url(#${shadowId})`} />
      <G clipPath={`url(#${clipId})`}>
        {ice ? <>
          <Rect x={0} y={0} width={2079} height={756} fill={dark ? '#548DB0' : '#85BADB'} />
          <Rect x={70} y={BOARD_TOP} width={1942} height={58} rx={16}
            fill={dark ? '#77AFD1' : '#A1CFEC'} />
          <Rect x={84} y={BOARD_TOP + 3} width={1914} height={6} rx={3}
            fill={dark ? '#B8DEF4' : '#E2F3FD'} />
        </> : <Image href={OAK_SHELF} x={0} y={0} width={2079} height={756} preserveAspectRatio="none" />}
      </G>
      {ice && <>
        <Path d="M 76 310 Q 83 300 105 300 C 155 299 169 294 208 297 C 250 300 272 292 318 296 C 365 300 390 295 435 297 C 486 300 505 293 552 296 C 604 300 626 294 675 297 C 723 300 750 293 798 296 C 847 299 875 295 923 297 C 973 300 998 293 1046 296 C 1094 299 1121 294 1170 297 C 1220 300 1246 294 1295 297 C 1345 300 1369 293 1418 296 C 1466 299 1495 294 1543 297 C 1595 300 1620 294 1669 297 C 1719 300 1742 293 1792 296 C 1840 299 1868 294 1914 297 C 1955 299 1987 299 2003 303 Q 2010 306 2007 312 C 1940 310 1908 315 1843 312 C 1777 310 1721 315 1655 312 C 1589 309 1534 315 1469 312 C 1402 309 1348 315 1281 312 C 1215 309 1158 315 1092 312 C 1028 309 973 315 906 312 C 839 309 785 315 719 312 C 651 309 597 315 531 312 C 463 309 410 315 342 312 C 275 309 222 315 157 312 Q 104 310 76 313 Z"
          fill={`url(#${snowId})`} />
        <Path d="M 115 300 C 220 295 280 299 365 297 M 590 297 C 675 294 740 299 825 296 M 1090 297 C 1180 294 1240 299 1320 296 M 1580 297 C 1660 294 1735 299 1820 296"
          fill="none" stroke="#FFFFFF" strokeOpacity={dark ? 0.45 : 0.8} strokeWidth={3} strokeLinecap="round" />
      </>}
    </Svg>
  </View>;
}

export default memo(PantryWoodShelf);
