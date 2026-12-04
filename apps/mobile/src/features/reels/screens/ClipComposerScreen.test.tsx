import React from 'react';
import { Alert, BackHandler, Switch, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import { Button } from '@/shared/components/Button';
import { ClipUploadSwipeContext } from '@/shared/navigation/ClipUploadSwipeContext';
import { ClipCameraScreen, ClipCameraSwipePreview } from '@/features/reels/camera/ClipCameraScreen';
import { ReelEditor } from '@/features/reels/components/ReelEditor';
import { ClipOptionRow, ClipPublishOptions } from '@/features/reels/components/ClipPublishOptions';
import { PressableScale } from '@/shared/components/PressableScale';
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
  SafeAreaView: require('react-native').View,
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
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
jest.mock('@/shared/publishing/PostingAsCard', () => ({ PostingAsCard: () => null }));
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
  const publish = tree.root.findAllByType(Button).find(button => button.props.title === 'Publish clip');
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

  open('Tag people');
  field('Search people', 'Casey');
  press('Casey');
  Renderer.act(() => button('Done').props.onPress());
  open('Add location');
  field('Location name', 'Chennai');
  await Renderer.act(async () => { button('Find places').props.onPress(); });
  open('Chennai, India');
  open('Audience');
  press('Followers');
  open('Add link');
  field('Add link', 'http://example.com');
  Renderer.act(() => button('Done').props.onPress());
  expect(tree.root.findByType(ClipPublishOptions).props.option).toBe('link');
  field('Add link', 'https://example.com');
  Renderer.act(() => button('Done').props.onPress());
  press('Poll');
  field('Poll question', 'Which is better?');
  field('Answer 1', 'Option A');
  field('Answer 2', 'Option B');
  Renderer.act(() => button('Done').props.onPress());
  open('More options');
  Renderer.act(() => tree.root.findAllByType(Switch).find(item => item.props.accessibilityLabel === 'Turn off commenting')!.props.onValueChange(true));
  Renderer.act(() => button('Done').props.onPress());

  const clipSettings = {
    commentsDisabled: true,
    linkUrl: 'https://example.com',
    poll: { question: 'Which is better?', options: ['Option A', 'Option B'] },
  };
  const location = { name: 'Chennai, India', latitude: 13.08, longitude: 80.27 };
  Renderer.act(() => button('Save draft').props.onPress());
  expect(JSON.parse(mockSaveDraft.mock.calls[0][1])).toMatchObject({ clipSettings, location, visibility: 'followers' });
  await Renderer.act(async () => button('Publish clip').props.onPress());
  expect(mockPublish).toHaveBeenCalledWith(expect.objectContaining({
    clipSettings, location, visibility: 'followers',
    taggedUserIds: ['666a4af0-0207-4ab8-bea9-50949f73f590'],
  }));
});
