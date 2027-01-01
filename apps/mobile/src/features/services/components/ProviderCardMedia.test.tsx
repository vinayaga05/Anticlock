import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
let client: QueryClient;
import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { AppState, Image, Linking, Text, View } from 'react-native';
import { ProviderCardMedia } from './ProviderCardMedia';
import { HealthcarePhotoPlaceholder } from './HealthcarePhotoPlaceholder';
import { ProviderRatingAndPhotoCredit, type ProviderPhotoCredit } from './ProviderPhotoAttribution';
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));
jest.mock('react-native-video', () => ({
  __esModule: true,
  default: 'native-video',
  ViewType: { TEXTURE: 1 },
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
let tree: Renderer.ReactTestRenderer;
let stateChanged: (state: string) => void;
const props = {
  imageUrl: 'https://cdn/cover.jpg',
  fallbackImageUrl: 'https://cdn/avatar.jpg',
  videoUrl: 'https://cdn/intro.mp4',
  active: true,
  name: 'Doctor',
};
const update = (overrides = {}) =>
  act(() => {
    const view = (
      <QueryClientProvider client={client}>
        <ProviderCardMedia {...props} {...overrides} />
      </QueryClientProvider>
    );
    if (!tree) tree = Renderer.create(view);
    else tree.update(view);
  });
const videos = () => tree.root.findAllByType('native-video' as any);
beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  (apiRequest as jest.Mock).mockReset();
  mockFocused = true;
  tree = undefined as any;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    stateChanged = handler as any;
    return { remove: jest.fn() };
  });
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
test('keeps the image until the first frame and uses a stable, muted looping source', () => {
  update();
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.imageUrl);
  const video = videos()[0];
  expect(video.props).toMatchObject({
    muted: true,
    repeat: true,
    controls: false,
    playInBackground: false,
    playWhenInactive: false,
  });
  const source = video.props.source;
  act(() => video.props.onReadyForDisplay());
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(videos()[0].props.source).toBe(source);
});
test('does not mount off-screen media and releases it on blur or background', () => {
  update({ active: false });
  expect(videos()).toHaveLength(0);
  update();
  expect(videos()).toHaveLength(1);
  mockFocused = false;
  update();
  expect(videos()).toHaveLength(0);
  mockFocused = true;
  update();
  expect(videos()).toHaveLength(1);
  act(() => stateChanged('background'));
  expect(videos()).toHaveLength(0);
  act(() => stateChanged('active'));
  expect(videos()).toHaveLength(1);
});
test('failed video falls back to the image; a failed cover falls back to the avatar', () => {
  update();
  act(() => {
    videos()[0].props.onError();
    jest.advanceTimersByTime(1);
  });
  expect(videos()).toHaveLength(0);
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.imageUrl);
  act(() => {
    tree.root.findByType(Image).props.onError();
    jest.advanceTimersByTime(1);
  });
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.fallbackImageUrl);
});
test('slow video and providers without videos retain their image', () => {
  update();
  act(() => jest.advanceTimersByTime(10_001));
  expect(videos()).toHaveLength(0);
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.imageUrl);
  update({ videoUrl: undefined });
  expect(videos()).toHaveLength(0);
});

test('keeps the hospital placeholder visible if the listing image fails', () => {
  update({ videoUrl: undefined, fallbackImageUrl: '', placeholder: <HealthcarePhotoPlaceholder hospital /> });
  const image = tree.root.findByType(Image);
  act(() => {
    image.props.onError();
    jest.advanceTimersByTime(1);
  });
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(tree.root.findAllByProps({ testID: 'hospital-photo-placeholder' }).length).toBeGreaterThan(0);
});

test('late callbacks from a scrolled-away player cannot reveal or fail its replacement', () => {
  update();
  const old = videos()[0].props;
  update({ active: false });
  update();
  act(() => {
    old.onReadyForDisplay();
    old.onError();
  });
  expect(videos()).toHaveLength(1);
  expect(tree.root.findAllByType(Image)).toHaveLength(1);
  act(() => videos()[0].props.onReadyForDisplay());
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
});

const id = 'a0000000-0000-4000-8000-000000000001';
const missing = {
  providerId: id,
  videoUrl: undefined,
  imageUrl: 'bad url',
  fallbackImageUrl: '',
};
const google = {
  enabled: true,
  photoUri: 'https://lh3.googleusercontent.com/place',
  googleMapsUri: 'https://maps.google.com/',
  authorAttributions: [{ displayName: 'Reviewer' }],
};
async function settle() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(220);
  });
}
test('loads a visible place photo only after both local images fail and shares the detail result', async () => {
  (apiRequest as jest.Mock).mockResolvedValue(google);
  const input = { providerId: id, videoUrl: undefined };
  update(input);
  act(() => {
    tree.root.findByType(Image).props.onError();
    jest.advanceTimersByTime(1);
  });
  await settle();
  expect(apiRequest).not.toHaveBeenCalled();
  act(() => {
    tree.root.findByType(Image).props.onError();
    jest.advanceTimersByTime(1);
  });
  await settle();
  expect(tree.root.findByType(Image).props.source.uri).toBe(google.photoUri);
  expect(JSON.stringify(tree.toJSON())).toContain('Reviewer');
  update({ ...input, detail: true });
  expect(tree.root.findByType(Image).props.source.uri).toBe(google.photoUri);
  expect(apiRequest).toHaveBeenCalledTimes(1);
  act(() => {
    tree.root.findByType(Image).props.onError();
    jest.advanceTimersByTime(1);
  });
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  await settle();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
test('a listing shows the selected photo credit with its rating and leaves the image clean', () => {
  const source = 'https://maps.google.com/?photo=1';
  const author = 'Alexandria Medical Photography Associates';
  const authorPage = 'https://maps.google.com/?author=1';
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const renderWithPhotoCredit = (media: React.ReactNode, photo?: ProviderPhotoCredit) => (
    <View>
      <View testID="thumbnail">{media}</View>
      <ProviderRatingAndPhotoCredit
        rating={<Text>4.2 ★ · Google Maps</Text>}
        googleRatingShown
        photo={photo}
      />
    </View>
  );
  update({
    imageUrl: props.imageUrl,
    fallbackImageUrl: '',
    videoUrl: undefined,
    directoryPhoto: {
      src: 'https://example.test/directory.jpg',
      googleMapsUri: source,
      authorAttributions: [{ displayName: author, uri: authorPage }],
    },
    renderWithPhotoCredit,
  });
  const links = () => tree.root.findAllByType(Text).filter(node => node.props.accessibilityRole === 'link');
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.imageUrl);
  expect(links()).toHaveLength(0);
  act(() => {
    tree.root.findByType(Image).props.onError();
    jest.advanceTimersByTime(1);
  });
  const thumbnail = tree.root.findAllByProps({ testID: 'thumbnail' })[0];
  expect(thumbnail.findByType(Image).props.source.uri).toBe('https://example.test/directory.jpg');
  expect(thumbnail.findAllByType(Text).some(node => node.props.accessibilityRole === 'link')).toBe(false);
  expect(links().map(link => link.props.children)).toEqual(['Photo', author]);
  for (const link of links()) {
    act(() => link.props.onPress({ stopPropagation: jest.fn() }));
  }
  expect(open.mock.calls).toEqual([[source], [authorPage]]);
  act(() => tree.root.findByType(Image).props.onError());
  expect(links()).toHaveLength(0);
});
test('a listing with a Google photo and no rating identifies the photo source', () => {
  update({
    imageUrl: '',
    fallbackImageUrl: '',
    videoUrl: undefined,
    directoryPhoto: {
      src: 'https://example.test/directory.jpg',
      googleMapsUri: 'https://maps.google.com/?photo=1',
      authorAttributions: [],
    },
    renderWithPhotoCredit: (media: React.ReactNode, photo?: ProviderPhotoCredit) => (
      <View>
        {media}
        <ProviderRatingAndPhotoCredit photo={photo} />
      </View>
    ),
  });
  expect(tree.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link')?.props.children).toBe('Google Maps');
});
test('skips hidden profiles, playable video and demo IDs; a new provider never shows the last photo', async () => {
  (apiRequest as jest.Mock).mockResolvedValue(google);
  update({ ...missing, visible: false });
  await settle();
  update({ ...missing, videoUrl: props.videoUrl });
  await settle();
  expect(apiRequest).not.toHaveBeenCalled();
  act(() => {
    videos()[0].props.onError();
    jest.advanceTimersByTime(1);
  });
  await settle();
  expect(tree.root.findByType(Image).props.source.uri).toBe(google.photoUri);
  update({ ...missing, providerId: 'demo' });
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  await settle();
  expect(apiRequest).toHaveBeenCalledTimes(1);
  update({ ...missing, imageUrl: props.imageUrl });
  expect(tree.root.findByType(Image).props.source.uri).toBe(props.imageUrl);
});
test('an unavailable Google service leaves the placeholder without retries', async () => {
  (apiRequest as jest.Mock).mockRejectedValue(new Error('offline'));
  update(missing);
  await settle();
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
