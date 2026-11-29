import type { ImageSourcePropType } from 'react-native';
import artwork from './catalogArtwork.json';
import { getCatalogSnapshot } from './catalogState';

/** URL-only defaults. No service artwork is bundled in the mobile application. */
export const categoryImages: Record<string, ImageSourcePropType> = Object.fromEntries(
  Object.entries(artwork.categories).map(([id, uri]) => [id, { uri }]),
);
export const treeImages: Partial<Record<string, ImageSourcePropType>> = Object.fromEntries(
  Object.entries(artwork.trees).map(([id, uri]) => [id, { uri }]),
);
export function getCategoryImage(id: string): ImageSourcePropType | undefined {
  const category = getCatalogSnapshot().categories.find(item => item.id === id);
  const uri = category && 'imageUrl' in category ? category.imageUrl : (artwork.categories as Record<string,string>)[id];
  return uri ? { uri } : undefined;
}
export function getTreeImage(id: string): ImageSourcePropType | undefined {
  const tree = getCatalogSnapshot().trees.find(item => item.id === id);
  const uri = tree && 'imageUrl' in tree ? tree.imageUrl : (artwork.trees as Record<string,string>)[id];
  return uri ? { uri } : undefined;
}
