import { useEffect, useRef } from 'react';
import { resultCountBucket, track } from '.';
import type { EventParams } from './events';

export function useSearchTelemetry(
  surface: EventParams<'search_performed'>['surface'],
  localKey: string,
  pending: boolean,
  failed: boolean,
  count: number,
) {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!localKey) {
      last.current = undefined;
      return;
    }
    if (pending || last.current === localKey) return;
    last.current = localKey;
    track('search_performed', {
      surface,
      outcome: failed ? 'failed' : count > 0 ? 'results' : 'empty',
      result_count_bucket: failed ? 'unknown' : resultCountBucket(count),
    });
  }, [surface, localKey, pending, failed, count]);
}
