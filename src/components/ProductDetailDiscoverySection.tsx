import { type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { OpenFoodFactsNutrition } from '../api/openFoodFacts';
import type { CatalogStore } from '../constants/stores';
import { colors } from '../constants/colors';
import { shouldRevealProductDiscovery } from '../lib/productDetailLoading';
import { useTranslation } from '../context/LanguageContext';
import { useDetailNutritionReady } from './ProductDetailPresentation';
import FoodIndexSummary from './FoodIndexSummary';
import SimilarProductsSection from './SimilarProductsSection';

interface NutritionDisclosureState {
  active: boolean;
  resolved: boolean;
  info: OpenFoodFactsNutrition | null;
  open: () => Promise<void>;
  expanded: boolean;
  inlineContent: ReactNode;
}

interface Props {
  nutrition: NutritionDisclosureState;
  productId: string;
  excludeStore: CatalogStore;
}

/**
 * El índice nutricional se resuelve debajo del comparador durante la preparación
 * de la ficha, sin desplazar ni remontar el botón.
 */
export default function ProductDetailDiscoverySection({
  nutrition,
  productId,
  excludeStore,
}: Props) {
  const { t } = useTranslation();
  const reveal = shouldRevealProductDiscovery(nutrition.active, nutrition.resolved);
  useDetailNutritionReady(reveal);
  return (
    <View>
      <SimilarProductsSection productId={productId} excludeStore={excludeStore} />
      {!reveal ? (
      <View
        style={styles.pending}
        accessibilityRole="progressbar"
        accessibilityLabel={t('common.loading')}
      >
        <ActivityIndicator size="small" color={colors.accent} />
      </View>
      ) : nutrition.info?.foodIndex ? (
        <FoodIndexSummary
          index={nutrition.info.foodIndex}
          onPress={nutrition.open}
          expanded={nutrition.expanded}
        >
          {nutrition.inlineContent}
        </FoodIndexSummary>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pending: {
    minHeight: 66,
    marginTop: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
