import React from 'react';
import { TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import type { ProfileRef } from '@/shared/api/profileFollows';
import type { ProfileSearchItem } from '@/shared/api/profileSearch';
import { ClipPeoplePicker } from './ClipPeoplePicker';

const mockConnections = jest.fn();
const mockSearch = jest.fn();
jest.mock('@/shared/api/profileFollows', () => ({
  useProfileConnections: (...args: unknown[]) => mockConnections(...args),
}));
jest.mock('@/shared/api/profileSearch', () => ({
  useProfileSearch: (...args: unknown[]) => mockSearch(...args),
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));

const viewer: ProfileRef = { type: 'personal', id: 'creator' };

function person(id: string, displayName: string, type: ProfileSearchItem['type'] = 'personal'): ProfileSearchItem {
  return { id, type, displayName, handle: id, avatarUrl: null, verified: false };
}

const mutual = person('mutual', 'Mutual Friend');
const followed = person('followed', 'Following');
const follower = person('follower', 'Follower');
const store = person('shop', 'Business I follow', 'business');
const self = person(viewer.id, 'My own profile');
const searched = person('searched', 'Search Match');

function connection(profile: ProfileSearchItem, isFollowing: boolean) {
  return { profile, relationship: { isFollowing } };
}

let tree: Renderer.ReactTestRenderer;
const onTag = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockConnections.mockImplementation((_target, _viewer, direction) => ({
    data: {
      pages: [{
        items: direction === 'following'
          ? [connection(followed, true), connection(mutual, true), connection(store, true)]
          : [connection(follower, false), connection(mutual, true), connection(self, false)],
      }],
    },
  }));
  mockSearch.mockImplementation((query: string) => ({
    data: { items: query.trim() ? [searched, store, searched] : [] },
  }));
});

afterEach(() => {
  Renderer.act(() => tree.unmount());
});

function mount(selectedIds: string[] = []) {
  Renderer.act(() => {
    tree = Renderer.create(
      <ClipPeoplePicker viewer={viewer} selectedIds={selectedIds} taggedNames={{ mutual: 'Mutual Friend' }} onTag={onTag} />,
    );
  });
}

function labels() {
  return tree.root.findAllByType(PressableScale).map(item => item.props.accessibilityLabel);
}

function control(label: string) {
  return tree.root.findAllByType(PressableScale).find(item => item.props.accessibilityLabel === label)!;
}

test('suggests real people with mutual follows first and adds a suggestion by tapping', () => {
  mount();
  expect(mockConnections).toHaveBeenCalledWith(viewer, viewer, 'following');
  expect(mockConnections).toHaveBeenCalledWith(viewer, viewer, 'followers');
  expect(labels()).toEqual(['Mutual Friend', 'Following', 'Follower']);
  Renderer.act(() => control('Mutual Friend').props.onPress());
  expect(onTag).toHaveBeenCalledWith(mutual);
});

test('searches eligible profiles and can remove a tag while searching', () => {
  mount(['mutual']);
  expect(control('Mutual Friend').props.accessibilityState.selected).toBe(true);
  Renderer.act(() => tree.root.findByType(TextInput).props.onChangeText('@search'));
  expect(mockSearch).toHaveBeenLastCalledWith('@search', viewer, { enabled: true, profileType: 'personal' });
  expect(labels()).toEqual(['Clear people search', 'Remove Mutual Friend', 'Search Match']);
  Renderer.act(() => control('Remove Mutual Friend').props.onPress());
  expect(onTag).toHaveBeenCalledWith({ id: mutual.id, displayName: mutual.displayName });
  Renderer.act(() => control('Search Match').props.onPress());
  expect(onTag).toHaveBeenCalledWith(searched);
});

test('prevents adding a 21st tag and keeps the selected tags removable', () => {
  mount(['mutual', ...Array.from({ length: 19 }, (_, index) => `other-${index}`)]);
  expect(control('Following').props.disabled).toBe(true);
  expect(control('Mutual Friend').props.disabled).toBe(false);
  expect(control('Remove Mutual Friend')).toBeDefined();
});
