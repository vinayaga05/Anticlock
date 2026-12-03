import { ArrowDownToLine, Gift } from 'lucide-react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { siteConfig } from '@/config/site';
import {
  normalizeReferralCode,
  referralApiUrl,
  referralPlayStoreUrl,
  type PublicReferral,
} from '@/lib/referrals';
import { ReferralCode } from './ReferralCode';
import styles from './referral.module.css';

export const metadata: Metadata = {
  title: 'Join a friend on Knock',
  description:
    'Use your invite to join Knock and check your Knock Credits offer.',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

async function getReferral(code: string): Promise<PublicReferral | null> {
  try {
    const response = await fetch(referralApiUrl(code), {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 404 || response.status === 410) {
      return { enabled: false, valid: false, offer: null };
    }
    if (!response.ok) return null;
    return (await response.json()) as PublicReferral;
  } catch {
    return null;
  }
}

export default async function ReferralPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code: input } = await params;
  const code = normalizeReferralCode(input);
  const referral = code ? await getReferral(code) : null;
  const offer = referral?.enabled && referral.valid ? referral.offer : null;
  const android = /\bAndroid\b/i.test(
    (await headers()).get('user-agent') ?? '',
  );
  const androidStore = {
    href: referralPlayStoreUrl(siteConfig.links.playStore, offer ? code : null),
    label: 'Get it on Google Play',
  };
  const iosStore = siteConfig.links.appStore
    ? { href: siteConfig.links.appStore, label: 'Download on the App Store' }
    : null;
  const stores = android ? [androidStore, iosStore] : [iosStore, androidStore];

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <Link className={styles.brand} href="/" aria-label="Knock home">
          <Image src="/brand/logo-square.png" alt="" width={36} height={36} />
          Knock
        </Link>

        <article className={styles.card}>
          <header className={styles.hero}>
            <div>
              <p className={styles.invitation}>
                {offer ? 'A friend invited you to Knock' : 'Knock invitation'}
              </p>
              <h1>
                {offer
                  ? `Get ${inr.format(
                      offer.newUserRewardPaise / 100,
                    )} in Knock Credits`
                  : 'Join Knock'}
              </h1>
              <p>
                {offer
                  ? `You both earn Knock Credits after you complete your first eligible paid booking. Your friend gets ${inr.format(
                      offer.referrerRewardPaise / 100,
                    )}.`
                  : code && !referral
                  ? 'We couldn’t check this invite right now. You can still download Knock and check the code during signup.'
                  : 'This referral offer is unavailable. You can still download Knock and sign up.'}
              </p>
            </div>
            <span className={styles.gift} aria-hidden="true">
              <Gift size={48} strokeWidth={1.7} />
            </span>
          </header>

          <div className={styles.body}>
            {code && (
              <ReferralCode key={code} code={code} trackOpen={Boolean(offer)} />
            )}
            {offer && (
              <p className={styles.instructions}>
                Install Knock, verify your phone number, and enter the code
                during signup if it hasn’t already been filled in. On iPhone,
                you can also reopen this invite after installing.
              </p>
            )}
            <div className={styles.stores}>
              {stores.flatMap((store) =>
                store
                  ? [
                      <a
                        key={store.label}
                        className={styles.button}
                        href={store.href}
                      >
                        <ArrowDownToLine size={17} aria-hidden="true" />{' '}
                        {store.label}
                      </a>,
                    ]
                  : [],
              )}
            </div>
            {offer && (
              <details className={styles.terms}>
                <summary>Offer terms</summary>
                <ul>
                  <li>
                    Available to new Knock users. One referral per new account.
                    Self referrals don’t qualify.
                  </li>
                  <li>
                    Complete your first eligible paid service booking within{' '}
                    {offer.qualificationDays} days of signup.
                  </li>
                  {offer.minimumPaidPaise > 0 && (
                    <li>
                      Pay at least {inr.format(offer.minimumPaidPaise / 100)}{' '}
                      for the eligible booking.
                    </li>
                  )}
                  {offer.eligibleCategoryIds.length > 0 && (
                    <li>
                      The offer applies to selected service categories. Check
                      eligibility when you book in Knock.
                    </li>
                  )}
                  <li>
                    Credits are issued after booking completion
                    {offer.refundHoldHours > 0
                      ? ` and a ${offer.refundHoldHours}-hour refund hold`
                      : ''}
                    . They expire {offer.creditExpiryDays} days after issue.
                  </li>
                </ul>
              </details>
            )}
          </div>
        </article>
      </div>
    </main>
  );
}
