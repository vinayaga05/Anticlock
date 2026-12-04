import type { ImageSourcePropType } from 'react-native';
import type { ServiceTreeId } from './serviceTypes';
import { getTrees, getCategoriesByTree } from './catalog';
import { isEntertainmentService } from './serviceAvailability';
import { getCategoryImage } from './categoryImages';
export type NeedsShowcaseItem = { categoryId: string; treeId: ServiceTreeId; label: string; image?: ImageSourcePropType };
export type NeedsShowcaseCard = { id: string; title: string; treeId: ServiceTreeId; items: NeedsShowcaseItem[] };
export function getNeedsShowcaseCards(): NeedsShowcaseCard[] {
  return getTrees().filter(tree => !isEntertainmentService(undefined, tree.id)).map(tree => ({ id: tree.id, title: tree.name, treeId: tree.id,
    items: getCategoriesByTree(tree.id).slice(0,2).map(category => ({
      categoryId: category.id, treeId: tree.id, label: category.name, image: getCategoryImage(category.id),
    })),
  }));
}
/** Bundled defaults for legacy consumers. Live screens use getNeedsShowcaseCards. */
export const needsShowcaseCards = getNeedsShowcaseCards();
