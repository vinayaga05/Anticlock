import React from 'react';
import { Image, Modal, NativeModules, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Renderer from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { pickChatAlbum } from '../chatMediaPicker';
import {
  ChatAttachmentView,
  ChatAudio,
  ChatVideoPreview,
} from './ChatAttachmentView';
import { ChatDraftReview } from './ChatDraftReview';
import { GroupActions, GroupButton } from './GroupChatUI';
import { GroupComposer, type DraftAttachment } from './GroupComposer';
import { VoiceNoteControls } from './VoiceNoteControls';
import { ChatShareTile } from './ChatShareTile';

jest.mock('react-native-video', () => () => null);
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children,
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: {
    Pan: () => ({
      enabled: jest.fn().mockReturnThis(),
      activeOffsetX: jest.fn().mockReturnThis(),
      failOffsetY: jest.fn().mockReturnThis(),
      maxPointers: jest.fn().mockReturnThis(),
      runOnJS: jest.fn().mockReturnThis(),
      onEnd: jest.fn().mockReturnThis(),
    }),
  },
}));
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('../chatMediaPicker', () => ({
  captureChatMedia: jest.fn(),
  pickChatAlbum: jest.fn(),
  pickChatFile: jest.fn(),
}));
jest.mock('../groupChatClient', () => ({
  createGroupChatId: () => Math.random().toString(16),
  profileKey: (profile: { id: string }) => profile.id,
}));

let renderer: Renderer.ReactTestRenderer;
const control = (title: string) =>
  renderer.root
    .findAllByType(GroupButton)
    .find(button => button.props.title === title);
const action = (label: string) =>
  renderer.root
    .findAllByType(IconButton)
    .find(button => button.props.accessibilityLabel === label);
const withSafeArea = (element: React.ReactElement) => (
  <SafeAreaProvider
    initialMetrics={{
      insets: { top: 48, bottom: 34, left: 0, right: 0 },
      frame: { x: 0, y: 0, width: 390, height: 844 },
    }}
  >
    {element}
  </SafeAreaProvider>
);
const render = (element: React.ReactElement) =>
  Renderer.act(async () => {
    renderer = Renderer.create(withSafeArea(element));
  });
const update = (element: React.ReactElement) =>
  Renderer.act(async () => renderer.update(withSafeArea(element)));

afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('shows all ten share actions and closes the sheet before opening the selected tool', async () => {
  const onLocation = jest.fn();
  const extraActions = [
    { title: 'Location', icon: 'map-pin' as const, onPress: onLocation },
    { title: 'Contact', icon: 'profile' as const, onPress: jest.fn() },
    { title: 'GIFs & stickers', icon: 'sparkles' as const, onPress: jest.fn() },
    { title: 'Poll', icon: 'clipboard-list' as const, onPress: jest.fn() },
    { title: 'Knock content', icon: 'share' as const, onPress: jest.fn() },
  ];
  await render(<GroupComposer text="" attachments={[]} onChangeText={jest.fn()} onAttach={jest.fn()} onRemoveAttachment={jest.fn()} onSend={jest.fn()} attachmentActions={extraActions} />);
  await Renderer.act(async () => action('Add attachment')?.props.onPress());
  const sheet = renderer.root.findByType(GroupActions);
  expect(sheet.props).toMatchObject({ title: 'Share', share: true, visible: true });
  const tiles = renderer.root.findAllByType(ChatShareTile);
  expect(tiles.map(tile => tile.props.action.title)).toEqual([
    'Camera', 'Photos & videos', 'Voice note', 'Audio file', 'Document',
    'Location', 'Contact', 'GIFs & stickers', 'Poll', 'Knock content',
  ]);
  expect(new Set(tiles.map(tile => tile.parent)).size).toBe(Math.ceil(tiles.length / tiles[0].props.columns));
  await Renderer.act(async () => tiles[5].findByType(PressableScale).props.onPress());
  expect(renderer.root.findByType(GroupActions).props.visible).toBe(false);
  if (Platform.OS === 'ios') {
    expect(onLocation).not.toHaveBeenCalled();
    await Renderer.act(async () => renderer.root.findByType(GroupActions).findByType(Modal).props.onDismiss());
  }
  expect(onLocation).toHaveBeenCalledTimes(1);
});

it('keeps media tiles disabled at the attachment limit while rich sharing remains available', async () => {
  await render(<GroupComposer text="" attachments={[{ localId: 'photo-1', name: 'Photo.jpg', uri: 'file:///photo.jpg', type: 'image/jpeg', mediaKind: 'image' }]} attachmentLimit={1} onChangeText={jest.fn()} onAttach={jest.fn()} onRemoveAttachment={jest.fn()} onSend={jest.fn()} attachmentActions={[{ title: 'Location', icon: 'map-pin', onPress: jest.fn() }]} />);
  await Renderer.act(async () => action('Add attachment')?.props.onPress());
  const tiles = renderer.root.findAllByType(ChatShareTile);
  expect(tiles.slice(0, 5).every(tile => tile.findByType(PressableScale).props.disabled)).toBe(true);
  expect(tiles[5].findByType(PressableScale).props.disabled).toBeFalsy();
  await Renderer.act(async () => action('Close menu')?.props.onPress());
  expect(renderer.root.findByType(GroupActions).props.visible).toBe(false);
});

it('adds one album in the reviewed order and preserves individual captions', async () => {
  const photo = {
    name: 'Sunset.jpg',
    type: 'image/jpeg',
    uri: 'file:///photo.jpg',
    mediaKind: 'image',
  };
  const video = {
    name: 'Beach.mp4',
    type: 'video/mp4',
    uri: 'file:///video.mp4',
    mediaKind: 'video',
  };
  jest
    .mocked(pickChatAlbum)
    .mockResolvedValue([photo, video] as DraftAttachment[]);
  const onAttachmentsChange = jest.fn();
  await render(
    <GroupComposer
      text=""
      attachments={[]}
      onChangeText={jest.fn()}
      onAttach={jest.fn()}
      onAttachmentsChange={onAttachmentsChange}
      onRemoveAttachment={jest.fn()}
      onSend={jest.fn()}
    />,
  );
  expect(action('Record voice note')).toBeDefined();
  await Renderer.act(async () => action('Add attachment')?.props.onPress());
  expect(renderer.root.findByType(GroupActions).props.visible).toBe(true);
  await Renderer.act(async () =>
    renderer.root
      .findByType(GroupActions)
      .props.actions.find(
        (item: { title: string }) => item.title === 'Photos & videos',
      )
      .onPress(),
  );
  expect(pickChatAlbum).toHaveBeenCalledWith(10);
  await Renderer.act(async () => {
    renderer.root
      .findAllByType(TextInput)
      .find(
        input => input.props.accessibilityLabel === 'Caption for Sunset.jpg',
      )
      ?.props.onChangeText('Sun over the water');
  });
  await Renderer.act(async () => control('Move later')?.props.onPress());
  await Renderer.act(async () =>
    renderer.root
      .findAllByType(PressableScale)
      .find(node => node.props.accessibilityLabel === 'Preview Beach.mp4')
      ?.props.onPress(),
  );
  await Renderer.act(async () =>
    renderer.root
      .findAllByType(TextInput)
      .find(input => input.props.accessibilityLabel === 'Caption for Beach.mp4')
      ?.props.onChangeText('Listen to the waves'),
  );
  await Renderer.act(async () => control('Add to message')?.props.onPress());
  expect(onAttachmentsChange).toHaveBeenCalledWith([
    expect.objectContaining({ name: video.name, caption: 'Listen to the waves' }),
    expect.objectContaining({
      name: photo.name,
      caption: 'Sun over the water',
    }),
  ]);
});

it('shows actual voice playback progress and pauses it when a chat video begins', async () => {
  const voiceSource = {
    uri: 'https://fixture.invalid/voice.m4a',
    headers: { Authorization: 'Bearer fixture' },
  };
  await render(
    <>
      <ChatAudio
        item={{
          id: 'voice',
          name: 'voice.m4a',
          kind: 'voice_note',
          source: voiceSource,
          durationMs: 60_000,
          waveform: [0, 80, 25, 50],
        }}
      />
      <ChatVideoPreview
        item={{
          id: 'video',
          name: 'video.mp4',
          kind: 'video',
          source: { uri: 'file:///video.mp4' },
        }}
      />
    </>,
  );
  await Renderer.act(async () => action('Play Voice message')?.props.onPress());
  const playingVoice = renderer.root.findByType(Video);
  expect(playingVoice.props).toMatchObject({ paused: false, source: voiceSource });
  await Renderer.act(async () => playingVoice.props.onProgress({ currentTime: 15 }));
  const progress = renderer.root.findAllByType(View).find(node => node.props.accessibilityLabel === 'Voice waveform playback progress');
  expect(progress?.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 25 });
  const waveform = progress?.findAllByType(View).find(node =>
    Array.isArray(node.props.children) && node.props.pointerEvents === 'none',
  );
  const heights = waveform?.props.children.map((bar: React.ReactElement<View['props']>) => StyleSheet.flatten(bar.props.style).height);
  expect(heights).toHaveLength(4);
  expect(heights?.[0]).toBeLessThan(heights?.[2]);
  expect(heights?.[2]).toBeLessThan(heights?.[3]);
  expect(heights?.[3]).toBeLessThan(heights?.[1]);
  expect(renderer.root.findAllByType(Text).some(node => node.props.children === '0:15 / 1:00')).toBe(true);
  await Renderer.act(async () => action('Play video')?.props.onPress());
  const [voice, video] = renderer.root.findAllByType(Video);
  expect(voice.props.paused).toBe(true);
  expect(video.props.paused).toBe(false);
});

it('keeps the playback rail on older voice notes without waveform samples', async () => {
  await render(
    <ChatAudio
      item={{
        id: 'older-voice',
        name: 'voice.m4a',
        kind: 'voice_note',
        durationMs: 4000,
        source: { uri: 'file:///older-voice.m4a' },
      }}
    />,
  );
  const progress = renderer.root.findAllByType(View).find(node => node.props.accessibilityLabel === 'Playback progress');
  expect(progress?.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 0 });
});

it('keeps Send in place and announces its busy state during an upload', async () => {
  const onSend = jest.fn();
  const composer = (busy: boolean) => (
    <GroupComposer
      text="Hello"
      attachments={[]}
      onChangeText={jest.fn()}
      onAttach={jest.fn()}
      onRemoveAttachment={jest.fn()}
      onSend={onSend}
      busy={busy}
    />
  );
  await render(composer(false));
  const send = action('Send message');
  await Renderer.act(async () => send?.props.onPress());
  expect(onSend).toHaveBeenCalledTimes(1);

  await update(composer(true));
  expect(action('Send message')).toBe(send);
  const controlState = send?.findByType(PressableScale).props.accessibilityState;
  expect(controlState).toMatchObject({ busy: true, disabled: true });
});

it('holds native picker results privately until the thread is visible again', async () => {
  const file = {
    name: 'Photo.jpg',
    type: 'image/jpeg',
    uri: 'file:///photo.jpg',
    mediaKind: 'image' as const,
  };
  let applySelection!: (files: [typeof file]) => void;
  jest.mocked(pickChatAlbum).mockReturnValueOnce(
    new Promise(resolve => {
      applySelection = resolve;
    }),
  );
  const composer = (suspended: boolean) => (
    <GroupComposer
      text=""
      attachments={[]}
      onChangeText={jest.fn()}
      onAttach={jest.fn()}
      onRemoveAttachment={jest.fn()}
      onSend={jest.fn()}
      suspended={suspended}
    />
  );
  await render(composer(false));
  await Renderer.act(async () =>
    renderer.root
      .findByType(GroupActions)
      .props.actions.find(
        (item: { title: string }) => item.title === 'Photos & videos',
      )
      .onPress(),
  );
  await update(composer(true));
  await Renderer.act(async () => applySelection([file]));
  expect(renderer.root.findByType(ChatDraftReview).props.review).toBeNull();
  await update(composer(false));
  expect(
    renderer.root.findByType(ChatDraftReview).props.review.files[0],
  ).toMatchObject(file);
});

it('preserves authorization headers on native image sources', async () => {
  const source = {
    uri: 'https://fixture.invalid/private-preview',
    headers: { Authorization: 'Bearer fixture' },
  };
  await render(
    <ChatAttachmentView
      items={[{ id: 'image', name: 'Album photo', kind: 'image', source }]}
    />,
  );
  expect(renderer.root.findByType(Image).props.source).toEqual([source]);
});

it('opens an album from the remaining-count tile and lets viewers reach every photo', async () => {
  const items = Array.from({ length: 6 }, (_, index) => ({
    id: `photo-${index}`,
    name: `Photo ${index + 1}`,
    kind: 'image' as const,
    source: { uri: `file:///photo-${index}.jpg` },
  }));
  await render(<ChatAttachmentView items={items} />);
  expect(renderer.root.findAllByType(Image)).toHaveLength(4);
  const openAlbum = renderer.root.findAllByType(PressableScale).find(
    node => node.props.accessibilityLabel === 'Open album, 2 more',
  );
  await Renderer.act(async () => openAlbum?.props.onPress());
  expect(renderer.root.findAllByType(Image).at(-1)?.props.accessibilityLabel).toBe('Photo 4');
  await Renderer.act(async () => control('Next')?.props.onPress());
  await Renderer.act(async () => control('Next')?.props.onPress());
  expect(renderer.root.findAllByType(Image).at(-1)?.props.accessibilityLabel).toBe('Photo 6');
  expect(control('Next')?.props.disabled).toBe(true);
  await update(<ChatAttachmentView items={items.slice(1)} />);
  expect(renderer.root.findAllByType(Image).at(-1)?.props.accessibilityLabel).toBe('Photo 6');
  await update(<ChatAttachmentView items={items.slice(0, -1)} />);
  expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
});

it('keeps the platform permission action mounted through temporary suspension and cancels on blur', async () => {
  const composer = (suspended: boolean, focused: boolean) => (
    <GroupComposer
      text=""
      attachments={[]}
      onChangeText={jest.fn()}
      onAttach={jest.fn()}
      onRemoveAttachment={jest.fn()}
      onSend={jest.fn()}
      suspended={suspended}
      focused={focused}
    />
  );
  await render(composer(false, true));
  await Renderer.act(async () => action('Record voice note')?.props.onPress());
  await update(composer(true, true));
  expect(renderer.root.findAllByType(VoiceNoteControls)).toHaveLength(1);
  await update(composer(true, false));
  expect(renderer.root.findAllByType(VoiceNoteControls)).toHaveLength(0);
});

it('can pause, resume and preview a private recording before attaching it', async () => {
  jest.useFakeTimers();
  const recorder = {
    start: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    resume: jest.fn().mockResolvedValue(undefined),
    finish: jest.fn().mockResolvedValue({
      uri: 'file:///voice.m4a',
      durationMs: 750,
      fileSize: 4300,
    }),
    discard: jest.fn().mockResolvedValue(undefined),
  };
  Object.defineProperty(NativeModules, 'KnockVoiceNotes', {
    configurable: true,
    value: recorder,
  });
  const onAttach = jest.fn();
  try {
    await render(
      <VoiceNoteControls onCancel={jest.fn()} onAttach={onAttach} />,
    );
    await Renderer.act(async () => jest.advanceTimersByTime(500));
    await Renderer.act(async () => action('Pause recording')?.props.onPress());
    await Renderer.act(async () => action('Resume recording')?.props.onPress());
    await Renderer.act(async () => control('Preview')?.props.onPress());
    expect(onAttach).not.toHaveBeenCalled();
    await Renderer.act(async () => control('Use voice note')?.props.onPress());
    expect(recorder.pause).toHaveBeenCalledTimes(1);
    expect(recorder.resume).toHaveBeenCalledTimes(1);
    expect(onAttach).toHaveBeenCalledWith(
      expect.objectContaining({ mediaKind: 'voice_note', durationMs: 750 }),
    );
  } finally {
    Reflect.deleteProperty(NativeModules, 'KnockVoiceNotes');
  }
});
