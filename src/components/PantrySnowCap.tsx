import { memo, useId } from 'react';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';

/** Low, wind-shaped drifts with a softly shaded underside, not separate lumps. */
function PantrySnowCap({ index, dark }: { index: number; dark: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const crest = 38 + (index * 37) % 65;
  const second = 165 + (index * 19) % 25;
  const outline = `M 4 19 C 7 15 10 13 16 12
    C ${crest - 20} 12 ${crest - 18} 5 ${crest} 6
    C ${crest + 18} 6 ${crest + 23} 11 ${crest + 40} 11
    C ${second - 15} 11 ${second - 13} 8 ${second} 9
    C ${second + 19} 9 219 9 226 11
    C 232 13 235 17 237 21
    C 231 23 230 18 224 18
    C 211 17 201 20 189 18
    C 171 16 159 19 145 17
    C 127 16 117 19 102 17
    C 84 16 72 19 58 17
    C 42 16 30 18 18 17
    C 11 17 10 23 7 23 C 4 23 4 21 4 19 Z`;
  return <Svg pointerEvents="none" accessible={false} width="100%" height={18}
    viewBox="0 0 240 26" preserveAspectRatio="none" style={{ position: 'absolute', top: -9, left: 0 }}>
    <Defs>
      <LinearGradient id={`snow${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={dark ? '#EDF8FF' : '#FFFFFF'} />
        <Stop offset="0.48" stopColor={dark ? '#DCEEF8' : '#F6FCFF'} />
        <Stop offset="0.8" stopColor={dark ? '#BAD6E6' : '#DFEFF7'} />
        <Stop offset="1" stopColor={dark ? '#83AFC8' : '#B7D6E7'} />
      </LinearGradient>
      <ClipPath id={`cap${id}`}><Path d={outline} /></ClipPath>
    </Defs>
    <Path d={outline} transform="translate(0 1.1)" fill={dark ? '#173D55' : '#6698B3'} opacity={0.18} />
    <Path d={outline} fill={`url(#snow${id})`} />
    <G clipPath={`url(#cap${id})`}>
      {Array.from({ length: 36 }, (_, n) => <Circle key={n}
        cx={9 + (n * 47 + index * 13) % 220} cy={7 + (n * 17 % 12)}
        r={n % 3 === 0 ? 0.5 : 0.3} fill={n % 2 ? '#FFFFFF' : '#8EB7CC'} opacity={0.25} />)}
    </G>
  </Svg>;
}

export default memo(PantrySnowCap);
