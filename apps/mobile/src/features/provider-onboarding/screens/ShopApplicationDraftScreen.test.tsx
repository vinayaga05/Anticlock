import React from 'react';
import Renderer from 'react-test-renderer';
import { TextInput } from 'react-native';
import { ShopApplicationDraftScreen } from './ShopApplicationDraftScreen';
import { ShopApplicationDraftSchema } from '@anticlock/contracts';

const mockRequest = jest.fn(),
  mockSetData = jest.fn(),
  mockInvalidate = jest.fn();
const mockClient = {
  setQueryData: mockSetData,
  invalidateQueries: mockInvalidate,
};
let mockApplication: any;
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { applicationId: 'shop' } }),
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mockClient,
  useMutation: (options: any) => ({
    isPending: false,
    mutateAsync: async (input: unknown) => {
      try {
        const result = await options.mutationFn(input);
        options.onSuccess(result);
        return result;
      } catch (error) {
        options.onError(error);
        throw error;
      }
    },
  }),
}));
jest.mock('@/shared/api/providerHooks', () => ({
  useProviderApplicationQuery: () => ({
    data: mockApplication,
    refetch: jest.fn(),
  }),
}));
jest.mock('@/shared/api/shopHooks', () => ({
  useProductCategoriesQuery: () => ({ data: [] }),
}));
jest.mock('@/shared/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockRequest(...args),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
jest.mock('@/shared/components/ScrollToTop', () => ({
  ScrollView: ({ children }: any) => children,
}));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => require('react').createElement('button', props),
}));
jest.mock('../components/MapLocationField', () => ({
  MapLocationField: (props: any) =>
    require('react').createElement('map-location', props),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockApplication = {
    id: 'shop',
    businessType: 'ECOMMERCE_SELLER',
    status: 'draft',
    revision: 4,
    shopDraft: ShopApplicationDraftSchema.parse({
      identity: { name: 'Saved shop' },
    }),
  };
  mockRequest.mockImplementation(async (_path, options) => ({
    application: {
      ...mockApplication,
      shopDraft: JSON.parse(options.body).draft,
      revision: JSON.parse(options.body).expectedRevision + 1,
    },
  }));
});
async function render() {
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(<ShopApplicationDraftScreen />);
  });
  return tree;
}
test('hydrates the saved draft and saves stage progress with the expected revision', async () => {
  const tree = await render();
  const name = tree.root
    .findAllByType(TextInput)
    .find(input => input.props.accessibilityLabel === 'Shop name')!;
  expect(name.props.value).toBe('Saved shop');
  Renderer.act(() => name.props.onChangeText('Updated shop'));
  await Renderer.act(async () => {
    tree.root.findByProps({ title: 'Save and continue' }).props.onPress();
  });
  const body = JSON.parse(mockRequest.mock.calls[0][1].body);
  expect(body.expectedRevision).toBe(4);
  expect(body.draft.stage).toBe('location');
  expect(body.draft.identity.name).toBe('Updated shop');
  await Renderer.act(async () => {
    tree.root.findByProps({ title: 'Save draft' }).props.onPress();
  });
  expect(JSON.parse(mockRequest.mock.calls[1][1].body).expectedRevision).toBe(
    5,
  );
});
test('a failed save retains entered values and displays the conflict', async () => {
  const tree = await render();
  const name = tree.root
    .findAllByType(TextInput)
    .find(input => input.props.accessibilityLabel === 'Shop name')!;
  Renderer.act(() => name.props.onChangeText('My unsaved shop'));
  mockRequest.mockRejectedValue(
    new Error('This draft changed on another device. Reload before saving.'),
  );
  await Renderer.act(async () => {
    tree.root.findByProps({ title: 'Save draft' }).props.onPress();
  });
  expect(
    tree.root
      .findAllByType(TextInput)
      .find(input => input.props.accessibilityLabel === 'Shop name')!.props
      .value,
  ).toBe('My unsaved shop');
  expect(
    tree.root.findByProps({ accessibilityRole: 'alert' }).props.children,
  ).toContain('changed on another device');
});
test('a service application cannot be edited as a seller', async () => {
  mockApplication.businessType = 'SERVICE_PROVIDER';
  const tree = await render();
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  expect(mockRequest).not.toHaveBeenCalled();
});
