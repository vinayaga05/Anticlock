import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Portal } from 'react-native-teleport';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { pickProfilePhoto, type PickedProfilePhoto } from '@/features/profile/utils/profilePhoto';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { useAuth } from '@/shared/context/AuthProvider';
import { uploadContentMedia } from '@/shared/api/publishingHooks';
import { readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { reversePlace } from '@/features/provider-onboarding/utils/placeSearch';
import {
  useSubmitInfluencerApplication,
  type IdentityDocumentType,
  type InfluencerApplication,
} from './applicationApi';
import { Copy, Field, Notice, Page, Section, errorMessage } from './ui';

export const applicationStatus: Record<InfluencerApplication['status'], string> = {
  pending: 'Waiting for admin approval',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  rejected: 'Application rejected',
  suspended: 'Influencer access suspended',
};

const applicationStatusCopy: Record<InfluencerApplication['status'], string> = {
  pending: 'Once an admin approves your application, you can add businesses for other Knock users.',
  changes_requested: 'An admin requested changes. Edit your application and submit it for review again.',
  approved: 'Your identity is verified and your application is approved.',
  rejected: 'An admin rejected your influencer application.',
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
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const [editingRevision, setEditingRevision] = useState<string>();
  const revision = application?.decidedAt ?? application?.submittedAt;
  const editing = application?.status === 'changes_requested' && editingRevision === revision;
  if (application && !editing) {
    const changesRequested = application.status === 'changes_requested';
    const icon = application.status === 'pending' ? 'clock' : changesRequested ? 'edit' : 'heart-off';
    const accent = application.status === 'rejected' ? colors.error : colors.primary;
    return (
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.statusScreen, { paddingBottom: 24 + insets.bottom }]}>
        <View style={[styles.statusIcon, { backgroundColor: colors.surfaceMuted }]}>
          <AppIcon name={icon} size={44} color={accent} />
        </View>
        <Text accessibilityRole="header" style={[typography.section, styles.centerText, { color: colors.textPrimary }]}>{applicationStatus[application.status]}</Text>
        <AppIcon name="heart" size={20} color={accent} />
        <Text style={[typography.body, styles.centerText, { color: colors.textSecondary }]}>{applicationStatusCopy[application.status]}</Text>
        {application.reason ? <Copy>{application.reason}</Copy> : null}
        {changesRequested ? <Button title="Edit application" onPress={() => setEditingRevision(revision)} /> : null}
        <Button title="Refresh application status" variant="secondary" onPress={refresh} loading={refreshing} />
      </ScrollView>
    );
  }
  return (
    <Page>
      {uploadAvailable ? <ApplicationForm key={revision ?? 'new'} application={application} /> : (
        <Section title="Identity verification unavailable">
          <Copy>Identity verification is required to apply. Check again later to submit your application.</Copy>
          <Button title="Check availability" variant="secondary" onPress={refresh} loading={refreshing} />
        </Section>
      )}
    </Page>
  );
}

function ApplicationForm({ application }: { application: InfluencerApplication | null }) {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const submit = useSubmitInfluencerApplication();
  const [documentType, setDocumentType] = useState<IdentityDocumentType | null>(application?.documentType ?? null);
  const [evidence, setEvidence] = useState<PickedProfilePhoto | null>(null);
  const [photo, setPhoto] = useState<PickedProfilePhoto | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const uploadedPhoto = useRef<{ photo: PickedProfilePhoto; id: string } | null>(null);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [location, setLocation] = useState(application?.location ?? user?.location ?? '');
  const [dateOfBirth, setDateOfBirth] = useState(application?.dateOfBirth ?? '');
  const [showBirthPicker, setShowBirthPicker] = useState(false);
  const [locating, setLocating] = useState(false);
  const locationRequest = useRef(false);
  const submitting = useRef(false);
  const [validationToast, setValidationToast] = useState<{ message: string } | null>(null);
  useEffect(() => {
    if (!validationToast) return;
    AccessibilityInfo.announceForAccessibility(validationToast.message);
    const timer = setTimeout(() => setValidationToast(null), 5000);
    return () => clearTimeout(timer);
  }, [validationToast]);

  const validateDetails = () => {
    const message = !(user?.displayName || application?.legalName)?.trim()
      ? 'Please add your full name in your Knock profile.'
      : !dateOfBirth ? 'Please select your date of birth.'
      : !photo && !application?.photoMediaId ? 'Please take or upload your photo.'
      : !location.trim() ? 'Please enter your location or use current location.'
      : !documentType ? 'Please select Passport or Driving licence.'
      : !evidence ? 'Please upload a redacted photo of your selected ID.' : null;
    if (message) {
      setValidationToast({ message });
      return false;
    }
    setValidationToast(null);
    return true;
  };

  const choosePhoto = async (source: 'camera' | 'library') => {
    setNotice(undefined);
    try {
      const selected = await pickProfilePhoto(source);
      if (selected) setPhoto(selected);
    } catch (error) { setNotice(errorMessage(error)); }
  };

  const birthDate = dateOfBirth ? new Date(`${dateOfBirth}T12:00:00`) : new Date(2000, 0, 1, 12);
  const selectBirthDate = (date: Date) => {
    setDateOfBirth(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`);
  };
  const openBirthPicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: birthDate, mode: 'date', maximumDate: new Date(),
        onValueChange: (_, date) => selectBirthDate(date),
        onError: () => setNotice('Could not open the date picker. Please try again.'),
      });
    } else setShowBirthPicker(true);
  };

  const fetchLocation = async () => {
    if (locationRequest.current || submitting.current) return;
    locationRequest.current = true;
    setLocating(true);
    setNotice(undefined);
    try {
      const place = await reversePlace(await readCurrentPosition());
      const label = [place?.area, place?.city].filter(Boolean).join(', ') || place?.address;
      if (!label || label.length > 80) throw new Error('Enter your city or area manually.');
      setLocation(label);
    } catch {
      setNotice('Could not fetch your location. You can retry or enter your city or area manually.');
    } finally {
      locationRequest.current = false;
      setLocating(false);
    }
  };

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
    if (submitting.current || locationRequest.current || !consent) return;
    if (!validateDetails() || !evidence || !documentType) return;
    const body = new FormData();
    if (dateOfBirth) body.append('dateOfBirth', dateOfBirth);
    body.append('location', location.trim());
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
      if (photo) {
        if (!user) throw new Error('Sign in again to upload your photo.');
        setUploadingPhoto(true);
        if (uploadedPhoto.current?.photo !== photo) {
          const id = await uploadContentMedia(
            { id: user.id, name: user.displayName, avatarUrl: user.avatarUrl ?? null, type: 'user' },
            { ...photo, kind: 'image', localUri: photo.uri }, 'public',
          );
          uploadedPhoto.current = { photo, id };
        }
        body.append('photoMediaId', uploadedPhoto.current.id);
      }
      await submit.mutateAsync(body);
      setEvidence(null);
      setPhoto(null);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      submitting.current = false;
      setUploadingPhoto(false);
      submit.reset();
    }
  };

  const busy = submit.isPending || uploadingPhoto;
  const verificationHelp = 'Choose a passport or driving licence. Upload a redacted JPEG or PNG up to 5 MB. Keep your name, photo, ID type, issuing authority and expiry date visible. Cover all other details, including numbers, address, date of birth, signature and machine-readable codes. Aadhaar submission is unavailable.';
  const consentHelp = 'By allowing identity review, you confirm that you covered the personal details listed in the upload instructions. Authorized Knock reviewers can view your image to verify your identity. Knock deletes it after the review decision or after 30 days, whichever comes first.';
  return (
    <View style={styles.form}>
      {validationToast ? <Portal style={StyleSheet.absoluteFill}>
        <View pointerEvents="none" style={[styles.toastOverlay, { paddingBottom: insets.bottom + 24 }]}>
          <View style={[styles.toast, { backgroundColor: colors.textPrimary }]}>
            <Text accessibilityRole="alert" style={[typography.body, { color: colors.surface }]}>{validationToast.message}</Text>
          </View>
        </View>
      </Portal> : null}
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
      <Button title={dateOfBirth ? `Date of birth: ${birthDate.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Choose date of birth'}
        accessibilityLabel="Choose date of birth" variant="secondary" icon="calendar" disabled={busy} onPress={openBirthPicker} />
      {showBirthPicker ? <>
        <DateTimePicker value={birthDate} mode="date" display="spinner" maximumDate={new Date()}
          disabled={busy} onValueChange={(_, date) => selectBirthDate(date)} />
        <Button title="Done" variant="secondary" disabled={busy} onPress={() => {
          if (!dateOfBirth) selectBirthDate(birthDate);
          setShowBirthPicker(false);
        }} />
      </> : null}
      <Copy strong>Your photo</Copy>
      {photo?.uri || application?.photoUrl ? <Image accessibilityLabel="Your selected photo"
        source={{ uri: photo?.uri || application?.photoUrl || '' }} style={styles.profilePhoto} /> : null}
      <View style={styles.uploadActions}>
        <Button title="Take photo" icon="camera" variant="secondary" disabled={busy} onPress={() => void choosePhoto('camera')} />
        <Button title="Upload photo" icon="image" variant="secondary" disabled={busy} onPress={() => void choosePhoto('library')} />
      </View>
      <Copy>JPG, PNG or WebP · Up to 5 MB</Copy>
      <Field label="Location" value={location} onChangeText={setLocation} placeholder="Enter your city or area"
        maxLength={80} autoCapitalize="words" editable={!busy && !locating} />
      <Button title="Use current location" variant="secondary" icon="location" loading={locating}
        disabled={busy || locating} onPress={() => void fetchLocation()} />
      <Copy>{location.trim() ? 'You can edit your location before submitting.' : 'Enter your city or area, or use your current location.'}</Copy>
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
            accessibilityState={{ checked: consent, disabled: busy || locating }} disabled={busy || locating}
            onPress={() => {
              if (consent) { setConsent(false); return; }
              if (validateDetails()) setConsent(true);
            }} style={styles.consentControl}>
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
          disabled={busy || locating || !location.trim() || !consent || !evidence || !documentType} onPress={() => void send()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  statusScreen: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  statusIcon: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center', maxWidth: 480 },
  toastOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 20 },
  toast: { maxWidth: 480, width: '100%', padding: 16, borderRadius: 12 },
  profilePhoto: { width: 104, height: 104, borderRadius: 52 },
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
