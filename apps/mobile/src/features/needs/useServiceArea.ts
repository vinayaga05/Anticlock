import { useEffect, useState } from 'react';
import { locateBusinessViewer } from '@/features/business-profile/businessLocation';
import { reversePlace } from '@/features/provider-onboarding/utils/placeSearch';
import { currentDistrict, districtName, type Point } from './doctorSearch';
import { validPoint } from '@/features/business-profile/businessProfileModel';

export type ServiceArea = {
  district?: string;
  ward?: string;
  wardLabel?: string;
  locality?: string;
  point?: Point;
  radiusKm?: number;
  current?: boolean;
  label?: string;
};

export function areaTitle(area: ServiceArea) {
  return [
    area.current ? 'Current location' : null,
    area.label,
    area.ward ? 'Ward ' + (area.wardLabel ?? area.ward) : area.locality,
    area.district,
    area.current && area.radiusKm ? area.radiusKm + ' km' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export async function locateServiceArea(shouldContinue = () => true): Promise<ServiceArea | undefined> {
  const point = await locateBusinessViewer(
    'Nearby services',
    'Use your location to find services in your area.',
  );
  if (!shouldContinue()) return;
  if (!point || !validPoint(point)) throw new Error('Location unavailable');
  const place = await reversePlace(point).catch(() => null);
  const district = currentDistrict(place);
  return {
    current: true,
    point,
    district,
    label: place?.area || (district && districtName(place?.city) === district ? undefined : place?.city),
    radiusKm: district ? undefined : 25,
  };
}

export function useServiceArea(enabled = true) {
  const [area, setArea] = useState<ServiceArea>({});
  const [locating, setLocating] = useState(enabled);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!locating) return;
    let active = true;
    async function locate() {
      try {
        const selected = await locateServiceArea(() => active);
        if (!active || !selected) return;
        setArea(selected);
        setError('');
      } catch {
        if (active) setError('Location unavailable. Choose a district.');
      } finally {
        if (active) setLocating(false);
      }
    }
    void locate();
    return () => {
      active = false;
    };
  }, [locating]);
  const choose = (choice: ServiceArea) => {
    setLocating(false);
    setArea(choice);
    setError('');
  };
  return {
    area,
    choose,
    locating,
    error,
  };
}
