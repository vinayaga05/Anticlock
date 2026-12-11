import React, { useRef, useState } from 'react';
import { Image, StyleSheet, Switch, Text, View } from 'react-native';
import { pickProfilePhoto, type PickedProfilePhoto } from '@/features/profile/utils/profilePhoto';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  useSubmitInfluencerApplication,
  type IdentityDocumentType,
  type InfluencerApplication,
} from './applicationApi';
import { Copy, Notice, Section, errorMessage } from './ui';

export const applicationStatus: Record<InfluencerApplication['status'], string> = {
  pending: 'Under review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Application declined',
  suspended: 'Influencer access suspended',
};

const applicationStatusCopy: Record<InfluencerApplication['status'], string> = {
  pending: 'We’ll notify you when your application is reviewed.',
  changes_requested: 'Update the application below and send it for review again.',
  approved: 'Your identity is verified and your application is approved.',
  rejected: 'You can continue using your personal profile.',
  suspended: 'You can continue using your personal profile.',
};

const documentOptions: ReadonlyArray<{ value: IdentityDocumentType; label: string }> = [
  { value: 'passport', label: 'Passport' },
  { value: 'driving_licence', label: 'Driving licence' },
];

export function InfluencerApplicationPanel({ application, uploadAvailable, refresh, refreshing }: {
  application: InfluencerApplication | null;
  uploadAvailable: boolean;
  refresh: () => void;
  refreshing: boolean;
}) {
  return (
    <>
      <Section title={application ? applicationStatus[application.status] : 'Become an Influencer'}>
        <Copy>{application ? applicationStatusCopy[application.status] : 'Refer businesses to Knock and earn ₹250 for each eligible new listing.'}</Copy>
        {application?.reason ? <Copy>{application.reason}</Copy> : null}
        {application && application.status !== 'changes_requested' ? (
          <Button title="Refresh application status" variant="secondary" onPress={refresh} loading={refreshing} />
        ) : null}
      </Section>
      {(!application || application.status === 'changes_requested') ? (
        uploadAvailable ? <ApplicationForm key={application?.submittedAt ?? 'new'} application={application} /> : (
          <Section title="Identity verification unavailable">
            <Copy>Identity verification is required to apply. Check again later to submit your application.</Copy>
            <Button title="Check availability" variant="secondary" onPress={refresh} loading={refreshing} />
          </Section>
        )
      ) : null}
    </>
  );
}

function ApplicationForm({ application }: { application: InfluencerApplication | null }) {
  const { colors, typography } = useTheme();
  const submit = useSubmitInfluencerApplication();
  const [documentType, setDocumentType] = useState<IdentityDocumentType | null>(application?.documentType ?? null);
  const [evidence, setEvidence] = useState<PickedProfilePhoto | null>(null);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string>();
  const submitting = useRef(false);

  const chooseEvidence = async () => {
    setNotice(undefined);
    try {
      const image = await pickProfilePhoto('library');
      if (!image) return;
      if (image.contentType === 'image/webp') {
        setNotice('Choose a JPEG or PNG image of your redacted ID.');
        return;
      }
      setEvidence(image);
      setConsent(false);
    } catch {
      setNotice('Choose a JPEG or PNG image of your redacted ID, up to 5 MB.');
    }
  };

  const send = async () => {
    if (submitting.current || !evidence || !documentType || !consent) return;
    const body = new FormData();
    body.append('documentType', documentType);
    body.append('consent', 'true');
    body.append('evidence', {
      uri: evidence.uri,
      type: evidence.contentType,
      name: evidence.contentType === 'image/png' ? 'identity.png' : 'identity.jpg',
    } as unknown as Blob);
    submitting.current = true;
    setNotice(undefined);
    try {
      await submit.mutateAsync(body);
      setEvidence(null);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      submitting.current = false;
      submit.reset();
    }
  };

  const busy = submit.isPending;
  return (
    <>
      <Section title="Identity verification">
        <Copy>Your existing Knock profile details are used for this application.</Copy>
        <Copy>Choose an ID and upload a redacted JPEG or PNG up to 5 MB. Keep your name, photo, ID type, issuing authority and expiry date visible. Cover the remaining details, including numbers, address, date of birth, signature and machine-readable codes.</Copy>
        <Copy>Aadhaar submission is unavailable.</Copy>
        <Copy>Authorized reviewers can view your upload. Knock deletes it after the review decision or after 30 days, whichever comes first.</Copy>
        <View accessibilityRole="radiogroup" style={styles.options}>
          {documentOptions.map(option => (
            <PressableScale key={option.value}
              accessibilityRole="radio" accessibilityState={{ checked: documentType === option.value }}
              style={[styles.option, { backgroundColor: documentType === option.value ? colors.primarySoft : colors.surface,
                borderColor: documentType === option.value ? colors.primary : colors.border }]}
              disabled={busy} onPress={() => {
                if (documentType === option.value) return;
                setDocumentType(option.value);
                setEvidence(null);
                setConsent(false);
                setNotice(undefined);
              }}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>{option.label}</Text>
            </PressableScale>
          ))}
        </View>
        {evidence ? <Image accessibilityLabel="Selected identity image" source={{ uri: evidence.uri }} resizeMode="contain" style={styles.preview} /> : null}
        <Button title={evidence ? 'Replace redacted image' : 'Choose redacted image'} variant="secondary" icon="image"
          disabled={busy || !documentType} onPress={() => void chooseEvidence()} />
        <View style={styles.consent}>
          <View style={styles.consentCopy}>
            <Copy>I’ve covered the personal details listed above and consent to authorized Knock reviewers using this image to verify my identity.</Copy>
          </View>
          <Switch accessibilityLabel="Consent to private identity verification" value={consent} onValueChange={setConsent}
            disabled={busy || !evidence} trackColor={{ true: colors.primaryMuted }} />
        </View>
        {notice ? <Notice message={notice} /> : null}
        <Button title={application ? 'Resubmit application' : 'Submit application'} loading={busy}
          disabled={busy || !consent || !evidence} onPress={() => void send()} />
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1, borderRadius: 12 },
  preview: { width: '100%', height: 176, borderRadius: 12 },
  consent: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 48 },
  consentCopy: { flex: 1 },
});
