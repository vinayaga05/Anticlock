import React from 'react';
import { Keyboard, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { FollowSuggestionsSection } from '@/features/profile/components/FollowSuggestionsSection';
import { PressableScale } from '@/shared/components/PressableScale';
import { useProfileSearch } from '@/shared/api/profileSearch';
import { FlashProfileSearch } from './FlashProfileSearch';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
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

const onActiveChange = jest.fn();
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
    tree = Renderer.create(
      <FlashProfileSearch onActiveChange={onActiveChange} />,
    );
  });
});

afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

test('switches from empty search suggestions to matching profiles as soon as a handle is typed and brings suggestions back on clear', () => {
  expect(suggestions()).toHaveLength(0);
  Renderer.act(() => field().props.onFocus());
  expect(suggestions()[0].props.surface).toBe('search');
  expect(onActiveChange).toHaveBeenLastCalledWith(true);

  Renderer.act(() => field().props.onChangeText('@arun'));
  expect(suggestions()).toHaveLength(0);
  expect(search).toHaveBeenLastCalledWith('@arun', null);
  expect(action('Open Arun Rao, @arun')).toBeDefined();

  Renderer.act(() => field().props.onBlur());
  expect(onActiveChange).toHaveBeenLastCalledWith(true);
  Renderer.act(() => action('Clear people search')!.props.onPress());
  expect(action('Open Arun Rao, @arun')).toBeUndefined();
  expect(suggestions()[0].props.surface).toBe('search');
  expect(search).toHaveBeenLastCalledWith('', null);

  Renderer.act(() => action('Cancel people search')!.props.onPress());
  expect(suggestions()).toHaveLength(0);
  expect(onActiveChange).toHaveBeenLastCalledWith(false);
});

test('keeps normal search retry available and closes empty search when navigating from suggestions', () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  Renderer.act(() => field().props.onFocus());
  Renderer.act(() => field().props.onChangeText('broken'));
  expect(suggestions()).toHaveLength(0);
  Renderer.act(() => action('Retry people search')!.props.onPress());
  expect(refetch).toHaveBeenCalledTimes(1);
  Renderer.act(() => field().props.onChangeText(''));

  Renderer.act(() => suggestions()[0].props.onOpenProfile());
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(suggestions()).toHaveLength(0);
  expect(onActiveChange).toHaveBeenLastCalledWith(false);
});
