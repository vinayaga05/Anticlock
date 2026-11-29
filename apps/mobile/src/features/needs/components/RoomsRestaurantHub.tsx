import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import React from 'react';
import { View } from 'react-native';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { ServiceCategoryGrid } from '@/features/services/components/ServiceCategoryGrid';
import { getCategoriesByTree, getTree } from '@/shared/data/services';
export function RoomsRestaurantHub() {
  useCatalogSnapshot();
  const tree = getTree('rooms_restaurant');
  if (!tree) return null;
  return (
    <View style={{ gap: 12 }}>
      <SectionHeader title={tree.name} />
      <ServiceCategoryGrid
        treeId="rooms_restaurant"
        categories={getCategoriesByTree('rooms_restaurant')}
        compact
      />
    </View>
  );
}
