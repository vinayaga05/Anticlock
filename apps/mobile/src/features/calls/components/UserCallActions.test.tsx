import React from 'react';
import Renderer from 'react-test-renderer';
import { UserCallActions } from './UserCallActions';
import { IconButton } from '@/shared/components/IconButton';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'other-active-profile', type: 'user' } }) }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

it.each(['audio', 'video'])('starts a %s call using the conversation identity', mode => {
  mockNavigate.mockClear();
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => { renderer = Renderer.create(<UserCallActions name="Person" profileId="peer" profileType="personal" viewerProfile={{ id: 'conversation-business', type: 'business' }} />); });
  const call = renderer.root.findAllByType(IconButton).find(node => node.props.name === (mode === 'audio' ? 'phone' : 'video'))!;
  Renderer.act(() => call.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('Call', expect.objectContaining({ mode, targetProfile: { id: 'peer', type: 'personal' }, viewerProfile: { id: 'conversation-business', type: 'business' } }));
  Renderer.act(() => renderer.unmount());
});
