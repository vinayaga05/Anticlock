import React from 'react';
import Renderer from 'react-test-renderer';
import { ProviderApplicationStartScreen } from './ProviderApplicationStartScreen';

const mockCreate = jest.fn(),
  mockReplace = jest.fn(),
  mockRequest = jest.fn();
const mockNavigation = { replace: mockReplace };
let mockParams: any;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockParams }),
}));
jest.mock('@/shared/api/providerHooks', () => ({
  useCreateProviderApplicationMutation: () => ({ mutateAsync: mockCreate }),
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
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));

async function render() {
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(<ProviderApplicationStartScreen />);
  });
  Renderer.act(() => tree.unmount());
}
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockRequest.mockResolvedValue({ version: 1, businessTypes: ['SERVICE_PROVIDER', 'ECOMMERCE_SELLER'] });
  mockCreate.mockResolvedValue({
    id: 'new-business',
    status: 'draft',
    businessType: 'SERVICE_PROVIDER',
    categoryIds: [],
  });
});
test('an entry without a type opens the choice before creating anything', async () => {
  await render();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockReplace).toHaveBeenCalledWith('ProviderApplicationIntro');
});
test('the service choice requests resume and retains service selection', async () => {
  mockParams = { businessType: 'SERVICE_PROVIDER', resumeExisting: true };
  await render();
  expect(mockCreate).toHaveBeenCalledWith(mockParams);
  expect(mockReplace).toHaveBeenCalledWith('ProviderApplicationServices', {
    applicationId: 'new-business',
  });
});
test('the seller choice opens its own draft editor', async () => {
  mockParams = { businessType: 'ECOMMERCE_SELLER', resumeExisting: true };
  mockCreate.mockResolvedValue({
    id: 'shop',
    status: 'draft',
    businessType: 'ECOMMERCE_SELLER',
  });
  await render();
  expect(mockCreate).toHaveBeenCalledWith(mockParams);
  expect(mockReplace).toHaveBeenCalledWith('ShopApplicationDraft', {
    applicationId: 'shop',
  });
});
test('an application link resolves its saved type instead of trusting a supplied type', async () => {
  mockParams = { applicationId: 'old-shop', businessType: 'SERVICE_PROVIDER' };
  mockRequest.mockResolvedValue({
    application: {
      id: 'old-shop',
      status: 'draft',
      businessType: 'ECOMMERCE_SELLER',
    },
  });
  await render();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockRequest).toHaveBeenCalledWith(
    '/v1/provider/applications/old-shop',
  );
  expect(mockReplace).toHaveBeenCalledWith('ShopApplicationDraft', {
    applicationId: 'old-shop',
  });
});
test('an existing service draft with a category resumes the form', async () => {
  mockParams = { businessType: 'SERVICE_PROVIDER', resumeExisting: true };
  mockCreate.mockResolvedValue({
    id: 'existing',
    status: 'draft',
    businessType: 'SERVICE_PROVIDER',
    categoryIds: ['plumber'],
  });
  await render();
  expect(mockReplace).toHaveBeenCalledWith('ProviderApplicationForm', {
    applicationId: 'existing',
  });
});
test('a submitted application opens status instead of an editable form', async () => {
  mockParams = { businessType: 'SERVICE_PROVIDER', resumeExisting: true };
  mockCreate.mockResolvedValue({
    id: 'submitted',
    status: 'pending_review',
    businessType: 'SERVICE_PROVIDER',
  });
  await render();
  expect(mockReplace).toHaveBeenCalledWith('ProviderApplicationStatus', {
    applicationId: 'submitted',
  });
});
test('influencer registration retains the existing service creation path', async () => {
  mockParams = { source: 'influencer' };
  await render();
  expect(mockCreate).toHaveBeenCalledWith({ source: 'influencer' });
  expect(mockReplace).toHaveBeenCalledWith('ProviderApplicationServices', {
    applicationId: 'new-business',
  });
});

test('an older server cannot silently create a service draft for the shop choice', async () => {
  mockParams = { businessType: 'ECOMMERCE_SELLER', resumeExisting: true };
  mockRequest.mockRejectedValue(new Error('Endpoint unavailable'));
  await render();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});
