'use client';

import { useEffect, useState } from 'react';
import type { PublicPromotion } from '@/lib/promotions';

export function PromotionMedia({ promotion }: { promotion: PublicPromotion }) {
  const [nativeHls, setNativeHls] = useState(false);
  useEffect(() => {
    if (promotion.playbackType === 'hls') {
      setNativeHls(
        Boolean(
          document
            .createElement('video')
            .canPlayType('application/vnd.apple.mpegurl')
        )
      );
    }
  }, [promotion.playbackType]);

  if (promotion.videoUrl && (promotion.playbackType !== 'hls' || nativeHls)) {
    return (
      <div className="relative self-center overflow-hidden rounded-2xl bg-slate-950">
        <video
          controls
          playsInline
          preload="metadata"
          aria-label={`Affiliate video by ${promotion.displayName}`}
          className="mx-auto max-h-[65vh] w-full"
          src={promotion.videoUrl}
          poster={promotion.posterUrl ?? undefined}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-3 rounded bg-black/80 px-2 py-1 text-sm font-bold text-white"
        >
          Affiliate
        </span>
      </div>
    );
  }

  const image = promotion.posterUrl ?? promotion.productImageUrl;
  return image ? (
    <img
      src={image}
      alt={promotion.posterUrl ? '' : promotion.productTitle}
      className="max-h-[65vh] w-full self-center rounded-2xl object-contain"
    />
  ) : null;
}
