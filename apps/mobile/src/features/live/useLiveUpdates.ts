import { useEffect, useRef, useState } from 'react';
import type { GroupProfileRef } from '@anticlock/contracts';
import { getApiToken } from '@/shared/api/client';
import { getApiBaseUrl } from '@/shared/api/config';
import { backoffDelay, parseSseChunk } from '@/shared/realtime/liveClipMerge';

/** The stream transports invalidations only. Every snapshot still checks session access. */
export function useLiveUpdates(
  sessionId: string,
  viewer: GroupProfileRef | undefined,
  enabled: boolean,
  onUpdate: () => void,
) {
  const notify = useRef(onUpdate);
  notify.current = onUpdate;
  const [connected, setConnected] = useState(false);
  const profileId = viewer?.id;
  const profileType = viewer?.type;
  useEffect(() => {
    setConnected(false);
    if (!enabled) return;
    const bearer = getApiToken();
    if (!bearer) return;
    let stopped = false;
    let attempts = 0;
    let current: XMLHttpRequest | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function connect() {
      if (stopped || getApiToken() !== bearer) return;
      const query =
        profileId && profileType
          ? `?${new URLSearchParams({ profileId, profileType })}`
          : '';
      const request = new XMLHttpRequest();
      current = request;
      let offset = 0;
      let incomplete = '';
      request.open(
        'GET',
        `${getApiBaseUrl()}/v1/live/${encodeURIComponent(
          sessionId,
        )}/events${query}`,
      );
      request.setRequestHeader('Authorization', `Bearer ${bearer}`);
      request.setRequestHeader('Accept', 'text/event-stream');
      request.responseType = 'text';
      const reconnect = () => {
        if (stopped || current !== request) return;
        current = undefined;
        setConnected(false);
        notify.current();
        if ([401, 403, 404, 410].includes(request.status)) return;
        retry = setTimeout(connect, backoffDelay(++attempts));
      };
      request.onprogress = () => {
        if (stopped || current !== request) return;
        const received = request.responseText ?? '';
        if (received.length <= offset) return;
        const parsed = parseSseChunk(incomplete, received.slice(offset));
        incomplete = parsed.carry;
        offset = received.length;
        for (const event of parsed.messages) {
          if (event.event === 'unavailable') {
            reconnect();
            request.abort();
            break;
          }
          if (event.event === 'changed') {
            setConnected(true);
            attempts = 0;
            notify.current();
          }
        }
      };
      request.onerror = reconnect;
      request.onload = reconnect;
      request.send();
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      current?.abort();
    };
  }, [enabled, profileId, profileType, sessionId]);
  return connected;
}
