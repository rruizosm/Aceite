import { Platform, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useTranslation } from '../context/LanguageContext';
import { catalogBrowserStyles } from './catalogBrowserStyles';
import SlidingSegments, { type Segment } from './SlidingSegments';
import { glassAvailable } from './GlassSurface';

export type CatalogTab = 'productos' | 'categorias';
export function CatalogSegments<K extends string>({ value, onChange, segments, disabled = false, condensed = false }: {
  value: K;
  onChange: (key: K) => void;
  segments: Segment<K>[];
  disabled?: boolean;
  condensed?: boolean;
}) {
  const styles = useThemedStyles(catalogBrowserStyles);
  const { scheme } = useTheme();
  if (glassAvailable || Platform.OS === 'android') return <SlidingSegments style={{ flex: 1 }} emphasized condensed={condensed}
    selectedContentColor={scheme === 'dark' ? '#fff' : undefined} disabled={disabled}
    transparentTrack={Platform.OS === 'android'} segments={segments} value={value} onChange={onChange} />;
  return <View style={[styles.seg, condensed && { padding: 3 }]}>{segments.map((segment) => <TouchableOpacity key={segment.key}
    style={[styles.segBtn, condensed && { paddingVertical: 6 }, value === segment.key && styles.segBtnOn]} onPress={() => onChange(segment.key)} disabled={disabled}
    activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={segment.accessibilityLabel ?? segment.label}
    accessibilityState={{ selected: value === segment.key, disabled }}>
    {segment.icon && <Ionicons name={segment.icon} size={16} color={value === segment.key ? colors.accent : colors.inkSoft} />}
    <Text style={[styles.segTxt, value === segment.key ? styles.segTxtOn : styles.segTxtOff]}>{segment.label}</Text>
  </TouchableOpacity>)}</View>;
}
export default function CatalogTabSelector({ value, onChange, includeCategories = true, showIcons = true, condensed = false }: {
  value: CatalogTab;
  onChange: (tab: CatalogTab) => void;
  includeCategories?: boolean;
  showIcons?: boolean;
  condensed?: boolean;
}) {
  const { t } = useTranslation();
  const segments: Segment<CatalogTab>[] = [{ key: 'productos', label: t('catalog.tabProducts'), icon: showIcons ? 'cube-outline' : undefined }];
  if (includeCategories) segments.push({ key: 'categorias', label: t('catalog.tabCategories'), icon: showIcons ? 'grid-outline' : undefined });
  return <CatalogSegments segments={segments} value={value} onChange={onChange} condensed={condensed} />;
}
