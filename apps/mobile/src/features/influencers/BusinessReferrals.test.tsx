import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert } from 'react-native';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { BusinessOwnerPicker, InfluencerBusinessesTab, InfluencerBusinessList, KnockBusinessOwnerPicker } from './BusinessReferrals';
import type { BusinessReferral } from './businessReferralApi';

const mockNavigate = jest.fn();
const mockPopTo = jest.fn();
const mockSelectOwner = jest.fn();
const mockDelete = jest.fn().mockResolvedValue(undefined);
const mockRefetch = jest.fn();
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
  useInfluencerBusinesses: () => ({ data: { businesses: mockBusinesses }, refetch: mockRefetch, isLoading: false }),
  useBusinessReferralAction: () => ({ mutateAsync: mockSelectOwner, isPending: false }),
}));
jest.mock('@/shared/api/providerHooks', () => ({ useDeleteProviderApplicationMutation: () => ({ mutateAsync: mockDelete, isPending: false }) }));
jest.mock('@/features/payments/paymentApi', () => ({ useStartPayment: () => mockStartPayment }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn(), useNavigation: () => ({ navigate: mockNavigate, popTo: mockPopTo }) }));
jest.mock('@/shared/api/profileSearch', () => ({ useProfileSearch: () => ({ data: { items: [] } }) }));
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
  mockSelectOwner.mockResolvedValue({ business: mockReferral });
});

test('owner confirmation starts publication checkout immediately and retry reuses the selected owner', async () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<BusinessOwnerPicker businessId={mockReferral.id} />); });
  const picker = tree.root.findByType(KnockBusinessOwnerPicker);
  mockStartPayment.mockRejectedValueOnce(new Error('Temporary connection error'));
  await expect(picker.props.onConfirm({ id: 'owner-1' })).rejects.toThrow('Temporary connection error');
  expect(mockNavigate).not.toHaveBeenCalled();
  await picker.props.onConfirm({ id: 'owner-1' });
  expect(mockSelectOwner).toHaveBeenCalledTimes(1);
  expect(mockStartPayment).toHaveBeenLastCalledWith({ kind: 'business_publication', applicationId: mockReferral.id });
  expect(mockNavigate).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'checkout-1', reviewedPaise: 99_900, autoOpen: true });
  expect(mockPopTo).not.toHaveBeenCalled();
  Renderer.act(() => tree.unmount());
});

test('a business with no required payment returns to its history without creating checkout', async () => {
  mockSelectOwner.mockResolvedValue({ business: { ...mockReferral, paymentStatus: 'not_required' } });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<BusinessOwnerPicker businessId={mockReferral.id} />); });
  await tree.root.findByType(KnockBusinessOwnerPicker).props.onConfirm({ id: 'owner-1' });
  expect(mockStartPayment).not.toHaveBeenCalled();
  expect(mockPopTo).toHaveBeenCalledWith('InfluencerWorkspace', { initialTab: 'Businesses' });
  Renderer.act(() => tree.unmount());
});

test('opens the business list and omits the campaigns shortcut', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<InfluencerBusinessesTab />); });
  const buttons = tree.root.findAllByType(Button);
  expect(buttons.some(button => button.props.title === 'Shop campaigns')).toBe(false);
  Renderer.act(() => buttons.find(button => button.props.title === 'My businesses')!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('InfluencerBusinessList');
  Renderer.act(() => tree.unmount());
});

test('payment draft can be edited, deleted, or paid from the list', async () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<InfluencerBusinessList />); });
  const actions = tree.root.findAllByType(PressableScale);
  Renderer.act(() => actions.find(item => item.props.accessibilityLabel === 'Edit Orbit Cleaning')!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ProviderApplicationForm', { applicationId: 'business-1' });
  const alert = jest.spyOn(Alert, 'alert');
  Renderer.act(() => actions.find(item => item.props.accessibilityLabel === 'Delete Orbit Cleaning')!.props.onPress());
  const confirmation = alert.mock.calls[0]![2]!;
  await Renderer.act(async () => { confirmation.find(button => button.style === 'destructive')!.onPress!(); await Promise.resolve(); });
  expect(mockDelete).toHaveBeenCalledWith('business-1');
  expect(mockRefetch).toHaveBeenCalled();
  const pay = tree.root.findAllByType(Button).find(button => String(button.props.title).startsWith('Pay '));
  Renderer.act(() => { pay!.props.onPress(); });
  await Renderer.act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(mockStartPayment).toHaveBeenCalledWith({ kind: 'business_publication', applicationId: 'business-1' });
  Renderer.act(() => tree.unmount());
  alert.mockRestore();
});

test('assigned business opens the listing and has no draft actions', () => {
  mockBusinesses = [{ ...mockReferral, ownerStatus: 'accepted', paymentStatus: 'verified',
    visibility: 'public', reviewStatus: 'approved', providerId: 'provider-1', canEdit: false }];
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<InfluencerBusinessList />); });
  const actions = tree.root.findAllByType(PressableScale);
  expect(actions.some(item => String(item.props.accessibilityLabel).startsWith('Delete '))).toBe(false);
  Renderer.act(() => actions.find(item => item.props.accessibilityLabel === 'View Orbit Cleaning')!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId: 'provider-1' });
  Renderer.act(() => tree.unmount());
});

test('a newly selected owner leads to plan selection before any charge', async () => {
  mockSelectOwner.mockResolvedValue({ business: { ...mockReferral, paymentAmountPaise: 0 } });
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<BusinessOwnerPicker businessId={mockReferral.id} />); });
  await tree.root.findByType(KnockBusinessOwnerPicker).props.onConfirm({ id: 'owner-1' });
  expect(mockStartPayment).not.toHaveBeenCalled();
  expect(mockNavigate).toHaveBeenCalledWith('BusinessPlans', { applicationId: mockReferral.id, businessName: mockReferral.name });
  Renderer.act(() => tree.unmount());
});
