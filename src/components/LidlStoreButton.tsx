import { StyleSheet, TouchableOpacity } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import { useTranslation } from '../context/LanguageContext';

export default function LidlStoreButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  return <TouchableOpacity style={styles.button} onPress={onPress} activeOpacity={0.65}
    accessibilityRole="button" accessibilityLabel={t('region.lidlStoreTitle')}>
    <Ionicons name="storefront-outline" size={20} color={colors.accent} />
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
