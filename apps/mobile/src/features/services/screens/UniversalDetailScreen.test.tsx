jest.mock('@tanstack/react-query',()=>({useQuery:()=>({}),useQueryClient:()=>({})}));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { useMarketplaceProviderQuery } from '@/shared/api/marketplaceHooks';
import { UniversalDetailScreen } from './UniversalDetailScreen';

const mockNavigate = jest.fn();
const mockAddToCart = jest.fn();
let mockCategoryId = '';
let mockProviderActionType = 'service_request';
let mockGoogleReviews: any;
const providerId = '6a480af4-f63b-4f0b-a4c5-635df8a21c71';
const providerCategoryId = 'service-category-from-api';

jest.mock('react-native-video',()=>({__esModule:true,default:'native-video',ViewType:{TEXTURE:1}}));
jest.mock('@react-navigation/native', () => ({
  useIsFocused:()=>true,
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { entityType: 'provider', entityId: providerId, categoryId: mockCategoryId } }),
}));
jest.mock('@/shared/api/marketplaceHooks', () => ({
  useProviderGooglePhoto:()=>({}),
  useProviderGoogleReviews:()=>({ data: mockGoogleReviews }),
  isMarketplaceProviderId: () => true,
  useMarketplaceProviderQuery: jest.fn(),
}));
jest.mock('@/shared/api/hooks', () => ({ useProfileClipReelsQuery: () => ({ data: [] }) }));
jest.mock('@/shared/api/storyHooks', () => ({ useContentProfileQuery: () => ({ data: { counts: { clips: 0 } } }) }));
jest.mock('@/shared/store/cartStore', () => ({ useCartStore: (select: any) => select({ addProduct: mockAddToCart }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/EmptyState', () => ({ EmptyState: () => null }));
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: any) => children }));
jest.mock('@/features/services/components/ProviderIntroVideoSection', () => ({ ProviderIntroVideoSection: () => null }));
jest.mock('@/features/services/components/PrimaryActionBar', () => ({
  PrimaryActionBar: ({ cta, onPress }: any) => {
    const NativePressable = require('react-native').Pressable;
    return <NativePressable accessibilityLabel={cta.label} onPress={onPress} />;
  },
}));
jest.mock('@/shared/data/services', () => ({
  ...jest.requireActual('@/shared/data/services'),
  getCategory: () => undefined,
  getCourse: () => undefined, getEvent: () => undefined, getProduct: () => undefined,
}));
jest.mock('react-native-reanimated', () => {
  const ReactNativeView = require('react-native').View;
  return {
    __esModule: true, default: { View: ReactNativeView },
    FadeIn: { duration: () => ({}) },
    FadeInDown: { duration: () => ({ delay: () => ({}) }) },
  };
});
jest.mock('react-native-svg', () => {
  const NativeView = require('react-native').View;
  return { __esModule: true, default: NativeView, Defs: NativeView, LinearGradient: NativeView, Rect: NativeView, Stop: NativeView };
});

beforeEach(() => {
  mockNavigate.mockClear(); mockAddToCart.mockClear(); mockCategoryId = ''; mockProviderActionType = 'service_request'; mockGoogleReviews = undefined;
  (useMarketplaceProviderQuery as jest.Mock).mockReset().mockReturnValue({
    data: {
      id: providerId, name: 'Plumber', categoryIds: [providerCategoryId],
      get actionType() { return mockProviderActionType; }, location: { area: '', city: '' },
      reviewCount: 0, verified: false,
    },
    isLoading: false,
  });
});

test('shows live Google ratings separately from the app rating on provider detail', () => {
  mockGoogleReviews = {
    rating: 4.5, userRatingCount: 12, googleMapsUri: 'https://maps.google.com/place/1',
    reviews: [{ rating: 5, text: 'Helpful', published: 'a month ago',
      googleMapsUri: 'https://maps.google.com/review/1',
      author: { name: 'Reviewer', uri: 'https://maps.google.com/contrib/1', photoUri: null } }],
  };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => { renderer = ReactTestRenderer.create(<UniversalDetailScreen />); });
  const output = JSON.stringify(renderer.toJSON());
  expect(output).toContain('Google Maps ratings & reviews');
  expect(output).toContain('"4.5"," ★ · ","12"');
  expect(output).toContain('Helpful');
  ReactTestRenderer.act(() => renderer.unmount());
});

test.each([
  ['', providerCategoryId],
  ['selected-service-category', 'selected-service-category'],
])('provider request resolves route category %s to %s', (routeCategoryId, expectedCategoryId) => {
  mockCategoryId = routeCategoryId;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => { renderer = ReactTestRenderer.create(<UniversalDetailScreen />); });
  expect(useMarketplaceProviderQuery).toHaveBeenCalledWith(providerId);
  const request = renderer.root.findAll(node => node.props.accessibilityLabel === 'Request service' && typeof node.props.onPress === 'function')[0];
  expect(request).toBeDefined();
  ReactTestRenderer.act(() => request!.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ServiceRequest', { categoryId: expectedCategoryId, providerId });
  ReactTestRenderer.act(() => renderer.unmount());
});

test('a retail provider without a selected product opens a real service request without adding to cart', () => {
  mockProviderActionType = 'product_purchase';
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => { renderer = ReactTestRenderer.create(<UniversalDetailScreen />); });
  const request = renderer.root.findAll(node => node.props.accessibilityLabel === 'Request service' && typeof node.props.onPress === 'function')[0];
  expect(request).toBeDefined();
  ReactTestRenderer.act(() => request.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ServiceRequest', { categoryId: providerCategoryId, providerId });
  expect(mockAddToCart).not.toHaveBeenCalled();
  ReactTestRenderer.act(() => renderer.unmount());
});
