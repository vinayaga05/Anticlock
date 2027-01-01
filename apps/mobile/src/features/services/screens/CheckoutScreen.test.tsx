jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Text, TextInput } from 'react-native';
import { Button } from '@/shared/components/Button';
import { restoreLocationLabel } from '@/shared/location/locationLabel';
import type { CartItem } from '@/shared/store/cartStore';
import { CheckoutScreen } from './CheckoutScreen';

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
}));
jest.mock('@/features/payments/paymentApi', () => ({
  usePaymentAvailability: () => ({ data: { shop: true, shopEnabled: mockPaymentEnabled } }),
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
  mockPaymentEnabled = true;
  mockRemoveTestItems.mockImplementation(() => {
    mockCartItems = mockCartItems.filter(item => !item.isTestProduct);
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockCreateCheckoutKey.mockReturnValue('checkout-1');
  mockStartPayment.mockResolvedValue({ checkoutId: 'payment-1', status: 'pending' });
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

function reviewButton() {
  return tree.root.findAllByType(Button).find(node => node.props.title === 'Review payment');
}

async function reviewPayment() {
  await Renderer.act(async () => { await reviewButton()?.props.onPress(); });
}

test('keeps the delivery street, clears an old PIN and reopens with the selected area', async () => {
  const area = restoreLocationLabel('Puducherry')!;
  const areaButton = () => tree.root.findAllByType(Button).find(node => node.props.title === 'Choose delivery area');
  const picker = () => tree.root.findAll(node => String(node.type) === 'location-picker')[0];
  const field = (placeholder: string) => tree.root.findAllByType(TextInput).find(node => node.props.placeholder === placeholder);

  Renderer.act(() => areaButton()?.props.onPress());
  Renderer.act(() => picker()?.props.onSelect(area));

  expect(field('City *')?.props.value).toBe('Puducherry');
  expect(field('Address Line 1 *')?.props.value).toBe(shippingFields['Address Line 1 *']);
  expect(field('Postal Code *')?.props.value).toBe('');
  await reviewPayment();
  expect(mockStartPayment).not.toHaveBeenCalled();

  Renderer.act(() => areaButton()?.props.onPress());
  expect(picker()?.props.current.id).toBe(area.id);
});

test('previews demo items and enables paid checkout for the remaining cart after removal', async () => {
  const demoItem = { name: 'Demo bottle', price: 399, quantity: 1, productId: 'demo-1', isTestProduct: true };
  mockCartItems = [regularItem, demoItem];
  Renderer.act(() => tree.update(<CheckoutScreen />));

  const copy = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(copy).toContain('Checkout preview');
  expect(copy).toContain('Demo item');
  expect(copy).toContain('Shop product');
  expect(reviewButton()?.props.disabled).toBe(true);
  await reviewPayment();
  expect(mockStartPayment).not.toHaveBeenCalled();

  const remove = tree.root.findAllByType(Button).find(node => node.props.title === 'Remove demo items');
  Renderer.act(() => {
    remove?.props.onPress();
    tree.update(<CheckoutScreen />);
  });
  expect(mockRemoveTestItems).toHaveBeenCalledTimes(1);
  expect(reviewButton()?.props.disabled).toBe(false);
  await reviewPayment();
  expect(mockStartPayment).toHaveBeenCalledWith(expect.objectContaining({
    cart: expect.objectContaining({ items: [{ productId: 'product-1', quantity: 1 }] }),
  }), 'checkout-1');
});

test('blocks paid order creation while the gateway is disabled', async () => {
  mockPaymentEnabled = false;
  Renderer.act(() => tree.update(<CheckoutScreen />));
  const copy = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join('')).join(' ');
  expect(copy).toContain('Shop payments are currently unavailable');
  expect(reviewButton()?.props.disabled).toBe(true);
  await reviewPayment();
  expect(mockStartPayment).not.toHaveBeenCalled();
  expect(mockClearCart).not.toHaveBeenCalled();
});

test('keeps the same key and referral when retrying payment after a network error', async () => {
  mockStartPayment.mockRejectedValueOnce(new Error('Connection lost'));
  await reviewPayment();
  await reviewPayment();

  expect(mockCreateCheckoutKey).toHaveBeenCalledTimes(1);
  expect(mockStartPayment.mock.calls[0]).toEqual(mockStartPayment.mock.calls[1]);
  expect(mockReadReferralTokens).toHaveBeenCalledWith('buyer-1', ['product-1']);
  expect(mockStartPayment.mock.calls[1]?.[0].cart.referralTokens).toEqual(['referral-1']);
  expect(mockClearCart).not.toHaveBeenCalled();
  expect(mockNavigate).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'payment-1', reviewedPaise: 12300, cartSnapshot: 'fixture-cart' });
});

test('checks out a single quote at the agreed price and keeps the existing cart', async () => {
  const quote = { recipientId: 'quote-1', productId: 'quote-product', pricePaise: 40_001, name: 'Local quote' };
  Renderer.act(() => tree.update(<CheckoutScreen route={{ params: { quote } }} />));

  await reviewPayment();

  expect(mockStartPayment).toHaveBeenCalledWith({
    kind: 'shop',
    cart: expect.objectContaining({
      items: [{ productId: 'quote-product', quantity: 1 }],
      quoteRecipientId: 'quote-1',
      quotePricePaise: 40_001,
      referralTokens: [],
    }),
  }, 'checkout-1');
  expect(mockNavigate).toHaveBeenCalledWith('PaymentCheckout', { checkoutId: 'payment-1', reviewedPaise: 47_701 });
  expect(mockClearCart).not.toHaveBeenCalled();
  expect(mockReadReferralTokens).not.toHaveBeenCalled();
});
