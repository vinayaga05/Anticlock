import React from 'react';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { LocationPicker } from '@/shared/location/LocationPicker';
import {
  restoreLocation,
  type LocationSelection,
} from '@/shared/location/locationData';
import type { ShopArea } from '../shopDiscovery';

export function ShopLocationPicker({
  current,
  viewer,
  onSelect,
  onClose,
}: {
  current: ShopArea;
  viewer?: ProfileRef;
  onSelect: (area: ShopArea) => void;
  onClose: () => void;
}) {
  const currentPoint =
    current.latitude != null && current.longitude != null
      ? { latitude: current.latitude, longitude: current.longitude }
      : undefined;
  const selection = restoreLocation({
    ...current,
    point: currentPoint,
    current: !!currentPoint,
  });
  const canClear = Boolean(
    current.area || current.city || current.district || currentPoint,
  );

  return (
    <LocationPicker
      title="Shop location"
      viewer={viewer}
      current={selection}
      currentId={current.placeId ?? selection?.id}
      allowBroaderArea
      canSelect={node =>
        node.kind !== 'ward' || ('source' in node && node.source === 'gps')
      }
      onSelect={(location: LocationSelection) => {
        const district = location.district || undefined;
        const city =
          location.kind === 'district' || location.source === 'gps'
            ? district ?? location.city
            : location.city ?? district;
        const locality = location.locality ?? location.name;
        onSelect({
          placeId: location.id,
          city,
          area: locality === city ? undefined : locality,
          ...(location.source === 'gps' ? location.point : { district }),
        });
      }}
      onClose={onClose}
      onClear={canClear ? () => onSelect({}) : undefined}
      clearLabel={currentPoint ? 'Stop using my location' : 'Browse all areas'}
    />
  );
}
