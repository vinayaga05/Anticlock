import React from 'react';
import Renderer from 'react-test-renderer';
import type { GroupMessageReactionSummary } from '@anticlock/contracts';
import type { LiveContentEvent } from '@/shared/realtime/contentStream';
import { useGroupMessageReactions } from './useGroupMessageReactions';

const mockRead = jest.fn();
const mockWrite = jest.fn();
let mockEvent: (event: LiveContentEvent) => void;
jest.mock('./groupChatClient', () => ({
  groupChatClient: {
    reactionsForMessages: (...args: unknown[]) => mockRead(...args),
    setReaction: (...args: unknown[]) => mockWrite(...args),
  },
}));
jest.mock('@/shared/realtime/contentStream', () => ({
  subscribeLiveContent: (listener: typeof mockEvent) => {
    mockEvent = listener;
    return jest.fn();
  },
}));

const viewer = { type: 'personal' as const, id: 'viewer' };
const original: GroupMessageReactionSummary = {
  counts: { like: 3, wow: 2 },
  viewerReaction: 'like',
};
const loved: GroupMessageReactionSummary = {
  counts: { like: 2, wow: 2, love: 1 },
  viewerReaction: 'love',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let result: ReturnType<typeof useGroupMessageReactions>;
let renderer: Renderer.ReactTestRenderer;
function Probe({
  ids = ['message'],
  joined = 1,
  enabled = true,
}: {
  ids?: string[];
  joined?: number;
  enabled?: boolean;
}) {
  result = useGroupMessageReactions('group', viewer, ids, enabled, joined);
  return null;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockRead.mockReset().mockResolvedValue({ reactions: { message: original } });
  mockWrite.mockReset();
});
afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  jest.useRealTimers();
});

const mount = (props?: React.ComponentProps<typeof Probe>) =>
  Renderer.act(async () => {
    renderer = Renderer.create(<Probe {...props} />);
  });

test('polls a bounded de-duplicated set of rows, refreshing on relevant live events only while enabled', async () => {
  const ids = [
    'message',
    ...Array.from({ length: 120 }, (_, i) => `message-${i}`),
    'message',
  ];
  await mount({ ids });
  expect(mockRead.mock.calls[0]?.[2]).toHaveLength(100);
  expect(mockRead.mock.calls[0]?.[2]).toContain('message');
  expect(result.reactionsById.message).toEqual(original);
  await Renderer.act(async () => {
    mockEvent({
      type: 'group.changed',
      groupProfile: { ...viewer, id: 'elsewhere' },
    });
  });
  expect(mockRead).toHaveBeenCalledTimes(1);
  await Renderer.act(async () =>
    mockEvent({ type: 'group.changed', groupProfile: viewer }),
  );
  expect(mockRead).toHaveBeenCalledTimes(2);
  await Renderer.act(async () => jest.advanceTimersByTime(15_000));
  expect(mockRead).toHaveBeenCalledTimes(3);
  await Renderer.act(async () =>
    renderer.update(<Probe ids={ids} enabled={false} />),
  );
  await Renderer.act(async () => jest.advanceTimersByTime(30_000));
  expect(mockRead).toHaveBeenCalledTimes(3);
  expect(result.reactionsById).toEqual({});
});

test('shows a replacement instantly and queues a removal without racing stale results', async () => {
  await mount();
  const astronaut = 'U+1F9D1-U+1F3FE-U+200D-U+1F680';
  const custom = { counts: { like: 2, wow: 2, [astronaut]: 1 }, viewerReaction: astronaut } as const;
  const oldPoll = deferred<{
    reactions: Record<string, GroupMessageReactionSummary>;
  }>();
  const write = deferred<{ reaction: GroupMessageReactionSummary }>();
  const removal = { counts: { like: 2, wow: 2 }, viewerReaction: null };
  mockRead.mockReturnValueOnce(oldPoll.promise);
  mockWrite
    .mockReturnValueOnce(write.promise)
    .mockResolvedValueOnce({ reaction: removal });
  await Renderer.act(async () =>
    mockEvent({ type: 'group.changed', groupProfile: viewer }),
  );
  await Renderer.act(async () => {
    result.toggleReaction('message', astronaut);
  });
  expect(result.reactionsById.message).toEqual(custom);
  expect(mockWrite).toHaveBeenCalledWith('group', 'message', viewer, astronaut);
  await Renderer.act(async () => {
    result.toggleReaction('message', astronaut);
  });
  expect(result.reactionsById.message).toEqual(removal);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => write.resolve({ reaction: custom }));
  expect(mockWrite).toHaveBeenLastCalledWith('group', 'message', viewer, null);
  await Renderer.act(async () =>
    oldPoll.resolve({ reactions: { message: original } }),
  );
  expect(result.reactionsById.message).toEqual(removal);
});

test('rolls back an unsuccessful optimistic reaction to the history summary and exposes the error', async () => {
  mockRead.mockResolvedValue({ reactions: {} });
  const write = deferred<{ reaction: GroupMessageReactionSummary }>();
  mockWrite.mockReturnValueOnce(write.promise);
  await mount();
  await Renderer.act(async () => {
    result.toggleReaction('message', 'love', original);
  });
  expect(result.reactionsById.message).toEqual(loved);
  const error = new Error('Try again');
  await Renderer.act(async () => write.reject(error));
  expect(result.reactionsById.message).toEqual(original);
  expect(result.error).toBe(error);
  await Renderer.act(async () => result.clearError());
  expect(result.error).toBeNull();
});

test('discards previous membership data and queued changes when the viewer rejoins', async () => {
  await mount();
  const previousRead = deferred<{
    reactions: Record<string, GroupMessageReactionSummary>;
  }>();
  const previousWrite = deferred<{ reaction: GroupMessageReactionSummary }>();
  mockRead
    .mockReturnValueOnce(previousRead.promise)
    .mockResolvedValue({ reactions: {} });
  mockWrite.mockReturnValueOnce(previousWrite.promise);
  await Renderer.act(async () =>
    mockEvent({ type: 'group.changed', groupProfile: viewer }),
  );
  await Renderer.act(async () => {
    result.toggleReaction('message', 'love');
    result.toggleReaction('message', 'sad');
  });
  await Renderer.act(async () => renderer.update(<Probe joined={2} />));
  expect(mockRead.mock.calls[1]?.[3].aborted).toBe(true);
  expect(result.reactionsById).toEqual({});
  await Renderer.act(async () => {
    previousRead.resolve({ reactions: { message: original } });
    previousWrite.resolve({ reaction: loved });
  });
  expect(result.reactionsById).toEqual({});
  expect(mockWrite).toHaveBeenCalledTimes(1);
});
