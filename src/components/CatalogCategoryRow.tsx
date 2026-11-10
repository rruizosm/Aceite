import { Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../constants/colors';
import { getMeta } from '../constants/categoryMeta';
import type { CatalogStore } from '../constants/stores';
import { useFavorites } from '../context/FavoritesContext';
import { useTranslation } from '../context/LanguageContext';
import { useThemedStyles } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import ActionSheet from './ActionSheet';
import GlassSurface from './GlassSurface';
import { catalogBrowserStyles } from './catalogBrowserStyles';

/** Datos mínimos para pintar una fila de categoría de cualquier súper + su ⋯. */
export interface CatRow {
  store: CatalogStore;
  refId: string;
  name: string;
  subcount: number;
  onOpen: () => void;
}

export function CatalogCategoryRow({ category, onMore, testID }: {
  category: CatRow;
  onMore: (category: CatRow) => void;
  testID?: string;
}) {
  const styles = useThemedStyles(catalogBrowserStyles);
  const { t } = useTranslation();
  const { isCategoryFavorite } = useFavorites();
  const { name, subcount, store, refId, onOpen } = category;
  const { emoji, color } = getMeta(name);
  const favorite = isCategoryFavorite(store, refId);

  return (
    <GlassSurface style={styles.row} fallbackColor={colors.white}>
      <TouchableOpacity style={styles.rowBody} onPress={onOpen} activeOpacity={0.8} testID={testID}>
        <View style={[styles.thumbnail, { backgroundColor: color + '1e' }]}>
          <Text style={styles.thumbnailEmoji}>{emoji}</Text>
        </View>
        <View style={styles.rowContent}>
          <Text style={styles.rowName}>{name}</Text>
          <Text style={styles.rowSub}>{t('catalog.subcategories', { n: subcount })}</Text>
        </View>
      </TouchableOpacity>
      {favorite && <Ionicons name="star" size={15} color={colors.accent} style={styles.favStar} />}
      <TouchableOpacity onPress={() => onMore(category)} hitSlop={8} style={styles.moreBtn} activeOpacity={0.7}>
        <Ionicons name="ellipsis-horizontal" size={18} color={colors.inkSoft} />
      </TouchableOpacity>
    </GlassSurface>
  );
}

export function CatalogCategoryActions({ category, onClose }: { category: CatRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { isCategoryFavorite, toggleCategoryFavorite } = useFavorites();
  const toast = useToast();
  const { name, subcount, store, refId, onOpen } = category;
  const meta = getMeta(name);
  const favorite = isCategoryFavorite(store, refId);

  const toggleFavorite = async () => {
    onClose();
    try {
      const added = await toggleCategoryFavorite({ store, refId, name, ...meta });
      toast.show(t(added ? 'catalog.favAdded' : 'catalog.favRemoved', { name }));
    } catch {
      toast.show(t('catalog.favError'), 'error');
    }
  };

  return <ActionSheet visible onClose={onClose} leading={{ type: 'emoji', ...meta }}
    title={name} subtitle={t('catalog.subcategories', { n: subcount })}
    actions={[
      { icon: 'list-outline', label: t('catalog.seeSubcategories'), onPress: () => { onClose(); onOpen(); } },
      favorite
        ? { icon: 'star', label: t('catalog.removeFavorite'), tint: colors.accent, onPress: toggleFavorite }
        : { icon: 'star-outline', label: t('catalog.markFavorite'), onPress: toggleFavorite },
    ]} />;
}
