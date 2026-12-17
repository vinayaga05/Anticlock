import React, { useRef, useState } from 'react';
import { Alert, Image, StyleSheet, Text, View } from 'react-native';
import { pickProfilePhoto, type PickedProfilePhoto } from '@/features/profile/utils/profilePhoto';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { useAuth } from '@/shared/context/AuthProvider';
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
      {application ? <Section title={applicationStatus[application.status]}>
        <Copy>{application ? applicationStatusCopy[application.status] : 'Refer businesses to Knock and earn ₹250 for each eligible new listing.'}</Copy>
        {application?.reason ? <Copy>{application.reason}</Copy> : null}
        {application && application.status !== 'changes_requested' ? (
          <Button title="Refresh application status" variant="secondary" onPress={refresh} loading={refreshing} />
        ) : null}
      </Section> : null}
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
  const { user } = useAuth();
  const submit = useSubmitInfluencerApplication();
  const [documentType, setDocumentType] = useState<IdentityDocumentType | null>(application?.documentType ?? null);
  const [evidence, setEvidence] = useState<PickedProfilePhoto | null>(null);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string>();
  const submitting = useRef(false);

  const chooseEvidence = async (source: 'camera' | 'library') => {
    setNotice(undefined);
    try {
      const image = await pickProfilePhoto(source);
      if (!image) return;
      if (image.contentType === 'image/webp') {
        setNotice('Choose a JPEG or PNG image of your redacted ID.');
        return;
      }
      setEvidence(image);
      setConsent(false);
    } catch (error) {
      setNotice(errorMessage(error));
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
  const verificationHelp = 'Choose a passport or driving licence. Upload a redacted JPEG or PNG up to 5 MB. Keep your name, photo, ID type, issuing authority and expiry date visible. Cover all other details, including numbers, address, date of birth, signature and machine-readable codes. Aadhaar submission is unavailable.';
  const consentHelp = 'By allowing identity review, you confirm that you covered the personal details listed in the upload instructions. Authorized Knock reviewers can view your image to verify your identity. Knock deletes it after the review decision or after 30 days, whichever comes first.';
  return (
    <View style={styles.form}>
      <View style={styles.heading}>
        <AppIcon name="user-round" size={28} color={colors.textSecondary} />
        <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>Personal details</Text>
      </View>
      <View style={[styles.profileField, { backgroundColor: colors.surfaceMuted }]}>
        <AppIcon name="user-round" size={24} color={colors.textSecondary} />
        <View style={styles.fieldCopy}>
          <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>Full name</Text>
          <Copy strong>{user?.displayName || application?.legalName || 'Update your name in your Knock profile'}</Copy>
        </View>
      </View>
      <View style={[styles.profileField, { backgroundColor: colors.surfaceMuted }]}>
        <AppIcon name="location" size={24} color={colors.textSecondary} />
        <View style={styles.fieldCopy}>
          <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>Location</Text>
          <Copy strong>{user?.location || application?.location || 'Add your city in your Knock profile'}</Copy>
        </View>
      </View>
      <Copy>Your details are taken from your Knock profile.</Copy>
      <View style={[styles.verification, { borderTopColor: colors.border }]}>
        <View style={styles.heading}>
          <AppIcon name="shield-check" size={28} color={colors.primary} />
          <Text accessibilityRole="header" style={[typography.section, styles.fieldCopy, { color: colors.textPrimary }]}>Identity verification</Text>
          <PressableScale accessibilityLabel="Identity verification instructions" onPress={() => Alert.alert('Prepare your ID', verificationHelp)} style={styles.info}>
            <AppIcon name="info" size={24} color={colors.textSecondary} />
          </PressableScale>
        </View>
        <View accessibilityRole="radiogroup" style={styles.options}>
          {documentOptions.map(option => (
            <PressableScale key={option.value}
              accessibilityLabel={option.label}
              accessibilityRole="radio" accessibilityState={{ checked: documentType === option.value, disabled: busy }}
              style={[styles.option, { backgroundColor: documentType === option.value ? colors.primarySoft : colors.surface,
                borderColor: documentType === option.value ? colors.primary : colors.border }]}
              disabled={busy} onPress={() => {
                if (documentType === option.value) return;
                setDocumentType(option.value);
                setEvidence(null);
                setConsent(false);
                setNotice(undefined);
              }}>
              <View style={styles.checkMark}>{documentType === option.value ? <AppIcon name="check-circle" size={22} color={colors.primary} /> : null}</View>
              <AppIcon name="file-text" size={44} color={documentType === option.value ? colors.primary : colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '700', textAlign: 'center' }]}>{option.label}</Text>
            </PressableScale>
          ))}
        </View>
        <View style={[styles.upload, { borderColor: colors.border }]}>
          {evidence ? <Image accessibilityLabel="Selected identity image" source={{ uri: evidence.uri }} resizeMode="contain" style={styles.preview} /> : <AppIcon name="arrow-up" size={44} color={colors.primary} />}
          <Text style={[typography.section, { color: colors.textPrimary }]}>{evidence ? 'ID image selected' : 'Upload ID'}</Text>
          <View style={styles.uploadActions}>
            <Button accessibilityLabel="Take a photo of your redacted ID" variant="secondary" icon="camera" style={styles.uploadButton} disabled={busy || !documentType} onPress={() => void chooseEvidence('camera')} />
            <Button accessibilityLabel="Choose a redacted ID from photos" variant="secondary" icon="image" style={styles.uploadButton} disabled={busy || !documentType} onPress={() => void chooseEvidence('library')} />
          </View>
          <Copy>JPG / PNG · 5 MB</Copy>
          {!documentType ? <Copy>Select an ID type to upload.</Copy> : null}
        </View>
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>Cover ID numbers, address, date of birth, signature and codes. Keep your name, photo, ID type, issuer and expiry visible.</Text>
        <View style={styles.consent}>
          <PressableScale accessibilityRole="checkbox" accessibilityLabel="Allow identity review"
            accessibilityState={{ checked: consent, disabled: busy || !evidence }} disabled={busy || !evidence}
            onPress={() => setConsent(value => !value)} style={styles.consentControl}>
            <View style={[styles.checkbox, { borderColor: consent ? colors.primary : colors.textSecondary, backgroundColor: consent ? colors.primarySoft : colors.surface }]}>
              {consent ? <AppIcon name="check" size={20} color={colors.primary} /> : null}
            </View>
            <AppIcon name="shield-check" size={22} color={colors.textSecondary} />
            <View style={styles.fieldCopy}><Copy strong>Allow identity review</Copy></View>
          </PressableScale>
          <PressableScale accessibilityLabel="About identity review and deletion" style={styles.info} onPress={() => Alert.alert('Identity review', consentHelp)}>
            <AppIcon name="info" size={24} color={colors.textSecondary} />
          </PressableScale>
        </View>
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>I confirm my ID is redacted and allow authorized Knock reviewers to verify it. The image is deleted after the decision or within 30 days.</Text>
        {notice ? <Notice message={notice} /> : null}
        <Button title={application ? 'Resubmit application' : 'Submit'} loading={busy}
          disabled={busy || !consent || !evidence || !documentType} onPress={() => void send()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16, paddingVertical: 12 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  profileField: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 20, borderRadius: 16 },
  fieldCopy: { flex: 1 },
  verification: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 20, marginTop: 8, gap: 16 },
  info: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  option: { flexGrow: 1, flexBasis: 140, minHeight: 128, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 16, borderWidth: 1.5, borderRadius: 16 },
  checkMark: { position: 'absolute', top: 8, right: 8 },
  upload: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 16, alignItems: 'center', padding: 20, gap: 12 },
  uploadActions: { flexDirection: 'row', gap: 12 },
  uploadButton: { width: 64, minHeight: 48 },
  preview: { width: '100%', height: 176, borderRadius: 12 },
  consent: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 48 },
  consentControl: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  checkbox: { width: 28, height: 28, borderWidth: 2, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
});
