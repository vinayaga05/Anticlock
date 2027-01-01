import React from 'react';
import Renderer from 'react-test-renderer';
import { Button } from '@/shared/components/Button';
import { BusinessPlansScreen } from './BusinessPlansScreen';

const mockReplace = jest.fn();
const mockStart = jest.fn();
const mockHistory = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { applicationId: 'app-1', businessName: 'Orbit Cleaning' } }),
  useNavigation: () => ({ replace: mockReplace }),
}));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/features/payments/paymentApi', () => ({
  usePaymentHistory: () => mockHistory(),
  useStartPayment: () => mockStart,
  formatPaise: (amount: number) => '₹' + (amount / 100).toLocaleString('en-IN'),
}));

let tree: Renderer.ReactTestRenderer;
const render = () => Renderer.act(() => { tree = Renderer.create(<BusinessPlansScreen />); });
const pay = () => tree.root.findByType(Button);
const cards = () => tree.root.findAll(node => node.props.accessibilityRole === 'radio' && typeof node.props.onPress === 'function');
beforeEach(() => {
  jest.clearAllMocks();
  mockHistory.mockReturnValue({ data: [], isLoading: false, refetch: jest.fn() });
  mockStart.mockResolvedValue({ checkoutId: 'checkout-1', status: 'pending' });
});
afterEach(() => Renderer.act(() => tree.unmount()));

test.each([
  [0, 'starter', 'Starter', 120000],
  [1, 'professional', 'Professional', 249900],
  [2, 'enterprise', 'Enterprise', 499900],
] as const)('selects just card %i and opens Razorpay for the reviewed price', async (index, planId, label, price) => {
  render();
  expect(pay().props.disabled).toBe(true);
  expect(cards()).toHaveLength(3);
  Renderer.act(() => cards()[(index + 1) % 3].props.onPress());
  Renderer.act(() => cards()[index].props.onPress());
  expect(cards().filter(card => card.props.accessibilityState.checked)).toEqual([cards()[index]]);
  expect(pay().props.title).toContain(label);
  expect(mockStart).not.toHaveBeenCalled();
  await Renderer.act(async () => { pay().props.onPress(); pay().props.onPress(); });
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(mockStart).toHaveBeenCalledWith({ kind: 'business_publication', applicationId: 'app-1', planId });
  expect(mockReplace).toHaveBeenCalledWith('PaymentCheckout', {
    checkoutId: 'checkout-1', reviewedPaise: price, autoOpen: true,
  });
});

test('returns to an existing payment without creating a second order', () => {
  mockHistory.mockReturnValue({ data: [{
    status: 'pending', businessPlanId: 'professional', checkoutId: 'previous', amountPaise: 249900,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }] });
  render();
  expect(cards().every(card => card.props.disabled)).toBe(true);
  expect(cards()[1].props.accessibilityState.checked).toBe(true);
  Renderer.act(() => pay().props.onPress());
  expect(mockReplace).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'previous' });
  expect(mockStart).not.toHaveBeenCalled();
});
