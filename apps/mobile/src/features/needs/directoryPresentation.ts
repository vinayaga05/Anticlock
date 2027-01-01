import {
  directoryRecordLabel,
  type ServiceDirectoryRecord,
} from '@anticlock/contracts';

export function serviceDirectoryCategoryLabel(
  listing: Pick<ServiceDirectoryRecord, 'kind' | 'category' | 'subcategory' | 'details'>,
) {
  const practiceType = listing.kind === 'practice' ? listing.subcategory?.trim() : undefined;
  return practiceType || listing.category?.trim() || directoryRecordLabel(listing.details);
}
