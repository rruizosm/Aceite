import { useEffect } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../constants/colors';
import { fonts } from '../../constants/typography';
import { useTranslation } from '../../context/LanguageContext';
import AmbientBubbleBackdrop from '../../components/AmbientBubbleBackdrop';

const APP_BLUE = colors.blue;

interface Props {
  children: React.ReactNode;
  onSettled?: () => void;
}

/**
 * Persiana estática a pantalla completa del primer paso con el formulario
 * directamente en su posición final.
 */
export default function OnboardingShutter({ children, onSettled }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  useEffect(() => {
    onSettled?.();
  }, [onSettled]);

  const shellWidth = Math.min(width - 40, 560);

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />

      <View style={styles.shutterSurface}>
        <AmbientBubbleBackdrop showGradient={false} onBlue />
        <KeyboardAvoidingView
          style={styles.keyboardAvoider}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: insets.top + 34,
                paddingBottom: Math.max(insets.bottom + 34, 48),
              },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            <View style={[styles.shell, { width: shellWidth }]}>
              <View
                style={styles.intro}
                accessible
                accessibilityRole="header"
                accessibilityLabel={`${t('onboarding.shutterTitle')}. ${t('onboarding.shutterSubtitle')}`}
              >
                <Text style={styles.title}>{t('onboarding.shutterTitle')}</Text>
                <Text style={styles.subtitle}>{t('onboarding.shutterSubtitle')}</Text>
              </View>
              <View style={styles.form}>{children}</View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: '#fbf6ee',
  },
  shutterSurface: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    backgroundColor: APP_BLUE,
  },
  keyboardAvoider: {
    flex: 1,
    zIndex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  shell: {
    alignSelf: 'center',
  },
  intro: {
    alignItems: 'center',
  },
  title: {
    color: '#ffffff',
    fontSize: 31,
    lineHeight: 37,
    fontFamily: fonts.bold,
    textAlign: 'center',
  },
  subtitle: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 15,
    lineHeight: 21,
    fontFamily: fonts.medium,
    textAlign: 'center',
    marginTop: 7,
  },
  form: {
    marginTop: 24,
  },
});
