import React from 'react';
import Renderer from 'react-test-renderer';
import { TextInput } from 'react-native';
import { ChallengeSubmissions } from './ChallengeSubmissions';

const mockMutate = jest.fn();
const mockQuery = { data: { challenges: [{ id: '1', title: 'Morning run', description: 'Run together every morning', category: 'Running', location: 'Park', rules: 'Be respectful', startDate: '2027-01-01', endDate: '2027-01-31', creatorName: 'Creator', creatorId: 'user-1', reviewStatus: 'pending_review', participantCount: 0, participating: false }] }, isLoading: false, isError: false };
const mockNavigate = jest.fn();
jest.mock('@/shared/api/challengeHooks', () => ({ useChallengesQuery: () => mockQuery, useCreateChallengeMutation: () => ({ mutate: mockMutate, isPending: false }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'user-1' }, logout: jest.fn() }) }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/Button', () => ({ Button: (props: any) => { const { Pressable } = require('react-native'); return <Pressable {...props} />; } }));
jest.mock('@/shared/components/KeyboardAwareScrollView', () => ({ KeyboardAwareScrollView: ({ children }: any) => children }));

test('shows pending approval and submits challenge details', () => {
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<ChallengeSubmissions />); });
  expect(tree.root.findAll(node => node.props.children === 'Pending admin approval').length).toBeGreaterThan(0);
  Renderer.act(() => tree.root.findByProps({ title: 'Post Challenge' }).props.onPress());
  Renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Challenge title' }).props.onChangeText('New challenge'));
  expect(tree.root.findAllByType(TextInput).length).toBe(7);
  Renderer.act(() => tree.root.findByProps({ title: 'Submit for approval' }).props.onPress());
  expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ title: 'New challenge' }), expect.any(Object));
  Renderer.act(() => tree.unmount());
});

test('opens the participation flow for an approved challenge', () => {
  mockQuery.data.challenges[0].reviewStatus = 'approved';
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(<ChallengeSubmissions />); });
  Renderer.act(() => tree.root.findByProps({ title: 'Participate' }).props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('ChallengeParticipate', { challengeId: '1' });
  mockQuery.data.challenges[0].reviewStatus = 'pending_review';
  Renderer.act(() => tree.unmount());
});
