import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { siteConfig } from '@/config/site';
import {
  isPromotionId,
  promotionApiUrl,
  type PublicPromotion,
} from '@/lib/promotions';
import { PromotionActions } from './PromotionActions';
import { PromotionMedia } from './PromotionMedia';

const getPromotion = cache(
  async (id: string): Promise<PublicPromotion | null> => {
    if (!isPromotionId(id)) return null;
    const response = await fetch(promotionApiUrl(id), {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error('Could not load the promotion');
    const { promotion }: { promotion: PublicPromotion } = await response.json();
    return promotion;
  }
);

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const promotion = await getPromotion(id);
  if (!promotion) return { title: 'Promotion unavailable | Knock' };
  return {
    title: `${promotion.productTitle} by ${promotion.displayName} | Knock`,
    description:
      'Affiliate promotion. The influencer may earn a seller-funded commission on eligible purchases.',
    referrer: 'no-referrer',
  };
}

export default async function PromotionPage({ params }: PageProps) {
  const { id } = await params;
  const promotion = await getPromotion(id);
  if (!promotion) notFound();

  return (
    <main className="min-h-screen bg-slate-50 px-5 py-8 text-slate-950 sm:py-14">
      <div className="mx-auto max-w-5xl">
        <a
          href="/"
          aria-label="Knock home"
          className="mb-7 inline-flex items-center gap-2 font-bold"
        >
          <img
            src="/brand/logo-square.png"
            alt=""
            width="32"
            height="32"
            className="rounded-lg"
          />
          Knock
        </a>
        <article className="grid gap-8 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 md:grid-cols-2 md:gap-12">
          <div className="self-center">
            <p className="mb-4 inline-flex rounded-md bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-950">
              Affiliate
            </p>
            <h1 className="mb-3 text-3xl font-bold tracking-tight sm:text-4xl">
              {promotion.productTitle}
            </h1>
            <p className="mb-4 font-medium">
              Promoted by {promotion.displayName}{' '}
              <span className="text-slate-600">@{promotion.username}</span>
            </p>
            <p className="mb-6 text-slate-700">
              {promotion.displayName} may earn a commission funded by the seller
              if you make an eligible purchase through this promotion.
            </p>
            {promotion.caption ? (
              <p className="mb-6 whitespace-pre-wrap break-words text-slate-700">
                {promotion.caption}
              </p>
            ) : null}
            {!promotion.active ? (
              <p className="mb-4 font-semibold">
                This promotion is currently inactive.
              </p>
            ) : null}
            {!promotion.productAvailable ? (
              <p className="mb-4 font-semibold">
                This product is currently unavailable.
              </p>
            ) : null}
            <PromotionActions
              id={promotion.id}
              active={promotion.active}
              available={promotion.productAvailable}
            />
            {siteConfig.links.appStore || siteConfig.links.playStore ? (
              <div className="mt-4 flex flex-wrap gap-4 text-sm font-medium text-slate-700">
                {siteConfig.links.appStore ? (
                  <a className="underline" href={siteConfig.links.appStore}>
                    App Store
                  </a>
                ) : null}
                {siteConfig.links.playStore ? (
                  <a className="underline" href={siteConfig.links.playStore}>
                    Google Play
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
          <PromotionMedia promotion={promotion} />
        </article>
      </div>
    </main>
  );
}
