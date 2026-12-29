import React from 'react';
import { View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useLocalDirectory } from '@/shared/api/localDirectory';
import { Button } from '@/shared/components/Button';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { DirectoryDoctorCard } from './DirectoryDoctorCard';
import { doctorQuery, withDoctorWard } from '../doctorSearch';

export function useDoctorPreview(query: string, enabled: boolean) {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const q = doctorQuery(query);
  const active = Boolean(q) && enabled;
  const result = useLocalDirectory({ kind: 'practice', q }, active);
  const page = active ? result.data?.pages[0]?.data ?? [] : [];
  const rows = page.slice(0, 3).map(entry => {
    const listing = withDoctorWard(entry);
    return {
      listing,
      id: listing.id,
      name: listing.name,
      detail: `Unverified · ${listing.district}`,
      open: () => navigation.navigate('DirectoryDoctorProfile', { listing }),
    };
  });
  const more = page.length > rows.length || (active && result.hasNextPage);
  const preview = rows.length ? (
    <View style={{ gap: 10 }}>
      <SectionHeader title="Doctors" />
      {rows.map(row => (
        <DirectoryDoctorCard
          key={row.id}
          listing={row.listing}
          onPress={row.open}
        />
      ))}
      <Button
        title={more ? 'See all matching doctors' : 'Filter doctors by location'}
        variant="secondary"
        onPress={() =>
          navigation.navigate('ServiceCategory', {
            treeId: 'health',
            categoryId: 'health.doctors',
            q: query,
          })
        }
      />
    </View>
  ) : null;
  return {
    rows,
    more,
    preview,
    loading: active && result.isPending,
    error: active && result.isError,
    retry: result.refetch,
  };
}
