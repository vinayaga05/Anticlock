import { useEffect, useState } from 'react';
import { locateBusinessViewer } from '@/features/business-profile/businessLocation';
import { reversePlace } from '@/features/provider-onboarding/utils/placeSearch';
import { districtName, type Point } from './doctorSearch';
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

export function useServiceArea(enabled = true) {
  const [area, setArea] = useState<ServiceArea>({});
  const [request, requestCurrent] = useState(enabled ? 1 : 0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!request) return;
    let active = true;
    async function locate() {
      try {
        const point = await locateBusinessViewer(
          'Nearby services',
          'Use your location to find services in your area.',
        );
        if (!active) return;
        if (!point || !validPoint(point)) throw new Error();
        // Resolve an approximate district. Keep the original point for distance.
        const place = await reversePlace({
          latitude: +point.latitude.toFixed(2),
          longitude: +point.longitude.toFixed(2),
        }).catch(() => null);
        if (!active) return;
        const district =
          place?.state === 'Tamil Nadu'
            ? districtName(place.district)
            : undefined;
        setArea({
          current: true,
          point,
          district,
          label:
            place?.area || (place?.city !== district ? place?.city : undefined),
          radiusKm: district ? undefined : 25,
        });
        setError('');
      } catch {
        if (active) setError('Location unavailable. Choose a district.');
      } finally {
        if (active) requestCurrent(0);
      }
    }
    void locate();
    return () => {
      active = false;
    };
  }, [request]);
  const choose = (choice: ServiceArea) => {
    requestCurrent(0);
    setArea(choice);
    setError('');
  };
  return {
    area,
    choose,
    locating: !!request,
    error,
    current: () => {
      setError('');
      requestCurrent(n => n + 1);
    },
  };
}
