'use client';

import { useEffect, useRef, useState } from 'react';
import { appPromotionUrl } from '@/lib/promotions';

function recordSharedClick(id: string): Promise<string | undefined> {
  return fetch(`/api/promotions/${encodeURIComponent(id)}/click`, {
    method: 'POST',
  })
    .then(async (response) => {
      if (!response.ok) return;
      const body: { referralToken?: string } = await response.json();
      return body.referralToken;
    })
    .catch(() => undefined);
}

export function PromotionActions({
  id,
  active,
  available,
}: {
  id: string;
  active: boolean;
  available: boolean;
}) {
  const click = useRef<{
    id: string;
    request: Promise<string | undefined>;
  } | null>(null);
  const [referral, setReferral] = useState<{ id: string; token: string }>();

  useEffect(() => {
    if (!active) return;
    if (click.current?.id !== id) {
      click.current = { id, request: recordSharedClick(id) };
    }
    let current = true;
    void click.current.request.then((token) => {
      if (current && token) setReferral({ id, token });
    });
    return () => {
      current = false;
    };
  }, [id, active]);

  const url = appPromotionUrl(
    id,
    active && referral?.id === id ? referral.token : undefined
  );
  return (
    <a
      className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-slate-950 px-5 text-center font-semibold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-950 sm:w-auto"
      href={url}
      rel="noreferrer"
    >
      {active && available ? 'Shop in Knock' : 'Open in Knock'}
    </a>
  );
}
