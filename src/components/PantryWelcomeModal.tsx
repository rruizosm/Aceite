import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../constants/colors';
import { fonts } from '../constants/typography';
import { useTranslation } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useThemedStyles } from '../context/ThemeContext';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { usePantryWelcome } from '../hooks/usePantryWelcome';
import PantryWelcomeDemo from './PantryWelcomeDemo';

const stores = [
  { name: 'Mercadona', logo: require('../../assets/stores/mercadona.png') },
  { name: 'Lidl', logo: require('../../assets/stores/lidl.png') },
  { name: 'bonÀrea', logo: require('../../assets/stores/bonarea.png') },
];

export default function PantryWelcomeModal({ active }: { active: boolean }) {
  const { session } = useAuth();
  const { visible, dismiss } = usePantryWelcome(session?.user.id ?? null, active);
  const styles = useThemedStyles(themedStyles);
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return <Modal visible transparent animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={dismiss}>
    <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
      <View accessibilityViewIsModal style={[styles.card, { maxHeight: height - insets.top - insets.bottom - 32 }]}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text accessibilityRole="header" style={styles.title}>{t('pantry.welcome.title')}</Text>
          <Text style={styles.body}>{t('pantry.welcome.body')}</Text>
          <PantryWelcomeDemo label={t('pantry.welcome.demoDescription')} />
          <Text style={styles.caption}>{t('pantry.welcome.dragHint')}</Text>
          <View style={styles.feature}>
            <Ionicons name="calendar-outline" size={22} color={colors.accent} />
            <View style={styles.featureText}>
              <Text style={styles.featureTitle}>{t('pantry.welcome.expiryTitle')}</Text>
              <Text style={styles.detail}>{t('pantry.welcome.expiryBody')}</Text>
            </View>
          </View>
          <Text style={styles.featureTitle}>{t('pantry.welcome.storesTitle')}</Text>
          <View style={styles.stores}>
            {stores.map(store => <View key={store.name} style={styles.store}>
              <Image source={store.logo} contentFit="contain" style={styles.logo} accessible={false} />
              <Text style={styles.storeName}>{store.name}</Text>
            </View>)}
          </View>
          <Text style={styles.detail}>{t('pantry.welcome.moreStores')}</Text>
        </ScrollView>
        <View style={styles.footer}>
          <TouchableOpacity accessibilityRole="button" onPress={dismiss} style={styles.button} activeOpacity={0.8}>
            <Text style={styles.buttonText}>{t('pantry.welcome.start')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  </Modal>;
}

const themedStyles = () => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, backgroundColor: 'rgba(0,0,0,0.5)' },
  card: { width: '100%', maxWidth: 430, backgroundColor: colors.white, borderRadius: 28, overflow: 'hidden', flexShrink: 1 },
  content: { padding: 22, paddingBottom: 12, gap: 14 },
  title: { fontFamily: fonts.bold, color: colors.ink, fontSize: 25, lineHeight: 31 },
  body: { fontFamily: fonts.medium, color: colors.inkSoft, fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: fonts.semibold, color: colors.inkSoft, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  feature: { flexDirection: 'row', gap: 12, paddingVertical: 4 },
  featureText: { flex: 1, gap: 4 },
  featureTitle: { fontFamily: fonts.bold, color: colors.ink, fontSize: 15, lineHeight: 21 },
  detail: { fontFamily: fonts.medium, color: colors.inkSoft, fontSize: 13, lineHeight: 19 },
  stores: { flexDirection: 'row', gap: 8 },
  store: { flex: 1, alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingVertical: 10 },
  logo: { width: 36, height: 30 },
  storeName: { fontFamily: fonts.semibold, color: colors.ink, fontSize: 11, textAlign: 'center' },
  footer: { padding: 18, paddingTop: 10 },
  button: { minHeight: 48, borderRadius: 24, padding: 13, backgroundColor: colors.accent, justifyContent: 'center', alignItems: 'center' },
  buttonText: { fontFamily: fonts.bold, color: '#FFFFFF', fontSize: 15 },
});
