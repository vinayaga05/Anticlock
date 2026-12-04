jest.mock('react-native-image-picker', () => ({ launchImageLibrary: jest.fn(), launchCamera: jest.fn() }));
jest.mock('@anticlock/react-native-clip-editor', () => ({ isClipEditorAvailable: () => true,
  getVideoInfo: async () => ({ durationMs: 5000, width: 3840, height: 2160, hasAudio: true }) }));

import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { captureClipVideo, pickClipSource, videoFromExport, createVideoUploadFile } from './clipMediaPicker';

test('requests the current gallery representation without conversion', async () => {
  (launchImageLibrary as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///original.mov', type: 'video/quicktime', duration: 5 }] });
  expect(await pickClipSource()).toMatchObject({ uri: 'file:///original.mov', width: 3840, height: 2160 });
  expect(launchImageLibrary).toHaveBeenCalledWith(expect.objectContaining({ formatAsMp4: false, assetRepresentationMode: 'current' }));
});

test('uploads original bytes and dimensions independently of a compatible rendition', async () => {
  const original = videoFromExport({ uri: 'file:///original.mov', contentType: 'video/quicktime',
    width: 3840, height: 2160, durationMs: 5000, byteSize: 20_000_000, coverUri: 'file:///cover.jpg',
    compatible: { uri: 'file:///compatible.mp4', width: 3840, height: 2160, durationMs: 5000, byteSize: 12_000_000, coverUri: null } });
  expect(await createVideoUploadFile(original)).toMatchObject({ localUri: 'file:///original.mov', contentType: 'video/quicktime',
    width: 3840, height: 2160, byteSize: 20_000_000 });
  expect(original.compatible?.localUri).toBe('file:///compatible.mp4');
});

test('sets the system camera limit to three minutes and accepts a recording at the limit', async () => {
  (launchCamera as jest.Mock).mockResolvedValue({ assets: [{ uri: 'file:///recording.mp4', type: 'video/mp4', duration: 180 }] });
  expect(await captureClipVideo()).toMatchObject({ durationMs: 180_000 });
  expect(launchCamera).toHaveBeenCalledWith(expect.objectContaining({ durationLimit: 180 }));
});
