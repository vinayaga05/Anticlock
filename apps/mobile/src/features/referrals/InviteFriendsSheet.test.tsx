import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Linking, Share, Text } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  InviteFriendsSheet,
  inviteMessage,
  type Invite,
} from './InviteFriendsSheet';
import { referralBridge } from './incomingReferral';
import { recordReferralShare } from './api';

jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('./api', () => ({ recordReferralShare: jest.fn() }));
jest.mock('./incomingReferral', () => ({ referralBridge: jest.fn() }));
jest.mock('lucide-react-native', () => ({
  Ellipsis: 'Ellipsis',
  Gift: 'Gift',
  Link: 'Link',
  MessageCircle: 'MessageCircle',
  Users: 'Users',
  X: 'X',
}));

const invite: Invite = {
  code: 'KNOCK7F',
  url: 'https://site.anticlock.online/r/KNOCK7F',
  offer: {
    referrerRewardPaise: 5000,
    newUserRewardPaise: 2500,
    minimumPaidPaise: 10000,
    qualificationDays: 30,
    creditExpiryDays: 90,
    refundHoldHours: 24,
    eligibleCategoryIds: [],
    startsAt: '2026-11-30T00:00:00.000Z',
    endsAt: null,
  },
};
const getBridge = jest.mocked(referralBridge);
const shareAction = jest.spyOn(Share, 'share');
const openUrl = jest.spyOn(Linking, 'openURL');
const showAlert = jest.spyOn(Alert, 'alert');
let renderer: Renderer.ReactTestRenderer;

beforeEach(async () => {
  jest.clearAllMocks();
  getBridge.mockReturnValue(undefined);
  shareAction.mockResolvedValue({ action: Share.dismissedAction });
  openUrl.mockResolvedValue(undefined);
  showAlert.mockImplementation(() => {});
  await Renderer.act(async () => {
    renderer = Renderer.create(
      <InviteFriendsSheet invite={invite} onClose={jest.fn()} />,
    );
  });
});

afterEach(() => Renderer.act(() => renderer.unmount()));

async function press(label: string) {
  const action = renderer.root.findAll(
    node => node.props.accessibilityLabel === label && !!node.props.onPress,
  )[0];
  await Renderer.act(async () => action.props.onPress());
}

test('shares the same link and code through WhatsApp and the native share sheet', async () => {
  const message = inviteMessage(invite);
  await press('WhatsApp');
  expect(openUrl).toHaveBeenCalledWith(
    `whatsapp://send?text=${encodeURIComponent(message)}`,
  );
  await press('More');
  expect(shareAction).toHaveBeenCalledWith({ message });
  expect(Clipboard.setString).not.toHaveBeenCalled();
  expect(recordReferralShare).toHaveBeenNthCalledWith(1, 'whatsapp');
  expect(recordReferralShare).toHaveBeenNthCalledWith(2, 'more');
  expect(message).toContain(invite.code);
  expect(message).toContain(invite.url);
});

test('uses native sharing if WhatsApp is missing and can still copy the exact link', async () => {
  openUrl.mockRejectedValueOnce(new Error('Unavailable'));
  await press('WhatsApp');
  expect(shareAction).toHaveBeenCalledWith({ message: inviteMessage(invite) });
  expect(recordReferralShare).toHaveBeenCalledTimes(1);
  await press('Copy link');
  expect(Clipboard.setString).toHaveBeenCalledWith(invite.url);
  expect(recordReferralShare).toHaveBeenLastCalledWith('copy_link');
  expect(
    renderer.root
      .findAllByType(Text)
      .some(node => node.props.children === 'Invite link copied.'),
  ).toBe(true);
});

test('contact selection requires a channel choice and keeps the number out of analytics', async () => {
  getBridge.mockReturnValue({
    pickPhoneContact: jest.fn().mockResolvedValue('98765 43210'),
  });
  await press('Contacts');
  expect(recordReferralShare).toHaveBeenCalledWith('contacts');
  expect(openUrl).not.toHaveBeenCalled();
  const buttons = showAlert.mock.calls[0][2];
  await Renderer.act(async () =>
    buttons?.find(button => button.text === 'Messages')?.onPress?.(),
  );
  expect(openUrl).toHaveBeenCalledWith(
    expect.stringMatching(/^sms:\+919876543210[&?]body=/),
  );
  expect(decodeURIComponent(openUrl.mock.calls[0][0])).toContain(invite.url);
});

test('canceling the contact picker leaves share actions available', async () => {
  getBridge.mockReturnValue({
    pickPhoneContact: jest.fn().mockResolvedValue(null),
  });
  await press('Contacts');
  expect(recordReferralShare).not.toHaveBeenCalled();
  expect(showAlert).not.toHaveBeenCalled();
  await press('Copy link');
  expect(Clipboard.setString).toHaveBeenCalledWith(invite.url);
});
