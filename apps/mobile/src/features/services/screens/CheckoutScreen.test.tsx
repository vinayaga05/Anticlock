import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Text, TextInput } from 'react-native';
import { Button } from '@/shared/components/Button';
import type { CartItem } from '@/shared/store/cartStore';
import { CheckoutScreen } from './CheckoutScreen';

const mockCreateOrder = jest.fn();
const mockClearCart = jest.fn();
const mockReadReferralTokens = jest.fn();
const mockCreateCheckoutKey = jest.fn();
const mockStartPayment = jest.fn();
const mockNavigate = jest.fn();
let mockPaymentEnabled = false;
const regularItem = { name: 'Shop product', price: 100, quantity: 1, productId: 'product-1' };
let mockCartItems: CartItem[];
const mockRemoveTestItems = jest.fn();

jest.mock('@/shared/api', () => ({
  isApiEnabled: true,
  useCreateOrderMutation: () => ({ mutateAsync: mockCreateOrder, isPending: false }),
}));
jest.mock('@/features/payments/paymentApi', () => ({
  usePaymentAvailability: () => ({ data: { shop: mockPaymentEnabled } }),
  useStartPayment: () => mockStartPayment,
  cartPaymentSignature: () => 'fixture-cart',
}));
jest.mock('@/shared/api/reelAnalytics', () => ({
  createAnalyticsEventId: () => mockCreateCheckoutKey(),
}));
jest.mock('@/features/influencers/referrals', () => ({
  checkoutReferralTokens: (...args: unknown[]) => mockReadReferralTokens(...args),
}));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'buyer-1' } }) }));
jest.mock('@/shared/store/cartStore', () => ({
  useCartStore: () => ({
    count: mockCartItems.length,
    items: mockCartItems,
    clear: mockClearCart,
    getTotal: () => mockCartItems.reduce((sum, item) => sum + item.price * item.quantity, 0),
    removeTestItems: mockRemoveTestItems,
  }),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ replace: jest.fn(), navigate: mockNavigate }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/EmptyState', () => ({ EmptyState: () => null }));

let tree: Renderer.ReactTestRenderer;
const shippingFields = {
  'Full Name *': 'Knock Buyer',
  'Phone *': '9000000000',
  'Address Line 1 *': 'Fixture address',
  'City *': 'Chennai',
  'State *': 'Tamil Nadu',
  'Postal Code *': '600001',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockCartItems = [regularItem];
  mockPaymentEnabled = false;
  mockRemoveTestItems.mockImplementation(() => {
    mockCartItems = mockCartItems.filter(item => !item.isTestProduct);
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockCreateCheckoutKey.mockReturnValue('checkout-1');
  mockReadReferralTokens.mockReturnValue(['referral-1']);
  Renderer.act(() => { tree = Renderer.create(<CheckoutScreen />); });
  Renderer.act(() => {
    for (const field of tree.root.findAllByType(TextInput)) {
      const value = shippingFields[field.props.placeholder as keyof typeof shippingFields];
      if (value) field.props.onChangeText(value);
    }
  });
});

afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

async function createOrder() {
  const button = tree.root.findAllByType(Button).find(node => node.props.title === 'Create order');
  await Renderer.act(async () => {
    await button?.props.onPress();
  });
}

test('previews demo checkout and enables ordering the remaining cart after removal', async () => {
  const demoItem = { name: 'Demo bottle', price: 399, quantity: 1, productId: 'demo-1', isTestProduct: true };
  mockCartItems = [regularItem, demoItem];
  Renderer.act(() => tree.update(<CheckoutScreen />));

  const copy = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(copy).toContain('Checkout preview');
  expect(copy).toContain('Demo item');
  expect(copy).toContain('Shop product');
  expect(tree.root.findAllByType(Button).find(node => node.props.title === 'Create order')?.props.disabled).toBe(true);
  await createOrder();
  expect(mockCreateOrder).not.toHaveBeenCalled();

  const remove = tree.root.findAllByType(Button).find(node => node.props.title === 'Remove demo items');
  Renderer.act(() => {
    remove?.props.onPress();
    tree.update(<CheckoutScreen />);
  });
  expect(mockRemoveTestItems).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType(Button).find(node => node.props.title === 'Create order')?.props.disabled).toBe(false);
  mockCreateOrder.mockResolvedValueOnce({ orderNumber: 'K-102', paymentStatus: 'pending' });
  await createOrder();
  expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [{ productId: 'product-1', quantity: 1 }],
  }));
});

test('creates an unpaid attributed order and explains that payment confirmation is separate', async () => {
  mockCreateOrder.mockResolvedValueOnce({ orderNumber: 'K-100', paymentStatus: 'pending' });
  const copy = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(copy).toContain('Knock Shop saves an unpaid order.');

  await createOrder();

  expect(mockReadReferralTokens).toHaveBeenCalledWith('buyer-1', ['product-1']);
  expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [{ productId: 'product-1', quantity: 1 }],
    idempotencyKey: 'checkout-1',
    referralTokens: ['referral-1'],
  }));
  expect(Alert.alert).toHaveBeenCalledWith('Order created',
    'Order K-100 is awaiting payment confirmation. You can track it in My Orders.', expect.any(Array));
});

test('keeps the same key and referral when retrying an order after a network error', async () => {
  mockCreateOrder.mockRejectedValueOnce(new Error('Connection lost'));
  mockCreateOrder.mockResolvedValueOnce({ orderNumber: 'K-101', paymentStatus: 'paid' });

  await createOrder();
  await createOrder();

  expect(mockCreateCheckoutKey).toHaveBeenCalledTimes(1);
  expect(mockCreateOrder.mock.calls[0]).toEqual(mockCreateOrder.mock.calls[1]);
  expect(mockClearCart).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenLastCalledWith('Order created', 'Track order K-101 under My Orders.', expect.any(Array));
});

test('reviews a Razorpay checkout without placing an unpaid order or clearing the cart', async () => {
  mockPaymentEnabled = true;
  mockStartPayment.mockResolvedValueOnce({ checkoutId: 'payment-1', status: 'pending' });
  Renderer.act(() => tree.update(<CheckoutScreen />));
  const button = tree.root.findAllByType(Button).find(node => node.props.title === 'Review payment');
  expect(button).toBeDefined();
  await Renderer.act(async () => { await button?.props.onPress(); });
  expect(mockCreateOrder).not.toHaveBeenCalled();
  expect(mockClearCart).not.toHaveBeenCalled();
  expect(mockStartPayment).toHaveBeenCalledWith(expect.objectContaining({ kind: 'shop' }), 'checkout-1');
  expect(mockNavigate).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'payment-1', reviewedPaise: 12300, cartSnapshot: 'fixture-cart' });
});
