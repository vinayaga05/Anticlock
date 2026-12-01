import { PermissionsAndroid, Platform } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import {
  generateThumbnails,
  isClipEditorAvailable,
} from '@anticlock/react-native-clip-editor';
import { captureChatMedia, pickChatAlbum } from './chatMediaPicker';

jest.mock('react-native-image-picker', () => ({
  launchCamera: jest.fn(),
  launchImageLibrary: jest.fn(),
}));
jest.mock('@anticlock/react-native-clip-editor', () => ({
  generateThumbnails: jest.fn(),
  isClipEditorAvailable: jest.fn(),
}));

const originalOS = Platform.OS;
const photo = {
  uri: 'file:///photo.jpg',
  type: 'image/jpeg',
  fileName: 'photo.jpg',
  fileSize: 600,
};
const video = {
  uri: 'content://knock/video',
  type: 'video/mp4',
  fileName: 'video.mp4',
  fileSize: 900,
  duration: 2,
};

beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  jest.mocked(isClipEditorAvailable).mockReturnValue(true);
  jest.mocked(generateThumbnails).mockResolvedValue(['file:///thumbnail.jpg']);
});
afterEach(() => {
  jest.restoreAllMocks();
  Object.defineProperty(Platform, 'OS', {
    value: originalOS,
    configurable: true,
  });
});

it('preserves one mixed photo and video selection, picker order, and a native preview thumbnail', async () => {
  jest
    .mocked(launchImageLibrary)
    .mockResolvedValue({ assets: [photo, video, photo] });
  const files = await pickChatAlbum(4);
  expect(files.map(file => file.mediaKind)).toEqual(['image', 'video']);
  expect(files[1]).toMatchObject({
    uri: video.uri,
    durationMs: 2000,
    thumbnailUri: 'file:///thumbnail.jpg',
  });
  expect(launchImageLibrary).toHaveBeenCalledWith(
    expect.objectContaining({ mediaType: 'mixed', selectionLimit: 4 }),
  );
  expect(generateThumbnails).toHaveBeenCalledWith([video.uri], 1, 240);
});

it('holds Android capture until the user grants the appropriate permission', async () => {
  Object.defineProperty(Platform, 'OS', {
    value: 'android',
    configurable: true,
  });
  const camera = PermissionsAndroid.PERMISSIONS.CAMERA;
  const microphone = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
  const permission = jest
    .spyOn(PermissionsAndroid, 'requestMultiple')
    .mockResolvedValue({
      [camera]: 'granted',
      [microphone]: 'denied',
    } as Awaited<ReturnType<typeof PermissionsAndroid.requestMultiple>>);
  await expect(captureChatMedia('video')).rejects.toThrow(
    'Allow camera and microphone',
  );
  expect(permission).toHaveBeenLastCalledWith([camera, microphone]);
  expect(launchCamera).not.toHaveBeenCalled();

  permission.mockResolvedValue({ [camera]: 'granted' } as Awaited<
    ReturnType<typeof PermissionsAndroid.requestMultiple>
  >);
  jest.mocked(launchCamera).mockResolvedValue({ didCancel: true });
  await expect(captureChatMedia('photo')).resolves.toBeUndefined();
  expect(permission).toHaveBeenLastCalledWith([camera]);
  expect(launchCamera).toHaveBeenCalledWith(
    expect.objectContaining({ mediaType: 'photo', saveToPhotos: false }),
  );
});

it('rejects a 40 MB limit violation before attempting upload', async () => {
  jest
    .mocked(launchImageLibrary)
    .mockResolvedValue({ assets: [{ ...video, fileSize: 41 * 1024 * 1024 }] });
  await expect(pickChatAlbum(10)).rejects.toThrow('Choose a file up to 40 MB');
});
