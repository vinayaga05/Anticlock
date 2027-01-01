import type { DirectoryListing } from '@/shared/api/localDirectory';
import { businessInitials } from '@/features/business-profile/businessProfileModel';

export function doctorPresentation(listing: DirectoryListing) {
  const gazette = listing.sourceName === 'Tamil Nadu Government Gazette';
  // These records have a combined "TNMC 123456 · qualification" field.
  // Keep the complete wording for details, even if the format changes.
  const record =
    listing.subcategory?.match(/^(TNMC \d+)\s*·\s*(.+)$/);
  const registration = record ? record[1] : undefined;
  const qualification = record ? record[2] : listing.subcategory;
  const name =
    record && listing.name === listing.name.toUpperCase()
      ? listing.name.replace(
          /[A-Z][a-zA-Z]+/g,
          word => word[0] + word.slice(1).toLowerCase(),
        )
      : listing.name;
  const initials = businessInitials(name.replace(/^dr\.?\s+/i, ''));
  const specialty = listing.subcategory
    ?.replace(/_/g, ' ')
    .replace(/^./, c => c.toUpperCase());
  const subtitle = record
    ? [
        registration ?? 'Gazette registration',
        /^M\.B\.B\.S\./i.test(qualification ?? '') ? 'MBBS' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : gazette
    ? 'Gazette registration'
    : specialty || 'Doctor';
  const district =
    listing.district === 'Not specified' ? null : listing.district;
  const location = gazette
    ? district
      ? `Registered district: ${district}`
      : 'Registered district not specified'
    : [
        ...new Set(
          [listing.searchArea, listing.localBody, district].filter(Boolean),
        ),
      ].join(', ');

  return {
    name,
    initials,
    gazette,
    qualification,
    subtitle,
    location,
  };
}
