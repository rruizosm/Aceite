import type { NavigationProp } from '@react-navigation/native';
import { getMeta } from '../constants/categoryMeta';
import type { CatalogStore } from '../constants/stores';
import type { CatalogCategoryNode, CatalogStackParamList } from '../types';

export function openCatalogCategory(
  navigation: NavigationProp<CatalogStackParamList>,
  store: CatalogStore,
  category: { id: string | number; name: string; children: CatalogCategoryNode[] },
) {
  const { id, name, children } = category;
  if (store === 'hiperber' && children.length === 1 && children[0].id === `${id}:general`) {
    navigation.navigate('HiperberProducts', { categoryId: String(children[0].id), categoryName: name });
    return;
  }
  if (store === 'lidl' && children.length === 1 && children[0].id === id) {
    navigation.navigate('LidlProducts', { categoryId: String(id), categoryName: name });
    return;
  }
  const { emoji, color } = getMeta(name);
  navigation.navigate('SubCategory', {
    categoryName: name,
    categoryId: store === 'eljamon' ? String(id) : undefined,
    emoji,
    color,
    subcategories: children,
    retailer: store,
  });
}
