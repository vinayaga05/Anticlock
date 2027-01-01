import {
  launchCamera,
  launchImageLibrary,
  type Asset,
} from 'react-native-image-picker';
import {
  getVideoInfo,
  isClipEditorAvailable,
  type ClipExportResult,
} from '@anticlock/react-native-clip-editor';
import type { ContentUploadFile } from '@/shared/api/publishingHooks';
import {
  MAX_CLIP_DURATION_MS,
  MAX_CLIP_DURATION_SECONDS,
  type ClipSource,
} from '@/features/reels/editor/clipEditModel';

export type ClipPreviewSource = string | number;

/**
 * A video selected by the native picker. The app deliberately keeps this
 * interface independent of a picker library: native builds can register an
 * adapter for their approved gallery/camera implementation without making the
 * composer depend on an uninstalled module.
 */
export type PickedClipVideo = {
  id: string;
  label: string;
  previewSource: ClipPreviewSource;
  filename: string;
  contentType: 'video/mp4' | 'video/quicktime';
  compatible?: PickedClipVideo;
  /** Required by the upload API for Clips. */
  durationMs: number;
  width?: number;
  height?: number;
  /** Native gallery URI used for a streaming upload when available. */
  localUri?: string;
  /** Picker-reported size avoids reading the complete media file in JS. */
  byteSize?: number;
  loadBytes: () => Promise<ArrayBuffer>;
};

export type PickedClipCover = {
  id: string;
  label: string;
  previewSource: ClipPreviewSource;
  filename: string;
  contentType: 'image/jpeg' | 'image/png';
  width?: number;
  height?: number;
  localUri?: string;
  byteSize?: number;
  loadBytes: () => Promise<ArrayBuffer>;
};

export type ClipMediaPickerAdapter = {
  pickVideo: () => Promise<PickedClipVideo | null>;
  captureVideo?: () => Promise<PickedClipVideo | null>;
  pickCover?: () => Promise<PickedClipCover | null>;
};

let registeredAdapter: ClipMediaPickerAdapter | null = null;

/** Override the built-in library picker for a camera or enterprise picker. */
export function setClipMediaPickerAdapter(
  adapter: ClipMediaPickerAdapter | null,
) {
  registeredAdapter = adapter;
}

export function hasNativeClipMediaPicker() {
  return true;
}

function normalizedMime(value: string | undefined) {
  return value?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

function positiveNumber(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function positiveByteSize(value: number | undefined) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

function nativeLocalUri(uri: string) {
  return /^(file|content):\/\//i.test(uri) ? uri : undefined;
}

async function loadUriBytes(uri: string): Promise<ArrayBuffer> {
  const response = await fetch(uri);
  if (!response.ok) {
    throw new Error(
      'The selected media could not be read. Please choose it again.',
    );
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 1) {
    throw new Error('The selected media is empty. Please choose another file.');
  }
  return bytes;
}

function selectedAsset(
  response: Awaited<ReturnType<typeof launchImageLibrary>>,
) {
  if (response.didCancel) return null;
  if (response.errorCode) {
    throw new Error(
      response.errorMessage ?? 'Could not open your media library.',
    );
  }
  const asset = response.assets?.[0];
  if (!asset?.uri) {
    throw new Error('No usable media was selected. Please try again.');
  }
  return asset;
}

function videoFromAsset(asset: Asset): PickedClipVideo {
  const type = normalizedMime(asset.type);
  const filename = asset.fileName?.trim() || 'anticlock-clip.mp4';
  if (type && type !== 'video/mp4' && type !== 'video/quicktime') {
    throw new Error(
      'Choose an MP4 or MOV video for Clips.',
    );
  }
  if (!type && !/\.(mp4|mov)$/i.test(filename)) {
    throw new Error(
      'Choose an MP4 or MOV video for Clips.',
    );
  }
  const durationMs = Math.round((asset.duration ?? 0) * 1_000);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error(
      'We could not read this video’s duration. Please choose another MP4.',
    );
  }
  if (durationMs > MAX_CLIP_DURATION_MS) {
    throw new Error(
      'Clips can be up to 3 minutes long. Choose a shorter video.',
    );
  }
  return {
    id: asset.id ?? asset.uri!,
    label: filename,
    previewSource: asset.uri!,
    filename,
    contentType: type === 'video/quicktime' || (!type && /\.mov$/i.test(filename)) ? 'video/quicktime' : 'video/mp4',
    durationMs,
    width: positiveNumber(asset.width),
    height: positiveNumber(asset.height),
    localUri: nativeLocalUri(asset.uri!),
    byteSize: positiveByteSize(asset.fileSize),
    loadBytes: () => loadUriBytes(asset.uri!),
  };
}

function coverFromAsset(asset: Asset): PickedClipCover {
  const type = normalizedMime(asset.type);
  const filename = asset.fileName?.trim() || 'anticlock-cover.jpg';
  const isKnownImage = type === 'image/jpeg' || type === 'image/png';
  const hasKnownExtension = /\.(jpe?g|png)$/i.test(filename);
  if (!isKnownImage && !hasKnownExtension) {
    throw new Error('Choose a JPEG or PNG image for the cover.');
  }
  return {
    id: asset.id ?? asset.uri!,
    label: filename,
    previewSource: asset.uri!,
    filename,
    contentType:
      type === 'image/png' || filename.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg',
    width: positiveNumber(asset.width),
    height: positiveNumber(asset.height),
    localUri: nativeLocalUri(asset.uri!),
    byteSize: positiveByteSize(asset.fileSize),
    loadBytes: () => loadUriBytes(asset.uri!),
  };
}

export async function pickClipVideo(): Promise<PickedClipVideo | null> {
  if (registeredAdapter) return registeredAdapter.pickVideo();
  const asset = selectedAsset(
    await launchImageLibrary({
      mediaType: 'video',
      selectionLimit: 1,
      formatAsMp4: false,
      assetRepresentationMode: 'current',
      restrictMimeTypes: ['video/mp4', 'video/quicktime'],
    }),
  );
  return asset ? videoFromAsset(asset) : null;
}

/** Opens the system camera for a vertical, short-form Clip recording. */
export async function captureClipVideo(durationLimit = MAX_CLIP_DURATION_SECONDS): Promise<PickedClipVideo | null> {
  if (registeredAdapter?.captureVideo) return registeredAdapter.captureVideo();
  const asset = selectedAsset(
    await launchCamera({
      mediaType: 'video',
      cameraType: 'back',
      videoQuality: 'high',
      durationLimit,
      saveToPhotos: false,
      formatAsMp4: false,
      assetRepresentationMode: 'current',
    }),
  );
  return asset ? videoFromAsset(asset) : null;
}

/**
 * Picks a gallery video as an editor source. Unlike `pickClipVideo`, this
 * accepts MOV/HEVC and videos longer than three minutes for trimming. The picker must return
 * the current file without converting it; only actual edits need rendering.
 */
export async function pickClipSource(): Promise<ClipSource | null> {
  if (!isClipEditorAvailable()) {
    const legacy = await pickClipVideo();
    if (!legacy) return null;
    return {
      id: legacy.id,
      uri: legacy.localUri ?? String(legacy.previewSource),
      durationMs: legacy.durationMs,
      width: legacy.width,
      height: legacy.height,
      origin: 'gallery',
    };
  }
  const asset = selectedAsset(
    await launchImageLibrary({
      mediaType: 'video',
      selectionLimit: 1,
      formatAsMp4: false,
      assetRepresentationMode: 'current',
      restrictMimeTypes: ['video/mp4', 'video/quicktime'],
    }),
  );
  if (!asset) return null;
  const type = normalizedMime(asset.type);
  if (type && !type.startsWith('video/')) {
    throw new Error('Choose a video for your Reel.');
  }
  const uri = asset.uri!;
  let durationMs = Math.round((asset.duration ?? 0) * 1_000);
  let width = positiveNumber(asset.width);
  let height = positiveNumber(asset.height);
  let hasAudio: boolean | undefined;
  try {
    const info = await getVideoInfo(uri);
    durationMs = Math.round(info.durationMs) || durationMs;
    width = positiveNumber(info.width) ?? width;
    height = positiveNumber(info.height) ?? height;
    hasAudio = info.hasAudio;
  } catch {
    if (!durationMs) {
      throw new Error(
        'We could not read this video. Please choose another one.',
      );
    }
  }
  if (!Number.isFinite(durationMs) || durationMs < 500) {
    throw new Error('This video is too short. Choose at least 1 second.');
  }
  return {
    id: `${asset.id ?? uri}-${Date.now().toString(36)}`,
    uri,
    durationMs,
    width,
    height,
    hasAudio,
    origin: 'gallery',
  };
}

/** The original file or deliberate edit, with a separate compatible rendition. */
export function videoFromExport(result: ClipExportResult): PickedClipVideo {
  const durationMs = Math.min(
    MAX_CLIP_DURATION_MS,
    Math.max(1, Math.round(result.durationMs)),
  );
  return {
    id: result.uri,
    label: `Edited clip · ${Math.round(durationMs / 1000)}s`,
    previewSource: result.uri,
    filename: result.contentType === 'video/quicktime' ? 'anticlock-clip.mov' : 'anticlock-clip.mp4',
    contentType: result.contentType ?? 'video/mp4',
    compatible: result.compatible ? videoFromExport(result.compatible) : undefined,
    durationMs,
    width: positiveNumber(result.width),
    height: positiveNumber(result.height),
    localUri: result.uri,
    byteSize: positiveByteSize(Math.round(result.byteSize)),
    loadBytes: () => loadUriBytes(result.uri),
  };
}

/** The cover frame the exporter grabbed from the edited clip, if any. */
export function coverFromExport(
  result: ClipExportResult,
): PickedClipCover | null {
  if (!result.coverUri) return null;
  const coverUri = result.coverUri;
  return {
    id: coverUri,
    label: 'Frame from your clip',
    previewSource: coverUri,
    filename: 'anticlock-cover.jpg',
    contentType: 'image/jpeg',
    localUri: undefined,
    loadBytes: () => loadUriBytes(coverUri),
  };
}

export type SavedClipVideo = Pick<
  PickedClipVideo,
  | 'id'
  | 'label'
  | 'filename'
  | 'durationMs'
  | 'width'
  | 'height'
  | 'localUri'
  | 'byteSize'
  | 'contentType'
>;

/** Rehydrates a still-available camera/gallery file for a local draft. */
export function restoreSavedClipVideo(
  saved: SavedClipVideo | null | undefined,
): PickedClipVideo | null {
  if (!saved?.localUri) return null;
  return {
    ...saved,
    previewSource: saved.localUri,
    contentType: saved.contentType ?? (/\.mov$/i.test(saved.filename) ? 'video/quicktime' : 'video/mp4'),
    loadBytes: () => loadUriBytes(saved.localUri!),
  };
}

export type SavedClipCover = Pick<
  PickedClipCover,
  | 'id'
  | 'label'
  | 'filename'
  | 'contentType'
  | 'width'
  | 'height'
  | 'localUri'
  | 'byteSize'
>;

/** Rehydrates a still-available custom cover for a local draft. */
export function restoreSavedClipCover(
  saved: SavedClipCover | null | undefined,
): PickedClipCover | null {
  if (!saved?.localUri) return null;
  return {
    ...saved,
    previewSource: saved.localUri,
    loadBytes: () => loadUriBytes(saved.localUri!),
  };
}

export async function pickClipCover(): Promise<PickedClipCover | null> {
  if (registeredAdapter?.pickCover) return registeredAdapter.pickCover();
  const asset = selectedAsset(
    await launchImageLibrary({
      mediaType: 'photo',
      selectionLimit: 1,
      assetRepresentationMode: 'compatible',
      restrictMimeTypes: ['image/jpeg', 'image/png'],
    }),
  );
  return asset ? coverFromAsset(asset) : null;
}

export async function createVideoUploadFile(
  video: PickedClipVideo,
): Promise<ContentUploadFile> {
  if (video.localUri && video.byteSize) {
    return {
      kind: 'video',
      filename: video.filename,
      contentType: video.contentType,
      byteSize: video.byteSize,
      durationMs: video.durationMs,
      width: video.width,
      height: video.height,
      localUri: video.localUri,
    };
  }
  const bytes = await video.loadBytes();
  if (bytes.byteLength < 1) {
    throw new Error('The selected video is empty. Choose another video.');
  }
  return {
    kind: 'video',
    filename: video.filename,
    contentType: video.contentType,
    byteSize: bytes.byteLength,
    durationMs: video.durationMs,
    width: video.width,
    height: video.height,
    bytes,
  };
}

export async function createCoverUploadFile(
  cover: PickedClipCover,
): Promise<ContentUploadFile> {
  if (cover.localUri && cover.byteSize) {
    return {
      kind: 'image',
      filename: cover.filename,
      contentType: cover.contentType,
      byteSize: cover.byteSize,
      width: cover.width,
      height: cover.height,
      localUri: cover.localUri,
    };
  }
  const bytes = await cover.loadBytes();
  if (bytes.byteLength < 1) {
    throw new Error('The selected cover image is empty. Choose another image.');
  }
  return {
    kind: 'image',
    filename: cover.filename,
    contentType: cover.contentType,
    byteSize: bytes.byteLength,
    width: cover.width,
    height: cover.height,
    bytes,
  };
}
