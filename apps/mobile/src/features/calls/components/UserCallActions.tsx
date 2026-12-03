import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { IconButton } from '@/shared/components/IconButton';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType, type PublisherProfileType } from '@/shared/publishing/publisherSelection';

type CallMode = 'audio' | 'video';

type Props = {
  name: string;
  profileId?: string;
  profileType?: PublisherProfileType;
  avatarUrl?: string | null;
  showVideo?: boolean;
  viewerProfile?: { id: string; type: PublisherProfileType };
};

/** Call controls for an open direct conversation. */
export function UserCallActions({ name, profileId, profileType, avatarUrl, showVideo = true, viewerProfile }: Props) {
  const navigation = useNavigation<any>();
  const { active } = useActiveProfile();
  const viewer = viewerProfile ?? (active ? { id: active.id, type: identityProfileType(active) } : null);
  const disabled = !profileId || !profileType || !viewer;

  const start = (mode: CallMode) => {
    if (disabled) return;
    navigation.navigate('Call', {
      mode,
      name,
      avatarUrl: avatarUrl ?? null,
      targetProfile: { id: profileId, type: profileType },
      viewerProfile: viewer,
    });
  };

  return (
    <View style={styles.row}>
      <IconButton
        name="phone"
        accessibilityLabel={`Audio call ${name}`}
        disabled={disabled}
        onPress={() => start('audio')}
      />
      {showVideo ? <IconButton
        name="video"
        accessibilityLabel={`Video call ${name}`}
        disabled={disabled}
        onPress={() => start('video')}
      /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
