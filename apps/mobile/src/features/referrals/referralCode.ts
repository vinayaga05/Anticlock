import type { ReferralOffer } from './api';

const host = 'site.anticlock.online';
const codePattern = /^[A-Z0-9]{5,16}$/;

export function normalizeReferralCode(value: string) {
  const code = value.trim().toUpperCase();
  return codePattern.test(code) ? code : null;
}

export function referralCodeFromUrl(url: string) {
  const path = url.match(
    /^(?:https:\/\/site\.anticlock\.online\/|anticlock:\/\/)r\/([^/?#]+)\/?(?:[?#].*)?$/i,
  );
  if (!path) return null;
  try {
    return normalizeReferralCode(decodeURIComponent(path[1]));
  } catch {
    return null;
  }
}

export function displayInviteUrl(url: string) {
  return url.replace(`https://${host}/`, `${host}/`);
}

export function formatCredits(paise: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(paise / 100) ? 0 : 2,
  }).format(paise / 100);
}

export function offerHeadline(offer: ReferralOffer) {
  return `Give ${formatCredits(offer.newUserRewardPaise)}. Get ${formatCredits(
    offer.referrerRewardPaise,
  )}.`;
}
