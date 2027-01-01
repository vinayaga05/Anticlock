jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Button } from '@/shared/components/Button';
import type { InfluencerApplication } from './applicationApi';
import { InfluencerApplicationPanel } from './InfluencerApplication';
import { Field } from './ui';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('react-native-teleport', () => ({ Portal: () => null }));
jest.mock('@react-native-community/datetimepicker', () => ({}));
jest.mock('@/features/profile/utils/profilePhoto', () => ({}));
jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({}));
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({}));
jest.mock('@/shared/api/publishingHooks', () => ({}));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('./applicationApi', () => ({ useSubmitInfluencerApplication: () => ({}) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: React.PropsWithChildren) => children }));

const saved: InfluencerApplication = {
  id: 'application', status: 'changes_requested', legalName: 'Applicant', dateOfBirth: '1994-01-01',
  photoMediaId: 'photo', photoUrl: null, email: null, phone: '', location: 'Chennai',
  documentType: 'passport', reason: 'Please replace the ID image.', submittedAt: '2026-12-01',
  decidedAt: '2026-12-02', identityVerifiedAt: null,
};

test('only a changes request opens the prefilled form, and returning to pending closes it', () => {
  const panel = (status: InfluencerApplication['status']) => <InfluencerApplicationPanel
    application={{ ...saved, status }} uploadAvailable refresh={jest.fn()} refreshing={false} />;
  let tree!: Renderer.ReactTestRenderer;
  act(() => { tree = Renderer.create(panel('changes_requested')); });
  expect(tree.root.findAllByType(Field)).toHaveLength(0);
  act(() => tree.root.findByProps({ title: 'Edit application' }).props.onPress());
  expect(tree.root.findByType(Field).props.value).toBe('Chennai');
  expect(tree.root.findAllByType(Button).some(button => button.props.title === 'Resubmit application')).toBe(true);
  for (const status of ['pending', 'rejected', 'suspended'] as const) {
    act(() => tree.update(panel(status)));
    expect(tree.root.findAllByType(Field)).toHaveLength(0);
    expect(tree.root.findAllByProps({ title: 'Edit application' })).toHaveLength(0);
  }
  act(() => tree.unmount());
});
