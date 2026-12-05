import React from 'react';
import Renderer from 'react-test-renderer';
import { useLiveMedia, type LiveMediaPreferences } from './useLiveMedia';
import { joinLiveSession, leaveLiveSession } from './liveApi';

const mockConnect = jest.fn(
  async (_user: { id: string }, token: () => Promise<string>) => token(),
);
const mockDisconnect = jest.fn(async () => undefined);
const mockStart = jest.fn();
const mockStop = jest.fn();
const mockCall = {
  state: { callingState: 'idle' },
  join: jest.fn(async () => undefined),
  leave: jest.fn(async () => {
    mockCall.state.callingState = 'left';
  }),
  camera: {
    disable: jest.fn(async () => undefined),
    selectDirection: jest.fn(async () => undefined),
    enable: jest.fn(async () => undefined),
  },
  microphone: {
    disable: jest.fn(async () => undefined),
    enable: jest.fn(async () => undefined),
  },
};
const mockFindCall = jest.fn(() => mockCall);

jest.mock('@stream-io/video-react-native-sdk', () => ({
  CallingState: { LEFT: 'left' },
  StreamVideoClient: jest.fn().mockImplementation(() => ({
    connectUser: mockConnect,
    disconnectUser: mockDisconnect,
    call: mockFindCall,
  })),
  callManager: {
    start: (config: unknown) => mockStart(config),
    stop: () => mockStop(),
  },
}));
jest.mock('./liveApi', () => ({
  joinLiveSession: jest.fn(),
  leaveLiveSession: jest.fn(async () => undefined),
}));

const viewer = { id: 'profile-id', type: 'personal' as const };
const preferences = {
  current: {
    position: 'back',
    muted: true,
    videoOff: false,
  } satisfies LiveMediaPreferences,
};
const video = {
  callId: 'session-id',
  callType: 'knock_live',
  token: 'restricted-token',
  apiKey: 'api-key',
  userId: 'provider-opaque-id',
};

function Probe({ enabled, host }: { enabled: boolean; host: boolean }) {
  useLiveMedia({
    sessionId: video.callId,
    viewer,
    isHost: host,
    enabled,
    preferences,
  });
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCall.state.callingState = 'idle';
  jest.mocked(joinLiveSession).mockResolvedValue({ video, session: {} as any });
});

it('uses the scoped viewer identity and subscribes with both publishing devices disabled', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(<Probe enabled host={false} />);
  });
  await Renderer.act(async () => {
    await new Promise(resolve => setImmediate(resolve));
  });
  expect(mockConnect).toHaveBeenCalledWith(
    { id: 'provider-opaque-id' },
    expect.any(Function),
  );
  expect(mockFindCall).toHaveBeenCalledWith('knock_live', 'session-id');
  expect(mockCall.join).toHaveBeenCalledWith({ create: false });
  expect(mockCall.camera.disable).toHaveBeenCalled();
  expect(mockCall.microphone.disable).toHaveBeenCalled();
  expect(mockCall.camera.enable).not.toHaveBeenCalled();
  expect(mockCall.microphone.enable).not.toHaveBeenCalled();
  expect(mockStart).toHaveBeenCalledWith({ audioRole: 'listener' });
  await Renderer.act(async () => {
    tree.update(<Probe enabled={false} host={false} />);
  });
  await Renderer.act(async () => {
    await new Promise(resolve => setImmediate(resolve));
  });
  expect(mockCall.leave).toHaveBeenCalledTimes(1);
  expect(leaveLiveSession).toHaveBeenCalledWith('session-id', viewer);
  expect(mockStop).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => {
    tree.unmount();
  });
});

it('starts the host with the chosen camera and mute settings and never ends from local cleanup', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(<Probe enabled host />);
  });
  await Renderer.act(async () => {
    await new Promise(resolve => setImmediate(resolve));
  });
  expect(mockCall.camera.selectDirection).toHaveBeenCalledWith('back', {
    enableCamera: false,
  });
  expect(mockCall.camera.enable).toHaveBeenCalledTimes(1);
  expect(mockCall.microphone.enable).not.toHaveBeenCalled();
  expect(mockStart).toHaveBeenCalledWith({
    audioRole: 'communicator',
    deviceEndpointType: 'speaker',
  });
  await Renderer.act(async () => {
    tree.unmount();
  });
  expect(leaveLiveSession).not.toHaveBeenCalled();
  expect(mockCall.leave).toHaveBeenCalledTimes(1);
});
