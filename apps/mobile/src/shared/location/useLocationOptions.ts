import { useMemo } from 'react';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { useDirectoryAreas } from '@/shared/api/serviceDirectory';
import { useShopLocalities, useShopSearch } from '@/features/shop/shopDiscovery';
import {
  areaLocationNodes,
  findLocationDistrict,
  locationChildren,
  locationKey,
  searchLocations,
  shopLocationNodes,
  type LocationNode,
} from './locationData';

const none: readonly LocationNode[] = [];

function shopTerm(term: string, scope?: string) {
  const prefix = scope?.trim().slice(0, 100);
  if (!prefix || term.split(',').some(part => locationKey(part) === locationKey(prefix))) return term;
  if (!term) return prefix;
  return [term.slice(0, 118 - prefix.length).trim(), prefix].filter(Boolean).join(', ');
}

export function useLocationOptions({
  parent,
  query,
  viewer,
  enabled = true,
  extra = none,
}: {
  parent?: LocationNode;
  query: string;
  viewer?: ProfileRef;
  enabled?: boolean;
  extra?: readonly LocationNode[];
}) {
  const term = query.trim().slice(0, 100);
  const district = findLocationDistrict(parent?.district ?? term.split(',').pop());
  const areasEnabled = enabled && !!district;
  const areaQuery = useDirectoryAreas(areasEnabled ? district?.name : undefined);
  const shopSearch = useShopSearch(term);
  // The private Shop locality feed is only queried for a valid Shop viewer.
  const shopEnabled = enabled && !!viewer;
  const shopCity = parent?.kind !== 'district' ? parent?.city : undefined;
  const mainShopTerm = shopTerm(shopSearch, shopCity);
  const shops = useShopLocalities(mainShopTerm, viewer, shopEnabled);
  // The API's city/area prefix search does not take a district filter.
  // Preserve the unqualified results at district level and also try its name:
  // a shop may register its town or district name in the city field.
  const districtShopTerm = parent?.kind === 'district' ? shopTerm(shopSearch, parent.name) : undefined;
  const districtShopsEnabled = shopEnabled && !!districtShopTerm && districtShopTerm !== mainShopTerm;
  const districtShops = useShopLocalities(districtShopTerm ?? '', viewer, districtShopsEnabled);
  const suggestions = useMemo(() => [
    ...extra,
    ...(district && areaQuery.data ? areaLocationNodes(district, areaQuery.data) : []),
    ...(shopEnabled && shops.data && shopSearch === term ? shopLocationNodes(shops.data.localities) : []),
    ...(districtShopsEnabled && districtShops.data && shopSearch === term
      ? shopLocationNodes(districtShops.data.localities) : []),
  ], [extra, district, areaQuery.data, shopEnabled, shops.data, districtShopsEnabled, districtShops.data, shopSearch, term]);
  const nodes = useMemo(() => term ? searchLocations(term, suggestions, parent) :
    locationChildren(parent, suggestions), [parent, suggestions, term]);
  return {
    nodes,
    extra: suggestions,
    isLoading: (areasEnabled && areaQuery.isFetching) ||
      (shopEnabled && (shops.isFetching || shopSearch !== term)) ||
      (districtShopsEnabled && districtShops.isFetching),
    isError: (areasEnabled && areaQuery.isError) || (shopEnabled && shops.isError) ||
      (districtShopsEnabled && districtShops.isError),
    retry: () => {
      if (areasEnabled) void areaQuery.refetch();
      if (shopEnabled) void shops.refetch();
      if (districtShopsEnabled) void districtShops.refetch();
    },
  };
}
