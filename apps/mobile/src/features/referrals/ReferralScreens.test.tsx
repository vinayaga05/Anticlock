import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { MyRewardsScreen } from './ReferralScreens';
import { useRewards } from './api';

jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'member' } }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  'react-native-safe-area-context',
  () => require('@/test/componentMocks').safeAreaModule,
);
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}));
jest.mock('./InviteFriendsSheet', () => ({
  InviteFriendsSheet: 'InviteFriendsSheet',
}));
jest.mock('./api', () => ({ useRewards: jest.fn() }));
jest.mock('lucide-react-native', () => ({
  BookOpen: 'BookOpen',
  CalendarCheck: 'CalendarCheck',
  ChevronRight: 'ChevronRight',
  Coins: 'Coins',
  Copy: 'Copy',
  Gift: 'Gift',
  Mail: 'Mail',
  Send: 'Send',
  Sparkles: 'Sparkles',
  Trophy: 'Trophy',
  UserRoundPlus: 'UserRoundPlus',
  Users: 'Users',
}));

test('separates spendable and pending balances, referral progress, and credit history', () => {
  jest.mocked(useRewards).mockReturnValue({
    data: {
      enabled: true,
      availablePaise: 5000,
      pendingPaise: 2500,
      activity: [
        {
          id: 'pending',
          role: 'referrer',
          status: 'waiting_for_booking',
          amountPaise: 5000,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          qualifiesBy: '2026-12-31T00:00:00.000Z',
          availableAt: null,
        },
        {
          id: 'processing',
          role: 'new_user',
          status: 'processing',
          amountPaise: 2500,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          qualifiesBy: '2026-12-31T00:00:00.000Z',
          availableAt: '2026-12-04T00:00:00.000Z',
        },
      ],
      history: [
        {
          id: 'available',
          kind: 'grant',
          status: 'available',
          amountPaise: 5000,
          remainingPaise: 5000,
          createdAt: '2026-12-02T00:00:00.000Z',
          expiresAt: '2027-03-02T00:00:00.000Z',
        },
        {
          id: 'redemption',
          kind: 'redemption',
          status: 'used',
            amountPaise: -2500,
          remainingPaise: 0,
          createdAt: '2026-12-02T00:00:00.000Z',
          expiresAt: null,
        },
        {
          id: 'reserved',
          kind: 'grant',
          status: 'reserved',
          amountPaise: 2500,
          remainingPaise: 0,
          createdAt: '2026-12-02T00:00:00.000Z',
          expiresAt: null,
        },
      ],
    },
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useRewards>);
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    renderer = Renderer.create(<MyRewardsScreen />);
  });
  const copy = renderer.root
    .findAllByType(Text)
    .map(node => [node.props.children].flat().join(''));
  expect(copy).toEqual(
    expect.arrayContaining([
      '₹50',
      'Available credits',
      '₹25',
      'Pending credits',
      'Referral activity',
      'Waiting for booking',
      'Reward processing',
      'Credit history',
      'Used at checkout · -₹25',
      'Reserved for booking · 2 Dec 2026',
      expect.stringMatching(/^₹50 remaining · Expires 2 Mar 2027$/),
    ]),
  );
  Renderer.act(() => renderer.unmount());
});
