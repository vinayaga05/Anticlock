import { useEffect } from 'react';
import { AppState } from 'react-native';
import { storage } from '@/shared/services/storage';
import { apiRequest } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { setCatalogSnapshot, type CatalogSnapshot } from './catalogState';

const CACHE_KEY = 'needs-admin-catalog-v3';
export function CatalogSync() {
  useEffect(() => {
    if (!isApiEnabled) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const { data } = await apiRequest<{ data: {
          trees: Record<string, any>[]; categories: Record<string, any>[];
          aliases: Record<string, string>;
        } }>('/v1/catalog/snapshot');
        if (!active || !Array.isArray(data.trees) || !Array.isArray(data.categories)) return;
        const value = {
          trees: data.trees.map(t => ({ ...t, imageUrl: t.image_url, sortOrder: t.sort_order, accentColor: t.accent_color })),
          categories: data.categories.map(c => ({ ...c, imageUrl: c.image_url, treeId: c.tree_id, parentId: c.parent_id,
            sortOrder: c.sort_order, actionType: c.action_type })),
          aliases: data.aliases,
        } as CatalogSnapshot;
        setCatalogSnapshot(value);
        storage.set(CACHE_KEY, JSON.stringify(value));
      } catch { /* Keep the last working catalog when offline. */ }
      finally { pending = false; }
    };
    try {
      const raw = storage.getString(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (Array.isArray(cached.trees) && Array.isArray(cached.categories)) setCatalogSnapshot(cached);
      }
    } catch { /* Use bundled defaults if cache is unavailable. */ }
    void refresh();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 30_000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { active = false; clearInterval(timer); subscription.remove(); };
  }, []);
  return null;
}
