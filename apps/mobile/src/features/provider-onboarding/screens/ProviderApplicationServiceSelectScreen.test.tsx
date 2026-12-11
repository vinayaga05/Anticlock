import React from 'react';
import Renderer from 'react-test-renderer';
import { ScrollView, Text } from 'react-native';
import { PressableScale } from '@/shared/components/PressableScale';
import { Button } from '@/shared/components/Button';
import { SearchBar } from '@/shared/components/SearchBar';
import { ProviderApplicationServiceSelectScreen } from './ProviderApplicationServiceSelectScreen';

const mockNavigate = jest.fn();
const mockSave = jest.fn();
const mockCategoriesQuery = jest.fn();
let mockApplication: any;
const mockCategories = [
  { id: 'entertainment.food', treeId: 'entertainment', name: 'Entertainment food' },
  { id: 'opaque-entertainment-id', treeId: 'entertainment', name: 'Entertainment comedy' },
  { id: 'home.food_delivery', treeId: 'home_services', name: 'Food delivery' },
  { id: 'health.doctors', treeId: 'health', name: 'Doctors' },
];
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { applicationId: 'application' } }),
}));
jest.mock('@/shared/api/providerHooks', () => ({
  useProviderApplicationQuery: () => ({ data: mockApplication }),
  useSetProviderServicesMutation: () => ({ mutateAsync: mockSave, isPending: false }),
}));
jest.mock('@/shared/api/hooks', () => ({ useServiceCategoriesQuery: (...args: any[]) => mockCategoriesQuery(...args) }));
jest.mock('@/shared/api/client', () => ({ ApiError: class extends Error {} }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: any) => children }));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => require('react').createElement(require('react-native').Pressable, props),
}));
jest.mock('@/shared/components/SearchBar', () => ({ SearchBar: () => null }));

let tree: Renderer.ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map(node => node.props.children);
beforeEach(() => {
  jest.clearAllMocks();
  mockApplication = { id: 'application', providerKind: 'business', categoryIds: [], categories: [] };
  mockCategoriesQuery.mockReturnValue({ data: mockCategories });
});
afterEach(() => Renderer.act(() => tree.unmount()));

it('shows services from every group in one list before searching', async () => {
  Renderer.act(() => { tree = Renderer.create(<ProviderApplicationServiceSelectScreen />); });
  const list = tree.root.findAllByType(ScrollView).find(node => node.props.testID === 'primary-service-list')!;
  expect(list.findAllByType(Text).map(node => node.props.children)).toEqual(expect.arrayContaining(['Doctors', 'Food delivery']));
  const foodDelivery = list.findAllByType(PressableScale).find(node =>
    node.props.accessibilityRole === 'radio' && node.findAllByType(Text).some(text => text.props.children === 'Food delivery'),
  );
  Renderer.act(() => foodDelivery!.props.onPress());
  expect(foodDelivery!.props.accessibilityState.checked).toBe(true);
  await Renderer.act(async () => { tree.root.findByType(Button).props.onPress(); });
  expect(mockSave).toHaveBeenCalledWith({ categoryIds: ['home.food_delivery'], useServiceWorkflow: true });
  expect(mockNavigate).toHaveBeenCalledWith('ProviderApplicationForm', { applicationId: 'application' });
});

it('excludes Entertainment from the service list, API search results, and the offline fallback', () => {
  Renderer.act(() => { tree = Renderer.create(<ProviderApplicationServiceSelectScreen />); });
  expect(texts()).not.toContain('Entertainment');
  expect(mockCategoriesQuery.mock.calls[0][1].some((category: any) => category.treeId === 'entertainment')).toBe(false);
  Renderer.act(() => tree.root.findByType(SearchBar).props.onChangeText('Food'));
  expect(texts()).toContain('Food delivery');
  expect(texts()).not.toContain('Entertainment food');
  Renderer.act(() => tree.root.findByType(SearchBar).props.onChangeText('comedy'));
  expect(texts()).not.toContain('Entertainment comedy');
  expect(texts()).toContain('No services match your search.');
});

it.each(['entertainment.food', 'opaque-entertainment-id'])('requires a replacement service for a saved %s draft', categoryId => {
  mockApplication = { ...mockApplication, categoryIds: [categoryId], categories: [] };
  Renderer.act(() => { tree = Renderer.create(<ProviderApplicationServiceSelectScreen />); });
  const button = tree.root.findByType(Button);
  expect(button.props.disabled).toBe(true);
  Renderer.act(() => button.props.onPress());
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(tree.root.findAllByType(PressableScale).some(node => node.props.accessibilityState?.selected
    && node.findAllByType(Text).some(text => text.props.children === 'Entertainment'))).toBe(false);
});
