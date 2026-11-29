import { useSyncExternalStore } from 'react';
import defaults from './catalogDefaults.json';

export type CatalogSnapshot = {
  trees: Array<{ id: string; name: string; description?: string | null; icon?: string | null; imageUrl?: string | null;
    accentColor?: string | null; sortOrder: number; status: string }>;
  categories: Array<{ id: string; treeId: string; parentId?: string | null; name: string;
    description?: string | null; icon?: string | null; imageUrl?: string | null; actionType?: string | null;
    sortOrder: number; status: string }>;
  aliases?: Record<string, string>;
};
let snapshot: CatalogSnapshot = defaults;
const listeners = new Set<() => void>();
export function setCatalogSnapshot(value: CatalogSnapshot) {
  if (JSON.stringify(snapshot) === JSON.stringify(value)) return;
  snapshot = value;
  listeners.forEach(listener => listener());
}
export function getCatalogSnapshot() { return snapshot; }
export function useCatalogSnapshot() {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, getCatalogSnapshot, getCatalogSnapshot);
}
