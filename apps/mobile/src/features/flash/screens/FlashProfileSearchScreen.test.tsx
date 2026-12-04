import React from 'react';
import { Keyboard, ScrollView, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';
import { PressableScale } from '@/shared/components/PressableScale';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { FlashProfileSearchScreen } from './FlashProfileSearchScreen';

const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/components/PressableScale', () => ({
  PressableScale: (props: React.ComponentProps<typeof PressableScale>) =>
    require('react').createElement('pressable-scale', props),
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({ active: null }),
}));
jest.mock('@/shared/api/profileSearch', () => ({
  useProfileSearch: jest.fn(),
}));
jest.mock('@/features/profile/components/FollowSuggestionsSection', () => ({
  FollowSuggestionsSection: () => null,
}));

const search = jest.mocked(useProfileSearch);
const refetch = jest.fn();
let tree: Renderer.ReactTestRenderer;

const field = () => tree.root.findByType(TextInput);
const suggestions = () => tree.root.findAllByType(FollowSuggestionsSection);
const action = (label: string) =>
  tree.root
    .findAllByType(PressableScale)
    .find(control => control.props.accessibilityLabel === label);

beforeEach(() => {
  jest.clearAllMocks();
  search.mockImplementation(
    query =>
      ({
        data:
          query === '@arun'
            ? {
                items: [
                  {
                    id: 'arun',
                    type: 'personal',
                    displayName: 'Arun Rao',
                    handle: 'arun',
                    avatarUrl: null,
                    verified: false,
                  },
                ],
              }
            : undefined,
        isLoading: false,
        error: query === 'broken' ? new Error('Search failed') : null,
        refetch,
      } as unknown as ReturnType<typeof useProfileSearch>),
  );
  Renderer.act(() => {
    tree = Renderer.create(<FlashProfileSearchScreen />);
  });
});

afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

test('switches from empty search suggestions to matching profiles as soon as a handle is typed and brings suggestions back on clear', () => {
  expect(field().props.autoFocus).toBeFalsy();
  expect(suggestions()[0].props.surface).toBe('search');

  Renderer.act(() => field().props.onChangeText('@arun'));
  expect(suggestions()).toHaveLength(0);
  expect(search).toHaveBeenLastCalledWith('@arun', null, true);
  expect(action('Open Arun Rao, @arun')).toBeDefined();

  expect(mockNavigation.goBack).not.toHaveBeenCalled();
  Renderer.act(() => action('Clear people search')!.props.onPress());
  expect(action('Open Arun Rao, @arun')).toBeUndefined();
  expect(suggestions()[0].props.surface).toBe('search');
  expect(search).toHaveBeenLastCalledWith('', null, true);

  Renderer.act(() => action('Back to Flash')!.props.onPress());
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});

test('browses service providers with an empty query and switches back to default suggestions', () => {
  expect(action('All')?.props.accessibilityState.selected).toBe(true);
  Renderer.act(() => action('Service providers')!.props.onPress());
  expect(suggestions()).toHaveLength(0);
  expect(search).toHaveBeenLastCalledWith('', null, { profileType: 'business' });
  Renderer.act(() => field().props.onChangeText('arun'));
  Renderer.act(() => action('Users')!.props.onPress());
  expect(search).toHaveBeenLastCalledWith('arun', null, { profileType: 'personal' });
  Renderer.act(() => field().props.onChangeText(''));
  Renderer.act(() => action('All')!.props.onPress());
  expect(suggestions()[0].props.surface).toBe('search');
});

test('keeps retry available and dismisses the keyboard when opening a suggestion', () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  Renderer.act(() => field().props.onChangeText('broken'));
  expect(suggestions()).toHaveLength(0);
  Renderer.act(() => action('Retry people search')!.props.onPress());
  expect(refetch).toHaveBeenCalledTimes(1);
  Renderer.act(() => field().props.onChangeText(''));

  Renderer.act(() => suggestions()[0].props.onOpenProfile());
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(mockNavigation.goBack).not.toHaveBeenCalled();
});

test('uses the existing filters in a toggleable strip and keeps results tappable with the keyboard open', () => {
  expect(action('Search filters')?.props.accessibilityState.expanded).toBe(true);
  Renderer.act(() => action('Search filters')!.props.onPress());
  expect(action('Users')).toBeUndefined();
  Renderer.act(() => action('Search filters')!.props.onPress());
  expect(action('Users')).toBeDefined();

  Renderer.act(() => field().props.onChangeText('@arun'));
  expect(tree.root.findAllByType(ScrollView).some(list => list.props.keyboardShouldPersistTaps === 'handled')).toBe(true);
  Renderer.act(() => action('Open Arun Rao, @arun')!.props.onPress());
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Profile', { profileId: 'arun', profileType: 'personal' });
  expect(mockNavigation.goBack).not.toHaveBeenCalled();
  expect(field().props.value).toBe('@arun');
});
