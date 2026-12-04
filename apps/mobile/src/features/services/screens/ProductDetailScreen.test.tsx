import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Alert, Share, Text, TextInput } from 'react-native';
import type { Product } from '@anticlock/contracts';
import { ProductDetailScreen } from './ProductDetailScreen';
import { ExploreSubmissionDetailScreen } from '@/features/community/screens/ExploreSubmissionDetailScreen';
import { ProductDetailGallery } from '@/features/services/components/ProductDetailGallery';

const productId = '92dbf822-a145-4a20-8f58-60c766903713';
const categoryId = 'b02bbee5-894b-4653-ba59-18194afad0f5';
const imageUrl = 'https://cdn.example.com/product.jpg';
const seededSlug = 'knock-test-sports-water-bottle';
const product: Product = {
  id: productId,
  categoryId,
  slug: seededSlug,
  name: 'Sports Water Bottle',
  description: 'Reusable water bottle.',
  price: 39900,
  compareAtPrice: null,
  inventory: 3,
  images: [
    {
      id: 'b1d58de3-1e61-4d06-aea4-75bffa62377d',
      kind: 'image',
      url: imageUrl,
      sortOrder: 0,
    },
  ],
  status: 'published',
  requestedVisibility: 'public',
  reviewStatus: 'approved',
  reviewVersion: 1,
  viewerHasSaved: false,
  createdAt: '2026-11-10T00:00:00.000Z',
  updatedAt: '2026-11-10T00:00:00.000Z',
};
const mockNavigate = jest.fn();
const mockSave = jest.fn();
const mockAdd = jest.fn();
const mockUseProductQuery = jest.fn();
const mockUseSaveProductMutation = jest.fn();
const mockManage = jest.fn();
let mockProduct: Product;
let tree: Renderer.ReactTestRenderer | undefined;

jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Native: () => ({ shouldCancelWhenOutside: () => ({}) }) },
  GestureDetector: ({ children }: any) => children,
}));
jest.mock('@/shared/components/PinchZoomMedia', () => ({
  PinchZoomMedia: ({ children, overlay }: any) => <>{children}{overlay}</>,
}));
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { productId, itemId: productId, kind: 'product' } }),
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: require('react-native').View,
  SafeAreaView: require('react-native').View,
}));
jest.mock('react-native-video', () => ({
  __esModule: true,
  default: 'native-video',
  ViewType: { TEXTURE: 1 },
}));
jest.mock('lucide-react-native', () => ({ Info: () => null }));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/PressableScale', () => {
  const { Pressable } = require('react-native');
  return {
    PressableScale: (props: React.ComponentProps<typeof Pressable>) => (
      <Pressable {...props} accessibilityRole="button" />
    ),
  };
});
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/features/influencers/ui', () => ({ Disclosure: () => null }));
jest.mock('@/shared/components/AppHeader', () => ({ AppHeader: () => null }));
jest.mock('@/shared/api/exploreHooks', () => ({}));
jest.mock('@/shared/components/EmptyState', () => {
  const { Text: NativeText } = require('react-native');
  return {
    EmptyState: ({ title }: { title: string }) => (
      <NativeText>{title}</NativeText>
    ),
  };
});
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: { id: 'business-1', type: 'provider' } }),
}));
jest.mock('@/shared/store/cartStore', () => ({
  useCartStore: (
    selector: (value: { count: number; addProduct: typeof mockAdd }) => unknown,
  ) => selector({ count: 0, addProduct: mockAdd }),
}));
jest.mock('@/shared/api', () => ({
  useProductQuery: (...args: unknown[]) => mockUseProductQuery(...args),
  useSaveProductMutation: (...args: unknown[]) =>
    mockUseSaveProductMutation(...args),
}));
jest.mock('@/shared/api/shopHooks', () => ({
  useProductQuery: (...args: unknown[]) => mockUseProductQuery(...args),
  useManageUserProductMutation: () => ({ mutate: mockManage, isPending: false }),
  useProductCategoriesQuery: () => ({
    data: [{ id: categoryId, name: 'Sports' }],
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  mockProduct = product;
  mockUseProductQuery.mockImplementation(() => ({
    data: mockProduct,
    isLoading: false,
  }));
  mockUseSaveProductMutation.mockReturnValue({
    mutate: mockSave,
    isPending: false,
  });
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.restoreAllMocks();
});

function render(screen = <ProductDetailScreen />) {
  let renderer!: Renderer.ReactTestRenderer;
  act(() => {
    renderer = Renderer.create(screen);
  });
  tree = renderer;
  const { root } = renderer;
  return {
    text: () =>
      root
        .findAllByType(Text)
        .map(node => [node.props.children].flat().join(''))
        .join(' '),
    button: (label: string) => {
      const button = root.findAll(
        node =>
          typeof node.props.onPress === 'function' &&
          node.props.accessibilityRole === 'button' &&
          (node.props.accessibilityLabel === label ||
            node
              .findAllByType(Text)
              .some(text => text.props.children === label)),
      )[0];
      if (!button) throw new Error(`Could not find ${label} button`);
      return button;
    },
    input: (label: string) => {
      const input = root
        .findAllByType(TextInput)
        .find(node => node.props.accessibilityLabel === label);
      if (!input) throw new Error(`Could not find ${label} input`);
      return input;
    },
  };
}

it('uses the Shop gallery and exact price for an owned product while exposing listing actions', () => {
  mockProduct = { ...product, price: 39950, status: 'draft', reviewStatus: 'changes_requested', reviewReason: 'Add a clearer cover' };
  const listing = render(<ExploreSubmissionDetailScreen />);
  expect(tree?.root.findByType(ProductDetailGallery).props.media).toBe(product.images);
  expect(listing.text()).toContain('₹399.5');
  expect(listing.text()).toContain('Add a clearer cover');
  expect(listing.text()).toContain('3 in stock');
  expect(listing.text()).not.toContain('Add to cart');
  act(() => listing.button('Edit listing').props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('CreateExploreProduct', { itemId: productId });
  act(() => listing.button('Delete listing').props.onPress());
  expect(Alert.alert).toHaveBeenCalledWith('Delete product?', 'This cannot be undone.', expect.any(Array));
});

test('shows sample detail only for the tagged bottle and checks demo pincodes locally', () => {
  mockProduct = {
    ...product,
    name: '[TEST] Sports Water Bottle',
    metadata: { isTestProduct: true },
  };
  const fetch = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected remote request'));
  const screen = render();

  expect(screen.text()).toContain('TEST PRODUCT');
  expect(screen.text()).toContain('Demo listing · No fulfillment');
  expect(screen.text()).toContain('Ratings & reviews');
  expect(screen.text()).toContain('128 ratings · 32 reviews · Sample data');
  expect(screen.text()).toContain('Sample photos');
  expect(screen.text()).toContain('1 bottle');

  act(() => screen.button('Check').props.onPress());
  act(() => screen.input('Pincode').props.onChangeText('000001'));
  act(() => screen.button('Check').props.onPress());
  expect(screen.text()).toContain('Enter a valid 6-digit pincode.');
  act(() => screen.input('Pincode').props.onChangeText('600001'));
  act(() => screen.input('Pincode').props.onSubmitEditing());
  expect(screen.text()).toContain(
    'Delivery unavailable for this test listing.',
  );
  expect(screen.text()).not.toContain('Enter a valid 6-digit pincode.');
  expect(fetch).not.toHaveBeenCalled();

  act(() => screen.button('Buy now').props.onPress());
  expect(mockAdd).toHaveBeenCalledWith(
    productId,
    mockProduct.name,
    399,
    imageUrl,
    true,
  );
  expect(mockNavigate).toHaveBeenCalledWith('Checkout');
});

test.each([
  [
    'a normal product using the same slug',
    { metadata: { deliveryMethods: ['pickup'] } },
    false,
  ],
  [
    'a different test product',
    { slug: 'knock-test-yoga-mat', metadata: { isTestProduct: true } },
    true,
  ],
] as const)(
  'keeps the sample reviews and photos off %s',
  (_label, overrides, isTestProduct) => {
    mockProduct = { ...product, ...overrides };
    const screen = render();

    expect(screen.text()).not.toContain('Ratings & reviews');
    expect(screen.text()).not.toContain('Sample photos');
    expect(screen.text()).not.toContain('1 bottle');
    expect(screen.text().includes('Demo listing · No fulfillment')).toBe(
      isTestProduct,
    );
  },
);

test('uses active-profile save, the product share route and the existing cart and checkout', async () => {
  mockProduct = { ...product, viewerHasSaved: true };
  const screen = render();

  const savedButton = screen.button('Remove product from saved');
  expect(savedButton.props.accessibilityState.selected).toBe(true);
  expect(savedButton.findAllByProps({ testID: 'icon-bookmark' }).length).toBeGreaterThan(0);
  act(() => savedButton.props.onPress());
  expect(mockUseProductQuery).toHaveBeenCalledWith(productId, {
    id: 'business-1',
    type: 'business',
  });
  expect(mockUseSaveProductMutation).toHaveBeenCalledWith({
    id: 'business-1',
    type: 'business',
  });
  expect(mockSave).toHaveBeenCalledWith(
    { id: productId, saved: false },
    expect.objectContaining({ onError: expect.any(Function) }),
  );
  await act(async () => {
    screen.button('Share product').props.onPress();
    const actions = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
    actions?.find(action => action.text === 'Share externally')?.onPress?.();
  });
  expect(Share.share).toHaveBeenCalledWith({
    title: product.name,
    message: `${product.name}\nhttps://anticlock.online/product/${productId}`,
  });
  act(() => {
    screen.button('Share product').props.onPress();
    const actions = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
    actions?.find(action => action.text === 'Send through Knock')?.onPress?.();
  });
  expect(mockNavigate).toHaveBeenCalledWith('Inbox', {
    sharePayload: { kind: 'knock', item: { kind: 'product', id: productId } },
  });
  mockNavigate.mockClear();

  act(() => screen.button('Add to cart').props.onPress());
  expect(mockAdd).toHaveBeenCalledWith(
    productId,
    product.name,
    399,
    imageUrl,
    false,
  );
  expect(mockNavigate).not.toHaveBeenCalled();
  act(() => screen.button('Buy now').props.onPress());
  expect(mockAdd).toHaveBeenCalledTimes(2);
  expect(mockNavigate).toHaveBeenCalledWith('Checkout');
});

test.each([
  ['out of stock', { inventory: 0 }],
  ['pending review', { reviewStatus: 'pending_review' }],
  ['unpublished', { status: 'draft' }],
] as const)('disables purchases for %s listings', (_label, overrides) => {
  mockProduct = { ...product, ...overrides };
  const screen = render();

  for (const label of ['Add to cart', 'Buy now']) {
    const button = screen.button(label);
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState.disabled).toBe(true);
    act(() => button.props.onPress());
  }
  expect(mockAdd).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('hides cached product and purchase actions when a refresh fails', () => {
  mockUseProductQuery.mockReturnValue({
    data: product,
    error: new Error('Product unavailable'),
    isLoading: false,
  });
  const screen = render();

  expect(screen.text()).toContain('Error loading product');
  expect(screen.text()).not.toContain(product.name);
  expect(screen.text()).not.toContain('Add to cart');
  expect(screen.text()).not.toContain('Buy now');
});
