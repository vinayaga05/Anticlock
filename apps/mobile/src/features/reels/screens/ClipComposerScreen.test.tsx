import React from 'react';
import { Alert, BackHandler, Switch, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { STORAGE_KEYS } from '@/shared/constants';
import { Button } from '@/shared/components/Button';
import { ClipUploadSwipeContext } from '@/shared/navigation/ClipUploadSwipeContext';
import { ClipCameraScreen, ClipCameraSwipePreview } from '@/features/reels/camera/ClipCameraScreen';
import { ReelEditor } from '@/features/reels/components/ReelEditor';
import { ClipOptionRow, ClipPublishOptions } from '@/features/reels/components/ClipPublishOptions';
import { PressableScale } from '@/shared/components/PressableScale';
import { LocationPicker } from '@/shared/location/LocationPicker';
import { findLocationDistrict, locationSelection } from '@/shared/location/locationData';
import { ClipUploadTabScreen } from './ClipComposerScreen';

let mockFocused = false;
let mockSelected = false;
const mockRootNavigate = jest.fn();
const mockNavigation = {
  jumpTo: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
  getParent: () => ({ navigate: mockRootNavigate }),
};
const mockReadDraft = jest.fn();
const mockPublish = jest.fn();
const mockEnsureDraft = jest.fn();
const mockUpload = jest.fn();
const mockPickClipSource = jest.fn();
const mockBlockSwipe = jest.fn();
const mockRestoreIdentity = jest.fn();
const mockSaveDraft = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
  useNavigation: () => mockNavigation,
  useNavigationState: (selector: (state: unknown) => unknown) => selector({
    index: mockSelected ? 0 : 1,
    routes: [{ name: 'ClipUpload' }, { name: 'PlayFeed' }],
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...require('@/test/componentMocks').safeAreaModule,
  SafeAreaProvider: require('react-native').View,
  SafeAreaView: require('react-native').View,
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/location/LocationPicker', () => require('@/test/componentMocks').locationPickerModule);
jest.mock('@/shared/components/KeyboardAwareScrollView', () => ({ KeyboardAwareScrollView: require('react-native').ScrollView }));
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/FilterPills', () => ({ FilterPills: () => null }));
jest.mock('@/features/video/components/VideoPlayer', () => ({ VideoPlayer: () => null }));
jest.mock('@/features/reels/camera/ClipCameraScreen', () => ({
  ClipCameraScreen: () => null,
  ClipCameraSwipePreview: () => null,
}));
jest.mock('@/features/reels/components/ReelEditor', () => ({ ReelEditor: () => null }));
jest.mock('@/shared/publishing/ProfileSwitcherSheet', () => ({ ProfileSwitcherSheet: () => null, identityAvatarUrl: () => null }));
jest.mock('@/shared/publishing/usePublisherSelection', () => ({
  usePublisherSelection: () => ({
    identity: { id: 'profile', name: 'Creator', type: 'user', avatarUrl: null },
    selectedId: 'profile',
    restore: mockRestoreIdentity,
  }),
}));
jest.mock('@/shared/services/storage', () => ({
  storage: { getString: (...args: unknown[]) => mockReadDraft(...args), remove: jest.fn(), set: (...args: unknown[]) => mockSaveDraft(...args) },
}));
jest.mock('@/shared/api/profileFollows', () => ({ useProfileConnections: () => ({}) }));
jest.mock('@/shared/api/profileSearch', () => ({
  useProfileSearch: (query: string) => ({
    data: { items: query ? [{ id: '666a4af0-0207-4ab8-bea9-50949f73f590', type: 'personal', displayName: 'Casey', avatarUrl: null }] : [] },
  }),
}));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({
  searchPlaces: async () => [{ address: 'Chennai, India', latitude: 13.08, longitude: 80.27 }],
}));
jest.mock('@/shared/api/publishingHooks', () => ({
  usePublishContentMutation: () => ({ mutateAsync: mockPublish }),
  ensureContentDraft: (...args: unknown[]) => mockEnsureDraft(...args),
  uploadContentMedia: (...args: unknown[]) => mockUpload(...args),
}));
jest.mock('@/features/reels/media/clipMediaPicker', () => ({
  pickClipSource: () => mockPickClipSource(),
  videoFromExport: () => ({ label: 'Exported clip', previewSource: 'file://export' }),
  createVideoUploadFile: () => ({ mimeType: 'video/mp4' }),
  coverFromExport: () => null,
}));

function Scene() {
  return (
    <ClipUploadSwipeContext.Provider value={mockBlockSwipe}>
      <ClipUploadTabScreen />
    </ClipUploadSwipeContext.Provider>
  );
}

let tree: Renderer.ReactTestRenderer;
let hardwareBack: () => boolean;
beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = false;
  mockSelected = false;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    hardwareBack = () => listener({ type: 'hardwareBackPress', timeStamp: 0 }) === true;
    return { remove: jest.fn() };
  });
  Renderer.act(() => { tree = Renderer.create(<Scene />); });
});
afterEach(() => {
  Renderer.act(() => tree.unmount());
  jest.restoreAllMocks();
});

function activate() {
  mockFocused = true;
  mockSelected = true;
  Renderer.act(() => tree.update(<Scene />));
}

test('previews the uploader without reading a draft until the swipe selects it', () => {
  expect(tree.root.findAllByType(ClipCameraSwipePreview)).toHaveLength(1);
  expect(tree.root.findAllByType(ClipCameraScreen)).toHaveLength(0);
  expect(mockReadDraft).not.toHaveBeenCalled();

  activate();
  const camera = tree.root.findByType(ClipCameraScreen);
  expect(mockReadDraft).toHaveBeenCalledTimes(1);
  expect(mockBlockSwipe).toHaveBeenLastCalledWith(false);
  Renderer.act(() => camera.props.onClose());
  expect(mockNavigation.jumpTo).toHaveBeenCalledWith('PlayFeed');

  mockFocused = false;
  mockSelected = false;
  Renderer.act(() => tree.update(<Scene />));
  expect(tree.root.findAllByType(ClipCameraScreen)).toHaveLength(0);
  expect(tree.root.findAllByType(ClipCameraSwipePreview)).toHaveLength(1);
});

test('blocks swipes during recording and editing, and Back retains the edit in capture', async () => {
  activate();
  const camera = tree.root.findByType(ClipCameraScreen);
  Renderer.act(() => camera.props.onCaptureBusyChange(true));
  expect(mockBlockSwipe).toHaveBeenLastCalledWith(true);
  Renderer.act(() => { expect(hardwareBack()).toBe(true); });
  expect(mockNavigation.jumpTo).not.toHaveBeenCalled();

  mockPickClipSource.mockResolvedValueOnce({ id: 'source', uri: 'file://source', durationMs: 3000, origin: 'gallery' });
  await Renderer.act(async () => {
    camera.props.onCaptureBusyChange(false);
    await camera.props.onGallery();
  });
  expect(tree.root.findByType(ReelEditor).props.edit.sources[0].id).toBe('source');
  expect(mockBlockSwipe).toHaveBeenLastCalledWith(true);

  mockFocused = false;
  Renderer.act(() => tree.update(<Scene />));
  expect(tree.root.findByType(ReelEditor).props.paused).toBe(true);
  activate();
  Renderer.act(() => { expect(hardwareBack()).toBe(true); });
  expect(tree.root.findAllByType(ClipCameraScreen)).toHaveLength(1);
  expect(mockBlockSwipe).toHaveBeenLastCalledWith(true);
  expect(mockNavigation.jumpTo).not.toHaveBeenCalled();
});

test('routes the mode picker through the parent stack while keeping Clips as the return tab', () => {
  activate();
  Renderer.act(() => tree.root.findByType(ClipCameraScreen).props.onModeChange('post'));
  expect(mockRootNavigate).toHaveBeenCalledWith('FlashComposer', {
    publisherProfileId: 'profile',
    publisherProfileType: 'personal',
  });
  expect(mockNavigation.jumpTo).toHaveBeenCalledWith('PlayFeed');
});

test('returns to the main Clips feed after publishing via the swipe uploader', async () => {
  activate();
  mockPickClipSource.mockResolvedValueOnce({ id: 'source', uri: 'file://source', durationMs: 3000, origin: 'gallery' });
  mockEnsureDraft.mockResolvedValueOnce('draft');
  mockUpload.mockResolvedValueOnce('media');
  mockPublish.mockResolvedValueOnce({ post: { contentStatus: 'published' } });

  await Renderer.act(async () => tree.root.findByType(ClipCameraScreen).props.onGallery());
  Renderer.act(() => tree.root.findByType(ReelEditor).props.onExported({}));
  const publish = tree.root.findAllByType(Button).find(button => button.props.title === 'Post clip');
  expect(publish?.props.disabled).toBe(false);
  await Renderer.act(async () => publish?.props.onPress());
  expect(mockPublish).toHaveBeenCalledWith(expect.objectContaining({ draftId: 'draft', mediaIds: ['media'] }));
  expect(mockNavigation.jumpTo).toHaveBeenCalledWith('PlayFeed', {
    profileType: undefined,
    profileId: undefined,
    reelId: undefined,
    q: undefined,
  });
});

test('reopens the selected clip area and closes the picker without publishing or changing its metadata', async () => {
  activate();
  mockPickClipSource.mockResolvedValueOnce({ id: 'source', uri: 'file://source', durationMs: 3000, origin: 'gallery' });
  await Renderer.act(async () => tree.root.findByType(ClipCameraScreen).props.onGallery());
  Renderer.act(() => tree.root.findByType(ReelEditor).props.onExported({}));

  const row = () => tree.root.findAllByType(PressableScale).find(item => item.props.accessibilityLabel?.startsWith('Add location'))!;
  const picker = () => tree.root.findByType(LocationPicker);
  const open = () => Renderer.act(() => row().props.onPress());
  const browse = () => Renderer.act(() => tree.root.findAllByType(PressableScale)
    .find(item => item.props.accessibilityLabel === 'Browse areas and GPS')!.props.onPress());
  const chennai = locationSelection(findLocationDistrict('Chennai')!);
  const point = { latitude: 13.08, longitude: 80.27 };

  open();
  browse();
  expect(picker().props.title).toBe('Clip location');
  expect(picker().props.current).toBeFalsy();
  Renderer.act(() => picker().props.onSelect({ ...chennai, point }));
  expect(tree.root.findAllByType(LocationPicker)).toHaveLength(0);
  expect(row().props.accessibilityLabel).toBe('Add location, Chennai');

  open();
  browse();
  expect(picker().props.current.id).toBe(chennai.id);
  Renderer.act(() => picker().props.onClose());
  expect(tree.root.findAllByType(LocationPicker)).toHaveLength(0);
  expect(row().props.accessibilityLabel).toBe('Add location, Chennai');
  expect(tree.root.findByType(ClipPublishOptions).props.location).toEqual({ name: 'Chennai', ...point });
  expect(mockSaveDraft.mock.calls.some(([key]) => key === STORAGE_KEYS.CLIP_COMPOSER_DRAFT)).toBe(false);
  expect(mockPublish).not.toHaveBeenCalled();
});

test('selects actual tags, location, audience and settings and saves them in the draft and publication', async () => {
  activate();
  mockPickClipSource.mockResolvedValueOnce({ id: 'source', uri: 'file://source', durationMs: 3000, origin: 'gallery' });
  mockEnsureDraft.mockResolvedValueOnce('draft');
  mockUpload.mockResolvedValueOnce('media');
  mockPublish.mockResolvedValueOnce({ post: { contentStatus: 'published' } });
  await Renderer.act(async () => tree.root.findByType(ClipCameraScreen).props.onGallery());
  Renderer.act(() => tree.root.findByType(ReelEditor).props.onExported({}));

  const button = (title: string) => tree.root.findAllByType(Button).find(item => item.props.title === title)!;
  const row = (label: string) => tree.root.findAllByType(ClipOptionRow).find(item => item.props.label === label)!;
  const field = (label: string, value: string) => {
    const input = tree.root.findAllByType(TextInput).find(item => item.props.accessibilityLabel === label)!;
    Renderer.act(() => input.props.onChangeText(value));
  };
  const press = (label: string) => {
    const control = tree.root.findAllByType(PressableScale).find(item => item.props.accessibilityLabel === label)!;
    Renderer.act(() => control.props.onPress());
  };
  const open = (label: string) => Renderer.act(() => row(label).props.onPress());

  press('Edit caption');
  field('Clip caption', 'Evening walk');
  press('Done');
  press('Tag people');
  field('Search people', 'Casey');
  press('Casey');
  press('Done');
  press('Add location');
  field('Search places', 'Chennai');
  await Renderer.act(async () => { press('Search addresses'); });
  press('Add Chennai, India');
  press('Audience, Public');
  press('Followers');
  press('Clip options');
  open('Add link');
  field('Add link', 'http://example.com');
  press('Done');
  expect(tree.root.findAllByType(TextInput).some(input => input.props.accessibilityLabel === 'Add link')).toBe(true);
  field('Add link', 'https://example.com');
  press('Done');
  press('Clip options, Configured');
  open('Poll');
  press('Which would you pick?');
  press('Done');
  press('Clip options, Configured');
  open('More options');
  Renderer.act(() => tree.root.findAllByType(Switch).find(item => item.props.accessibilityLabel === 'Turn off commenting')!.props.onValueChange(true));
  press('Done');

  const clipSettings = {
    commentsDisabled: true,
    linkUrl: 'https://example.com',
    poll: { question: 'Which would you pick?', options: ['First one', 'Second one'] },
  };
  const location = { name: 'Chennai, India', latitude: 13.08, longitude: 80.27 };
  Renderer.act(() => button('Draft').props.onPress());
  const draft = mockSaveDraft.mock.calls.find(([key]) => key === STORAGE_KEYS.CLIP_COMPOSER_DRAFT);
  expect(JSON.parse(draft![1])).toMatchObject({ clipSettings, location, visibility: 'followers', caption: 'Evening walk' });
  await Renderer.act(async () => button('Post clip').props.onPress());
  expect(mockPublish).toHaveBeenCalledWith(expect.objectContaining({
    clipSettings, location, visibility: 'followers', caption: 'Evening walk',
    taggedUserIds: ['666a4af0-0207-4ab8-bea9-50949f73f590'],
  }));
});
