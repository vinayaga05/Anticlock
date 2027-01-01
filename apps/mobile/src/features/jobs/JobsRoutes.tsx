import React from 'react';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '@/shared/navigation/types';
import { JobsScreen } from './screens/JobsScreen';
import { JobsExplorerScreen } from './screens/JobsExplorerScreen';

type JobsNavigation = NativeStackNavigationProp<RootStackParamList>;

export function JobsEntryRoute({
  params,
}: {
  params: RootStackParamList['ServiceCategory'];
}) {
  const navigation = useNavigation<JobsNavigation>();

  return (
    <JobsScreen
      initialQuery={params.q}
      initialLocation={params.areaLabel}
      onBack={() => {
        if (navigation.canGoBack()) navigation.goBack();
        else navigation.navigate('Main', { screen: 'Needs' });
      }}
      onExplore={() => navigation.navigate('JobsExplorer')}
      onApplications={() => navigation.navigate('JobApplications')}
      onJob={job => navigation.navigate('JobDetails', { job })}
      onDirectory={() =>
        navigation.push('ServiceCategory', {
          ...params,
          showRecruitmentDirectory: true,
        })
      }
    />
  );
}

export function JobsExplorerRoute() {
  const navigation = useNavigation<JobsNavigation>();
  const active = useIsFocused();

  return (
    <JobsExplorerScreen
      active={active}
      onBack={navigation.goBack}
      onSearch={navigation.goBack}
      onApplications={() => navigation.navigate('JobApplications')}
      onProfile={() => navigation.navigate('EditProfile')}
    />
  );
}
