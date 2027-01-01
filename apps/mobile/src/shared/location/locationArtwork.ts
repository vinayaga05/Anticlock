import type { ImageURISource } from 'react-native';
import manifest from '../../../assets/location-artwork/manifest.json';

const bundledArtwork: Readonly<Record<string, number>> = {
  'tn-ariyalur': require('../../../assets/location-artwork/tn-ariyalur.webp'),
  'tn-chengalpattu': require('../../../assets/location-artwork/tn-chengalpattu.webp'),
  'tn-chennai': require('../../../assets/location-artwork/tn-chennai.webp'),
  'tn-coimbatore': require('../../../assets/location-artwork/tn-coimbatore.webp'),
  'tn-cuddalore': require('../../../assets/location-artwork/tn-cuddalore.webp'),
  'tn-dharmapuri': require('../../../assets/location-artwork/tn-dharmapuri.webp'),
  'tn-kanniyakumari': require('../../../assets/location-artwork/tn-kanniyakumari.webp'),
  'tn-madurai': require('../../../assets/location-artwork/tn-madurai.webp'),
  'py-puducherry': require('../../../assets/location-artwork/py-puducherry.webp'),
};

const fallbackArtwork: number = require('../../../assets/location-artwork/fallback.webp');
const remoteArtwork = new Map(manifest.locations.map(location => [location.id, location.thumbnailUrl]));

export function locationArtwork(placeId: string, bundledOnly = false): number | ImageURISource {
  const uri = !bundledOnly && remoteArtwork.get(placeId);
  return uri ? { uri, cache: 'force-cache' } : bundledArtwork[placeId] ?? fallbackArtwork;
}
