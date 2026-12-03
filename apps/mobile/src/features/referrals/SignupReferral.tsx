import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  getReferralCampaign,
  validateReferralCode,
  type ReferralVerification,
} from './api';
import { usePendingReferralCode } from './incomingReferral';
import { formatCredits, normalizeReferralCode } from './referralCode';

export function useSignupReferral() {
  const pendingCode = usePendingReferralCode();
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const code = edited ?? pendingCode;
  useEffect(() => {
    const controller = new AbortController();
    void getReferralCampaign(controller.signal).then(
      result => {
        if (!controller.signal.aborted)
          setCampaignOpen(Boolean(result.enabled && result.offer));
      },
      () => {},
    );
    return () => controller.abort();
  }, []);
  return {
    code,
    setCode: setEdited,
    visible: campaignOpen || Boolean(pendingCode),
  };
}

export function SignupReferralField({
  code,
  onChange,
  disabled,
}: {
  code: string;
  onChange: (code: string) => void;
  disabled: boolean;
}) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [checking, setChecking] = useState(false);
  const currentRequest = useRef<AbortController | null>(null);
  const showField = expanded || Boolean(code);

  useEffect(() => {
    setFeedback('');
    setChecking(false);
    return () => currentRequest.current?.abort();
  }, [code]);

  async function checkCode() {
    const normalized = normalizeReferralCode(code);
    if (!normalized) {
      setFeedback('Enter a valid referral code. You can continue without one.');
      return;
    }
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    setChecking(true);
    setFeedback('');
    try {
      const result = await validateReferralCode(normalized, controller.signal);
      if (controller.signal.aborted) return;
      setFeedback(
        result.enabled && result.valid
          ? 'Code found. We’ll confirm your eligibility after phone verification.'
          : 'This code is unavailable. You can continue without it.',
      );
    } catch {
      if (!controller.signal.aborted) {
        setFeedback(
          'Could not check the code. You can continue to phone verification.',
        );
      }
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showField, disabled }}
        accessibilityLabel="Have a referral code?"
        disabled={disabled}
        onPress={() => {
          if (showField && code) onChange('');
          setExpanded(!showField);
        }}
        style={({ pressed }) => [styles.tap, { opacity: pressed ? 0.65 : 1 }]}
      >
        <Text style={[theme.typography.bodyBold, { color: '#193CCC' }]}>
          Have a referral code?
        </Text>
      </Pressable>
      {showField ? (
        <>
          <Text style={[theme.typography.bodySmall, { color: '#4A4860' }]}>
            Referral code (optional)
          </Text>
          <TextInput
            accessibilityLabel="Referral code"
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!disabled}
            maxLength={16}
            onChangeText={value => onChange(value.toUpperCase())}
            placeholder="Enter code"
            placeholderTextColor="#686579"
            value={code}
            style={[theme.typography.body, styles.input]}
          />
          {code.trim() ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Check referral code"
              disabled={disabled || checking}
              accessibilityState={{
                disabled: disabled || checking,
                busy: checking,
              }}
              onPress={() => void checkCode()}
              style={({ pressed }) => [
                styles.tap,
                { opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Text style={[theme.typography.bodyBold, { color: '#193CCC' }]}>
                {checking ? 'Checking code…' : 'Check code'}
              </Text>
            </Pressable>
          ) : null}
          {feedback ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[theme.typography.bodySmall, { color: '#4A4860' }]}
            >
              {feedback}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

export function showReferralVerification(result: ReferralVerification) {
  if (result.status === 'accepted') {
    Alert.alert(
      'Referral accepted',
      result.offer
        ? `You’ll earn ${formatCredits(
            result.offer.newUserRewardPaise,
          )} in Knock Credits after your first eligible paid booking. See My Rewards to track progress.`
        : 'Complete your first eligible paid booking to earn Knock Credits. See My Rewards to track progress.',
    );
    return;
  }
  const message =
    result.status === 'ineligible'
      ? 'This invite is only available to eligible new Knock accounts.'
      : 'This referral code could not be applied.';
  Alert.alert('Referral unavailable', message);
}

const styles = StyleSheet.create({
  box: { gap: 4, alignItems: 'stretch' },
  tap: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 48 },
  input: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CDCBE1',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#191631',
    backgroundColor: '#FAF9FF',
  },
});
