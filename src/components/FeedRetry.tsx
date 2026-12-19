import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { colors } from '../constants/colors';
import { STORE_META, type CatalogStore } from '../constants/stores';
import { fonts } from '../constants/typography';
import { useTranslation } from '../context/LanguageContext';
import { useThemedStyles } from '../context/ThemeContext';

interface Props {
  stores: CatalogStore[];
  onRetry: () => void;
  busy: boolean;
}

/** Visible también si hay resultados de otras tiendas o de páginas anteriores. */
export default function FeedRetry({ stores, onRetry, busy }: Props) {
  const styles = useThemedStyles(themedStyles);
  const { t } = useTranslation();
  if (!stores.length) return null;
  const message = t('catalog.failedStores', { stores: stores.map((store) => STORE_META[store].name).join(', ') });
  const action = t(busy ? 'common.loading' : 'common.retry');
  return (
    <TouchableOpacity style={styles.row} disabled={busy} onPress={onRetry}
      accessibilityRole="button" accessibilityLabel={`${message}. ${action}`} accessibilityLiveRegion="polite">
      <Text style={styles.message} numberOfLines={2}>{message}</Text>
      <Text style={styles.action}>{action}</Text>
    </TouchableOpacity>
  );
}

const themedStyles = () => StyleSheet.create({
  row: {
    marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8,
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: colors.surfaceAlt, borderRadius: 12,
  },
  message: { flex: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: 13 },
  action: { color: colors.accent, fontFamily: fonts.bold, fontSize: 14 },
});
