import { PermissionsAndroid, Platform } from 'react-native';
import {
  launchCamera,
  launchImageLibrary,
  type Asset,
  type ImagePickerResponse,
} from 'react-native-image-picker';
import {
  generateThumbnails,
  isClipEditorAvailable,
} from '@anticlock/react-native-clip-editor';
import type { GroupUpload } from './groupChatClient';

const maxBytes = 40 * 1024 * 1024;
const photoOptions = {
  quality: 0.8,
  maxWidth: 1800,
  maxHeight: 1800,
  assetRepresentationMode: 'compatible',
  formatAsMp4: true,
} as const;

function checkFileSize(size?: number | null) {
  if (size === 0) throw new Error('Choose a file that has content.');
  if (size && size > maxBytes) throw new Error('Choose a file up to 40 MB.');
}

function selectedAssets(result: ImagePickerResponse) {
  if (result.didCancel) return [];
  if (result.errorCode === 'camera_unavailable')
    throw new Error('The camera is unavailable. Choose from your library.');
  if (result.errorCode === 'permission')
    throw new Error(
      'Allow camera access in Settings, or choose from your library.',
    );
  if (result.errorCode || !result.assets?.length)
    throw new Error('Could not read the selection. Try again.');
  return result.assets;
}

async function pickedMedia(asset: Asset): Promise<GroupUpload> {
  const uri = asset.uri;
  const type = asset.type?.toLowerCase();
  if (!uri || !type || !/^(image|video)\//.test(type))
    throw new Error('Choose a readable photo or video.');
  checkFileSize(asset.fileSize);
  const mediaKind = type.startsWith('video/') ? 'video' : 'image';
  const extension =
    type === 'video/quicktime'
      ? 'mov'
      : type === 'image/jpeg'
      ? 'jpg'
      : type.split('/')[1] || 'mp4';
  let thumbnailUri = mediaKind === 'image' ? uri : undefined;
  if (mediaKind === 'video' && isClipEditorAvailable()) {
    try {
      [thumbnailUri] = await generateThumbnails([uri], 1, 240);
    } catch {
      // The preview can still play the video if a thumbnail is unavailable.
    }
  }
  return {
    uri,
    type,
    mediaKind,
    name:
      asset.fileName?.trim() ||
      `${mediaKind === 'image' ? 'Photo' : 'Video'}.${extension}`,
    fileSize: asset.fileSize,
    durationMs:
      mediaKind === 'video' && asset.duration
        ? Math.round(asset.duration * 1000)
        : undefined,
    thumbnailUri,
  };
}

export async function pickChatAlbum(limit: number) {
  if (limit < 1) return [];
  const result = await launchImageLibrary({
    ...photoOptions,
    mediaType: 'mixed',
    selectionLimit: limit,
  });
  const assets = selectedAssets(result);
  if (assets.length > limit) throw new Error(`Select up to ${limit} items.`);
  const unique = [...new Map(assets.map(asset => [asset.uri, asset])).values()];
  return Promise.all(unique.map(pickedMedia));
}

export async function captureChatMedia(kind: 'photo' | 'video') {
  if (Platform.OS === 'android') {
    const { CAMERA, RECORD_AUDIO } = PermissionsAndroid.PERMISSIONS;
    const permissions = kind === 'video' ? [CAMERA, RECORD_AUDIO] : [CAMERA];
    const result = await PermissionsAndroid.requestMultiple(permissions);
    if (
      permissions.some(
        permission => result[permission] !== PermissionsAndroid.RESULTS.GRANTED,
      )
    )
      throw new Error(
        kind === 'video'
          ? 'Allow camera and microphone access to record a video.'
          : 'Allow camera access to take a photo.',
      );
  }
  const [asset] = selectedAssets(
    await launchCamera({
      ...photoOptions,
      mediaType: kind,
      cameraType: 'back',
      videoQuality: Platform.OS === 'android' ? 'low' : 'medium',
      durationLimit: 60,
      saveToPhotos: false,
    }),
  );
  return asset ? pickedMedia(asset) : undefined;
}

export async function pickChatFile(
  kind: 'audio' | 'file',
): Promise<GroupUpload | undefined> {
  const picker = await import('@react-native-documents/picker');
  try {
    const [file] = await picker.pick({
      allowMultiSelection: false,
      type: [kind === 'audio' ? picker.types.audio : picker.types.allFiles],
    });
    if (!file?.uri) return;
    checkFileSize(file.size);
    const type = file.type?.toLowerCase() || 'application/octet-stream';
    if (kind === 'audio' && !type.startsWith('audio/'))
      throw new Error('Choose a supported audio file.');
    return {
      uri: file.uri,
      name: file.name || (kind === 'audio' ? 'Audio' : 'Document'),
      mediaKind: kind,
      type,
      fileSize: file.size ?? undefined,
    };
  } catch (error) {
    if (
      picker.isErrorWithCode(error) &&
      error.code === picker.errorCodes.OPERATION_CANCELED
    )
      return;
    throw error;
  }
}
