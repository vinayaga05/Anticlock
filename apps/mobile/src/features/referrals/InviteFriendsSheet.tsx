import { track } from '@/shared/analytics';
import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Ellipsis,
  Gift,
  Link,
  MessageCircle,
  Users,
  X,
} from 'lucide-react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { recordReferralShare, type ReferralOffer } from './api';
import { referralBridge } from './incomingReferral';
import { displayInviteUrl, formatCredits } from './referralCode';
import { useReferralColors } from './referralColors';

export type Invite = { code: string; url: string; offer: ReferralOffer };

export function inviteMessage({ code, url, offer }: Invite) {
  return `Join me on Knock. You’ll get ${formatCredits(
    offer.newUserRewardPaise,
  )} in Knock Credits after your first eligible paid booking, and I’ll get ${formatCredits(
    offer.referrerRewardPaise,
  )}. Install Knock with this link or enter my code ${code} during signup. Terms apply.\n${url}`;
}

function whatsAppUrl(message: string, recipient?: string) {
  const params = recipient ? `phone=${recipient}&` : '';
  return `whatsapp://send?${params}text=${encodeURIComponent(message)}`;
}

function contactNumber(raw: string) {
  const cleaned = raw.trim().replace(/[\s().-]/g, '');
  if (!/^\+?\d{6,15}$/.test(cleaned)) return null;
  return /^\d{10}$/.test(cleaned) ? `+91${cleaned}` : cleaned;
}

export function InviteFriendsSheet({
  invite,
  onClose,
}: {
  invite: Invite;
  onClose: () => void;
}) {
  const theme = useTheme();
  const colors = useReferralColors();
  const { reduceMotion } = useGlassAccessibility();
  const { width, fontScale } = useWindowDimensions();
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const message = inviteMessage(invite);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function openMore() {
    try {
      const result = await Share.share({ message });
      if (Platform.OS === 'ios' && result?.action === Share.sharedAction) {
        track('referral_share', { channel: 'more' });
      }
    } catch {
      setFeedback(
        'Sharing is unavailable. Use Copy link to share your invite.',
      );
    }
  }

  async function openWhatsApp() {
    recordReferralShare('whatsapp');
    try {
      await Linking.openURL(whatsAppUrl(message));
    } catch {
      setFeedback(
        'WhatsApp is unavailable. Choose another app or copy the link.',
      );
      await openMore();
    }
  }

  async function openSms(number: string) {
    const separator = Platform.OS === 'ios' ? '&' : '?';
    try {
      await Linking.openURL(
        `sms:${number}${separator}body=${encodeURIComponent(message)}`,
      );
    } catch {
      setFeedback(
        'Messages is unavailable. Use More or Copy link to share your invite.',
      );
    }
  }

  async function chooseContact() {
    const bridge = referralBridge();
    if (!bridge?.pickPhoneContact) {
      setFeedback(
        'The contact picker is unavailable. Use WhatsApp, More, or Copy link.',
      );
      return;
    }

    const selected = await bridge.pickPhoneContact().catch(() => {
      setFeedback('Could not open Contacts. Use WhatsApp, More, or Copy link.');
      return null;
    });
    if (!selected || !mounted.current) return;
    const number = contactNumber(selected);
    if (!number) {
      setFeedback('Choose a contact with a valid mobile number.');
      return;
    }
    recordReferralShare('contacts');

    Alert.alert(
      'Share with your contact',
      'Choose where to open your invite.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'WhatsApp',
          onPress: () => {
            void Linking.openURL(
              whatsAppUrl(message, number.replace(/^\+/, '')),
            ).catch(() => {
              Alert.alert(
                'WhatsApp unavailable',
                'Open the invite in Messages instead?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Messages', onPress: () => void openSms(number) },
                ],
              );
            });
          },
        },
        { text: 'Messages', onPress: () => void openSms(number) },
      ],
    );
  }

  const choices = [
    {
      label: 'WhatsApp',
      Icon: MessageCircle,
      background: colors.whatsApp,
      foreground: colors.white,
      action: openWhatsApp,
    },
    {
      label: 'Contacts',
      Icon: Users,
      background: colors.contacts,
      foreground: colors.white,
      action: chooseContact,
    },
    {
      label: 'More',
      Icon: Ellipsis,
      background: colors.periwinkle,
      foreground: colors.periwinkleText,
      action: () => {
        recordReferralShare('more');
        return openMore();
      },
    },
    {
      label: 'Copy link',
      Icon: Link,
      background: colors.copyLink,
      foreground: colors.white,
      action: () => {
        Clipboard.setString(invite.url);
        track('referral_share', { channel: 'copy_link' });
        recordReferralShare('copy_link');
        setFeedback('Invite link copied.');
        if (Platform.OS === 'ios')
          AccessibilityInfo.announceForAccessibility('Invite link copied.');
      },
    },
  ];

  const perform = async (action: () => void | Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFeedback('');
    try {
      await action();
    } catch {
      setFeedback('Could not share your invite. Please try again.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal
      transparent
      visible
      statusBarTranslucent
      onRequestClose={onClose}
      animationType={reduceMotion ? 'none' : 'slide'}
    >
      <View style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <SafeAreaView
          edges={['left', 'right', 'bottom']}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} squareBottom />
          <ScrollView contentContainerStyle={styles.body}>
            <View
              accessible={false}
              style={[styles.handle, { backgroundColor: theme.colors.border }]}
            />
            <View style={styles.titleRow}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.largeTitle,
                  styles.title,
                  { color: theme.colors.textPrimary },
                ]}
              >
                Invite friends
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close invite friends"
                onPress={onClose}
                style={({ pressed }) => [
                  styles.close,
                  { opacity: pressed ? 0.55 : 1 },
                ]}
              >
                <GlassBackdrop variant="floating" radius={glassTokens.radius.pill} />
                <X size={22} color={theme.colors.textPrimary} />
              </Pressable>
            </View>
            <View style={styles.actions}>
              {choices.map(
                ({ label, Icon, background, foreground, action }) => (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void perform(action)}
                    style={({ pressed }) => [
                      styles.choice,
                      { width: width < 340 || fontScale > 1.3 ? '50%' : '25%' },
                      { opacity: pressed || busy ? 0.65 : 1 },
                    ]}
                  >
                    <View
                      accessible={false}
                      style={[
                        styles.choiceIcon,
                        { backgroundColor: background },
                      ]}
                    >
                      <Icon size={27} color={foreground} strokeWidth={2.3} />
                    </View>
                    <Text
                      style={[
                        theme.typography.bodyBold,
                        styles.choiceLabel,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                ),
              )}
            </View>
            {feedback ? (
              <Text
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                style={[
                  theme.typography.bodySmall,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {feedback}
              </Text>
            ) : null}
            <View style={styles.preview}>
              <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
              <Gift
                accessible={false}
                size={35}
                color={colors.periwinkleText}
                strokeWidth={2}
              />
              <View style={styles.previewCopy}>
                <Text
                  style={[
                    theme.typography.section,
                    { color: colors.periwinkleText },
                  ]}
                >
                  Join me on Knock
                </Text>
                <Text
                  style={[
                    theme.typography.body,
                    { color: colors.periwinkleText },
                  ]}
                >
                  {displayInviteUrl(invite.url)}
                </Text>
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: colors.periwinkleText },
                  ]}
                >
                  Use code {invite.code}
                </Text>
              </View>
            </View>
            <Text
              style={[
                theme.typography.bodyBold,
                styles.benefit,
                { backgroundColor: colors.green, color: colors.greenText },
              ]}
            >
              Your friend gets {formatCredits(invite.offer.newUserRewardPaise)}{' '}
              in Knock Credits after their first eligible paid booking.
            </Text>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '88%',
  },
  body: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    padding: 16,
    gap: 16,
    paddingTop: 12,
  },
  handle: { height: 5, width: 48, borderRadius: 3, alignSelf: 'center' },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 48,
  },
  title: { flex: 1, textAlign: 'center' },
  close: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  choice: {
    minHeight: 48,
    justifyContent: 'flex-start',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 2,
  },
  choiceIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceLabel: { textAlign: 'center' },
  preview: {
    gap: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewCopy: { flex: 1, gap: 4 },
  benefit: { padding: 16, borderRadius: 16 },
});
