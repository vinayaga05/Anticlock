import { useEffect, useState } from 'react';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

export const CLIP_ADJACENT_PRELOAD_ENABLED = true;

export function canPrepareAdjacentClip(network: NetInfoState): boolean {
  if (!network.isConnected || network.isInternetReachable === false) return false;
  if (network.type === 'wifi') return (network.details.strength ?? 100) >= 30;
  if (network.type === 'ethernet') return true;
  return network.type === 'cellular' && (
    network.details.cellularGeneration === '4g' || network.details.cellularGeneration === '5g'
  );
}

export function useClipPreload(enabled: boolean) {
  const [suitableNetwork, setSuitableNetwork] = useState(false);

  useEffect(() => {
    if (!CLIP_ADJACENT_PRELOAD_ENABLED) return;
    return NetInfo.addEventListener(network => setSuitableNetwork(canPrepareAdjacentClip(network)));
  }, []);

  return enabled && CLIP_ADJACENT_PRELOAD_ENABLED && suitableNetwork;
}
