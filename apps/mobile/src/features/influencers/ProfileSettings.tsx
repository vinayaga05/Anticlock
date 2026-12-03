import { StackActions, useIsFocused, useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useRef, useState } from 'react';
import { Alert, Image } from 'react-native';
import Video from 'react-native-video';
import { pickProfilePhoto, type PickedProfilePhoto } from '@/features/profile/utils/profilePhoto';
import { createVideoUploadFile, pickClipVideo, type PickedClipVideo } from '@/features/reels/media/clipMediaPicker';
import { uploadContentMedia, type PublishingIdentity } from '@/shared/api/publishingHooks';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import type { InfluencerTabParamList, RootStackParamList } from '@/shared/navigation/types';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import {
  useInfluencerAccount, useInfluencerAction, usePayoutSetup, usePublicInfluencer,
  type InfluencerProfile, type PayoutSetup,
} from './api';
import { Copy, Field, Notice, Page, QueryState, Section, errorMessage, influencerStyles, readableStatus } from './ui';

export function useInfluencerMediaOwner(): PublishingIdentity | null {
  const { user } = useAuth();
  return user && user.id !== 'temporary-guest'
    ? { id: user.id, name: user.displayName, avatarUrl: user.avatarUrl ?? null, type: 'user' }
    : null;
}

export function InfluencerProfileForm({ profile, onSaved }: { profile?: InfluencerProfile; onSaved?: () => void }) {
  const focused = useIsFocused();
  const owner = useInfluencerMediaOwner();
  const action = useInfluencerAction();
  const [name, setName] = useState(profile?.displayName ?? owner?.name ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [categories, setCategories] = useState(profile?.categories.join(', ') ?? '');
  const [photo, setPhoto] = useState<PickedProfilePhoto | null>(null);
  const [portfolio, setPortfolio] = useState<PickedClipVideo | null>(null);
  const [removePortfolio, setRemovePortfolio] = useState(false);
  const [busy, setBusy] = useState(false);
  const processing = useRef(false);
  const uploadedPhoto = useRef<{ photo: PickedProfilePhoto; id: string } | undefined>(undefined);
  const uploadedPortfolio = useRef<{ video: PickedClipVideo; id: string } | undefined>(undefined);
  const [notice, setNotice] = useState<string>();

  const choosePhoto = async () => {
    try {
      const selected = await pickProfilePhoto('library');
      if (selected) setPhoto(selected);
    } catch (error) { setNotice(errorMessage(error)); }
  };
  const choosePortfolio = async () => {
    try {
      const selected = await pickClipVideo();
      if (selected) {
        setPortfolio(selected);
        setRemovePortfolio(false);
      }
    } catch (error) { setNotice(errorMessage(error)); }
  };
  const save = async () => {
    if (!owner || processing.current) return;
    const handle = username.trim().replace(/^@/, '').toLowerCase();
    const categoryList = [...new Set(categories.split(',').map(category => category.trim()).filter(Boolean))];
    if (!name.trim() || !handle || !bio.trim() || !categoryList.length || (!photo && !profile?.photoUrl)) {
      setNotice('Add a name, username, photo, bio and at least one promotion category.');
      return;
    }
    if (categoryList.length > 8 || categoryList.some(category => category.length > 30)) {
      setNotice('Use up to eight categories with no more than 30 characters each.');
      return;
    }
    processing.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      if (photo && uploadedPhoto.current?.photo !== photo) {
        const id = await uploadContentMedia(owner, { ...photo, kind: 'image', localUri: photo.uri }, 'public');
        uploadedPhoto.current = { photo, id };
      }
      if (portfolio && uploadedPortfolio.current?.video !== portfolio) {
        const id = await uploadContentMedia(owner, await createVideoUploadFile(portfolio), 'public');
        uploadedPortfolio.current = { video: portfolio, id };
      }
      await action.mutateAsync({
        path: '/me', method: 'PUT',
        data: {
          username: handle, displayName: name.trim(), bio: bio.trim(), categories: categoryList,
          photoMediaId: photo ? uploadedPhoto.current?.id : undefined,
          portfolioMediaId: portfolio ? uploadedPortfolio.current?.id : removePortfolio ? null : undefined,
        },
      });
      setPhoto(null);
      setPortfolio(null);
      setRemovePortfolio(false);
      onSaved?.();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      processing.current = false;
      setBusy(false);
    }
  };
  const photoUrl = photo?.uri ?? profile?.photoUrl;
  const portfolioUrl = removePortfolio ? null : portfolio?.localUri ?? profile?.portfolioVideoUrl;
  return (
    <Section title={profile ? 'Edit public profile' : 'Set up an Influencer profile'}>
      <Field label="Display name" value={name} onChangeText={setName} autoCapitalize="words" maxLength={80} editable={!busy} />
      <Field label="Username" value={username} onChangeText={setUsername} placeholder="@username" autoCapitalize="none" autoCorrect={false} maxLength={31} editable={!busy} />
      {photoUrl ? <Image source={{ uri: photoUrl }} style={influencerStyles.avatar} /> : null}
      <Button title={photoUrl ? 'Change photo' : 'Choose profile photo'} variant="secondary" icon="image" disabled={busy} onPress={() => choosePhoto()} />
      <Field label="Short bio" value={bio} onChangeText={setBio} multiline maxLength={300} editable={!busy} />
      <Field label="Promotion categories" value={categories} onChangeText={setCategories} placeholder="Fitness, Fashion, Tech" maxLength={240} editable={!busy} />
      {portfolioUrl ? <Video source={{ uri: portfolioUrl }} style={influencerStyles.media} controls paused={!focused || busy} /> : null}
      <Button title={portfolioUrl ? 'Change portfolio video' : 'Add portfolio video (optional)'}
        variant="secondary" icon="clapperboard" disabled={busy} onPress={() => choosePortfolio()} />
      {portfolio ? <Button title="Discard selected video" variant="ghost" disabled={busy} onPress={() => setPortfolio(null)} /> : null}
      {!portfolio && profile?.portfolioVideoUrl && !removePortfolio ? <Button title="Remove portfolio video" variant="ghost"
        disabled={busy} onPress={() => setRemovePortfolio(true)} /> : null}
      {removePortfolio ? <Button title="Keep portfolio video" variant="ghost" disabled={busy} onPress={() => setRemovePortfolio(false)} /> : null}
      {notice ? <Notice message={notice} /> : null}
      <Button title={profile ? 'Save profile' : 'Enable Influencer'} loading={busy} disabled={!owner} onPress={() => save()} />
    </Section>
  );
}

export function InfluencerProfileTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const tabs = useNavigation<BottomTabNavigationProp<InfluencerTabParamList>>();
  const { data: account } = useInfluencerAccount();
  const profile = account?.profile;
  const { data: publicInfo } = usePublicInfluencer(profile?.username ?? '');
  if (!profile) return null;
  return (
    <Page>
      <InfluencerProfileForm key={profile.id} profile={profile}
        onSaved={() => Alert.alert('Influencer profile saved')} />
      <Section title="Your public profile">
        <Copy>{publicInfo?.score.status === 'scored' ? `Profile Score ${publicInfo.score.percent}%` : 'New influencer'}</Copy>
        <Copy>{publicInfo?.reviewCount ?? 0} verified seller reviews</Copy>
        <Button title="View public profile" variant="secondary" onPress={() => navigation.navigate('InfluencerPublic', { username: profile.username })} />
      </Section>
      <Button title="Manage promotion videos" onPress={() => tabs.navigate('Knock')} />
    </Page>
  );
}

const payoutSetupLabels: Record<PayoutSetup['status'], string> = {
  not_started: 'Account reference needed',
  pending_verification: 'Verification pending',
  ready: 'Payout account verified',
};

export function InfluencerSettingsTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const openAccountSettings = () => {
    const parent = navigation.getParent();
    if (parent?.getState().routeNames.includes('AccountSettings')) {
      parent.dispatch(StackActions.popToTop());
    } else {
      navigation.navigate('Main', { screen: 'Settings', params: { screen: 'AccountSettings', pop: true } });
    }
  };
  const { identities, setActive } = useActiveProfile();
  const setup = usePayoutSetup();
  const action = useInfluencerAction();
  const [reference, setReference] = useState('');
  const [notice, setNotice] = useState<string>();
  const submittedReference = setup.data?.providerAccountReference;

  async function savePayout() {
    setNotice(undefined);
    try {
      await action.mutateAsync({
        path: '/payout-setup', method: 'PUT',
        data: { providerAccountReference: reference.trim() },
      });
      setReference('');
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Page>
      <Section title="Payout details">
        <QueryState loading={setup.isLoading} error={setup.error} reload={() => setup.refetch()} />
        {setup.data ? (
          <>
            <Copy strong>{payoutSetupLabels[setup.data.status]}</Copy>
            {setup.data.status === 'pending_verification' ? (
              <>
                <Copy>Finance verifies your account reference before payouts can be sent.</Copy>
                <Button title="Refresh verification" variant="ghost" loading={setup.isFetching} onPress={() => setup.refetch()} />
              </>
            ) : null}
            {setup.data.status === 'ready' ? (
              <Copy>Changing the account reference sends it back for verification.</Copy>
            ) : null}
            <Copy>Use the account reference issued during provider payout setup. Keep bank account and card details with your provider.</Copy>
            <Field label="Payout provider account reference" value={reference} onChangeText={setReference}
              autoCapitalize="none" autoCorrect={false} editable={!action.isPending} maxLength={200} />
            {notice ? <Notice message={notice} /> : null}
            <Button title="Submit for verification" disabled={!reference.trim() || reference.trim() === submittedReference}
              loading={action.isPending} onPress={() => savePayout()} />
          </>
        ) : null}
      </Section>
      <Section title="Switch profile">
        <Copy strong>Influencer · Active</Copy>
        {identities.map(identity => (
          <Button
            key={identity.id}
            title={`${identity.name} · ${readableStatus(identityProfileType(identity))}`}
            variant="secondary"
            onPress={() => {
              setActive(identity);
              openAccountSettings();
            }}
          />
        ))}
      </Section>
      <Section title="Notifications and privacy">
        <Copy>Your Influencer profile and published promotions are public.</Copy>
        <Button title="Knock notifications" variant="secondary" onPress={() => navigation.navigate('Notifications')} />
        <Button title="Account privacy" variant="secondary" onPress={() => openAccountSettings()} />
      </Section>
    </Page>
  );
}
