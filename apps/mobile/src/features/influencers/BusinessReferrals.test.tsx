import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { InfluencerBusinessesTab } from './BusinessReferrals';
import type { BusinessReferral } from './businessReferralApi';

const mockNavigate = jest.fn();
const mockStartPayment = jest.fn().mockResolvedValue({ checkoutId: 'checkout-1', amountPaise: 99_900 });
const mockReferral: BusinessReferral = {
  id: 'business-1', name: 'Orbit Cleaning', providerId: null, categoryIds: ['cleaning'],
  ownerStatus: 'selected', ownerName: 'Bala Owner', influencerStatus: 'confirmed',
  paymentStatus: 'required', paymentAmountPaise: 99_900, visibility: 'private', reviewStatus: 'draft',
  canEdit: true, canConfirm: false, version: 7, reason: null, invitationExpiresAt: null,
  updatedAt: '2026-12-10T12:00:00Z',
  history: [{ action: 'business_referral.owner_selected_and_details_confirmed', createdAt: '2026-12-10T12:00:00Z', reason: null }],
  details: { description: null, phone: null, email: null, address: null },
};
let mockBusinesses = [mockReferral];

jest.mock('./businessReferralApi', () => ({
  useInfluencerBusinesses: () => ({ data: { businesses: mockBusinesses }, refetch: jest.fn(), isLoading: false }),
  useBusinessReferralAction: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/features/payments/paymentApi', () => ({ useStartPayment: () => mockStartPayment }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn(), useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/shared/api/profileSearch', () => ({}));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'referrer-1' } }) }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => ({ PressableScale: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: React.PropsWithChildren) => children }));

beforeEach(() => {
  mockBusinesses = [mockReferral];
  jest.clearAllMocks();
});

test('keeps a selected business in influencer history until payment and starts its own checkout', async () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<InfluencerBusinessesTab />); });
  const text = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(text()).toContain('Payment needed');
  expect(text()).not.toContain('Owner selected');
  const details = tree.root.findByType(PressableScale);
  expect(details.props.accessibilityState.expanded).toBe(false);
  Renderer.act(() => details.props.onPress());
  expect(details.props.accessibilityState.expanded).toBe(true);
  expect(text()).toContain('Owner selected');
  expect(text()).toContain('History');
  const pay = tree.root.findAllByType(Button).find(button => String(button.props.title).startsWith('Pay '));
  expect(pay?.props.variant).toBeUndefined();
  await Renderer.act(async () => { await pay!.props.onPress(); });
  expect(mockStartPayment).toHaveBeenCalledWith({ kind: 'business_publication', applicationId: mockReferral.id });
  expect(mockNavigate).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'checkout-1', reviewedPaise: 99_900 });
  Renderer.act(() => tree.unmount());
});

test('an assigned business stays in the list with history and a listing action', () => {
  mockBusinesses = [{
    ...mockReferral, ownerStatus: 'accepted', paymentStatus: 'verified',
    visibility: 'public', reviewStatus: 'approved', providerId: 'provider-1', canEdit: false,
  }];
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<InfluencerBusinessesTab />); });
  const buttons = tree.root.findAllByType(Button);
  expect(buttons.some(button => String(button.props.title).startsWith('Pay '))).toBe(false);
  Renderer.act(() => buttons.find(button => button.props.title === 'View listing')!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId: 'provider-1' });
  const details = tree.root.findByType(PressableScale);
  Renderer.act(() => details.props.onPress());
  const content = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(content).toContain('Assigned to owner');
  expect(content).toContain('Publication payment verified');
  expect(content).toContain('History');
  Renderer.act(() => tree.unmount());
});
