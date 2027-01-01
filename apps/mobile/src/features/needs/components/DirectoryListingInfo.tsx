import React from 'react';
import { Alert, Linking, StyleSheet, Text } from 'react-native';
import type { DirectoryListing } from '@/shared/api/localDirectory';
import { getApiBaseUrl } from '@/shared/api/config';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';

const licenseLinks: Record<string, string> = {
  'ODbL-1.0': 'https://opendatacommons.org/licenses/odbl/1-0/',
  'CDLA-Permissive-2.0': 'https://cdla.dev/permissive-2-0/',
  'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

export function ratingLabel(listing: DirectoryListing) {
  if (listing.rating == null) return null;
  const count = listing.reviewCount;
  const score = `${listing.rating.toFixed(1)} / 5`;
  return count == null
    ? score
    : `${score} (${count} ${count === 1 ? 'review' : 'reviews'})`;
}

function webLink(value: string | null) {
  try {
    const url = new URL(value?.trim() ?? '');
    if (
      url.hostname &&
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
    ) {
      return url;
    }
  } catch {
    // A missing or invalid source is shown without a link.
  }
  return undefined;
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() =>
    Alert.alert('Could not open', 'Please try again.'),
  );
}

type Props = { listing: DirectoryListing };

export function DirectoryContacts({ listing }: Props) {
  const theme = useTheme();
  const numbers = (listing.phone ?? '')
    .split(/[|;]/)
    .map(value => value.trim())
    .filter(Boolean);
  const emails = (listing.email ?? '')
    .split(/[|;]/)
    .map(value => value.trim())
    .filter(Boolean);
  return (
    <>
      {[...new Set(numbers)].map(number => {
        const phone = number.replace(/[^\d+]/g, '');
        return /^\+?\d{6,15}$/.test(phone) ? (
          <DetailLink key={number} label={number} url={`tel:${phone}`} />
        ) : (
          <Text
            selectable
            key={number}
            style={{ color: theme.colors.textPrimary }}
          >
            {number}
          </Text>
        );
      })}
      {[...new Set(emails)].map(email =>
        /^[^\s@?&#|:]+@[^\s@?&#|:]+\.[^\s@?&#|:]+$/.test(email) ? (
          <DetailLink key={email} label={email} url={`mailto:${email}`} />
        ) : (
          <Text
            selectable
            key={email}
            style={{ color: theme.colors.textPrimary }}
          >
            {email}
          </Text>
        ),
      )}
    </>
  );
}

export function DirectoryRating({ listing }: Props) {
  const theme = useTheme();
  const ratingSource = webLink(listing.ratingSourceUrl);
  const rating = ratingLabel(listing);
  if (!rating) return null;
  return (
    <>
      <Text
        style={[theme.typography.body, { color: theme.colors.textPrimary }]}
      >
        {rating}
      </Text>
      {ratingSource ? (
        <DetailLink
          label={
            listing.ratingSourceName ??
            `Rating source (${ratingSource.hostname})`
          }
          url={ratingSource.toString()}
        />
      ) : null}
      {listing.ratingLicense ? (
        <LicenseLink license={listing.ratingLicense} />
      ) : null}
    </>
  );
}

export function DirectorySources({ listing }: Props) {
  const theme = useTheme();
  const source = webLink(listing.sourceUrl);
  const osmCopyright = listing.sourceName.includes('OpenStreetMap')
    ? 'https://www.openstreetmap.org/copyright'
    : null;
  const additionalSources = (listing.sourceLinks ?? [])
    .map(webLink)
    .filter(
      url => url && url.href !== source?.href && url.href !== osmCopyright,
    );
  return (
    <>
      {source ? (
        <DetailLink label={listing.sourceName} url={source.toString()} />
      ) : (
        <Text style={{ color: theme.colors.textSecondary }}>
          {listing.sourceName}
        </Text>
      )}
      {[
        ...new Set(additionalSources.flatMap(url => (url ? [url.href] : []))),
      ].map(url => (
        <DetailLink
          label={
            new URL(url).hostname === 'copyright.gov.in'
              ? 'Copyright Act, Section 52'
              : new URL(url).hostname
          }
          url={url}
          key={url}
        />
      ))}
      {listing.license ? <LicenseLink license={listing.license} /> : null}
      {listing.license === 'ODbL-1.0' && 'serviceCategoryIds' in listing ? (
        <DetailLink
          label="Download the ODbL service directory"
          url={
            'externalKey' in listing &&
            String(listing.externalKey).startsWith('py-needs-osm:')
              ? 'https://admin.anticlock.online/directory-data/py-needs/records.jsonl'
              : 'https://admin.anticlock.online/directory-data/tn-needs/index.html'
          }
        />
      ) : listing.license === 'ODbL-1.0' ? (
        <DetailLink
          label="ODbL listings export"
          url={`${getApiBaseUrl()}/v1/local-directory?license=ODbL-1.0&limit=50&offset=0`}
        />
      ) : null}
      {osmCopyright ? (
        <DetailLink label="© OpenStreetMap contributors" url={osmCopyright} />
      ) : null}
      {listing.sourceName.includes('Overture') ? (
        <DetailLink
          label="Overture Maps attribution"
          url="https://docs.overturemaps.org/attribution/"
        />
      ) : null}
    </>
  );
}

function LicenseLink({ license }: { license: string }) {
  const theme = useTheme();
  const url = Object.hasOwn(licenseLinks, license)
    ? licenseLinks[license]
    : undefined;
  return url ? (
    <DetailLink label={license} url={url} />
  ) : (
    <Text
      style={[
        theme.typography.bodySmall,
        { color: theme.colors.textSecondary },
      ]}
    >
      {license}
    </Text>
  );
}

function DetailLink({ label, url }: { label: string; url: string }) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={label}
      style={styles.detailLink}
      onPress={() => openLink(url)}
    >
      <AppIcon
        name={
          url.startsWith('tel:')
            ? 'phone'
            : url.startsWith('mailto:')
            ? 'send'
            : 'globe'
        }
        size={16}
        color={theme.colors.primary}
      />
      <Text
        style={[
          theme.typography.bodySmall,
          { flex: 1, color: theme.colors.primary, fontWeight: '600' },
        ]}
      >
        {label}
      </Text>
      <AppIcon
        name="chevron-right"
        size={15}
        color={theme.colors.textTertiary}
      />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  detailLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
});
