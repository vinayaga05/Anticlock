import type { Channel } from 'stream-chat';
import { NativeModules } from 'react-native';
import {
  exportDirectChat,
  loadDirectHistoryPage,
  markDirectHistoryCleared,
  readStarredMessageIds,
  setMessageStar,
} from './directChatHistory';

const mockValues = new Map<string, string | number>();
const mockSaveDocuments = jest.fn();
jest.mock('./groupDocuments', () => ({
  encodeFile: async (blob: Blob) =>
    Buffer.from(await blob.arrayBuffer()).toString('base64'),
}));
jest.mock('@/shared/api/client', () => ({
  getApiToken: () => 'signed-in-fixture',
}));
jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockValues.get(key),
    getNumber: (key: string) => mockValues.get(key),
    set: (key: string, value: string | number) => mockValues.set(key, value),
    remove: (key: string) => mockValues.delete(key),
  },
}));
jest.mock('@react-native-documents/picker', () => ({
  saveDocuments: (...args: unknown[]) => mockSaveDocuments(...args),
  isErrorWithCode: () => false,
  errorCodes: { OPERATION_CANCELED: 'cancelled' },
}));

const viewer = { id: 'viewer-id', type: 'business' } as const;
const cid = 'messaging:chat-id';
const sent = (id: string, created_at: string, extra = {}) => ({
  id,
  type: 'regular',
  text: id,
  created_at,
  ...extra,
});

function conversation(post: jest.Mock) {
  const client = {
    post,
    userID: 'stream-viewer',
    baseURL: 'https://chat.invalid',
  };
  return {
    id: 'chat-id',
    type: 'messaging',
    cid,
    getClient: () => client,
  } as unknown as Channel;
}

beforeEach(() => {
  mockValues.clear();
  mockSaveDocuments.mockReset();
});

it('keeps stars private to each identity and drops them when that identity clears chat', () => {
  const other = { id: viewer.id, type: 'personal' } as const;
  setMessageStar(viewer, cid, 'business-star', true);
  setMessageStar(other, cid, 'personal-star', true);
  setMessageStar(viewer, 'messaging:other', 'other-chat-star', true);

  markDirectHistoryCleared(viewer, cid, 100);

  expect(readStarredMessageIds(viewer, cid)).toEqual([]);
  expect(readStarredMessageIds(other, cid)).toEqual(['personal-star']);
  expect(readStarredMessageIds(viewer, 'messaging:other')).toEqual([
    'other-chat-star',
  ]);
});

it('filters cleared, deleted and shadow-moderated messages from visible history', async () => {
  const before = '2026-12-01T00:00:00.000Z';
  const after = '2026-12-03T00:00:00.000Z';
  markDirectHistoryCleared(viewer, cid, Date.parse('2026-12-02T00:00:00Z'));
  const post = jest.fn().mockResolvedValue({
    channel: { cid },
    messages: [
      sent('visible', after),
      sent('for-me', after, { deleted_for_me: true }),
      sent('moderated', after, { shadowed: true }),
      sent('deleted', after, { deleted_at: after }),
      sent('cleared', before),
    ],
  });

  const page = await loadDirectHistoryPage(
    conversation(post),
    viewer,
    'previous-cursor',
  );

  expect(page.messages.map(message => message.id)).toEqual(['visible']);
  expect(page.before).toBeUndefined();
  expect(post).toHaveBeenCalledWith(
    'https://chat.invalid/channels/messaging/chat-id/query',
    expect.objectContaining({
      watch: false,
      messages: { limit: 50, id_lt: 'previous-cursor' },
    }),
  );
});

it('exports paged Unicode text to a file and discards the temporary copy', async () => {
  const latest = Array.from({ length: 50 }, (_, offset) =>
    sent(
      `message-${offset}`,
      new Date(Date.UTC(2026, 11, 3, 0, 0, offset)).toISOString(),
    ),
  );
  const post = jest
    .fn()
    .mockResolvedValueOnce({
      channel: { cid },
      messages: [...latest].reverse(),
    })
    .mockResolvedValueOnce({
      channel: { cid },
      messages: [sent('old', '2026-12-01T00:00:00Z', { text: 'வணக்கம் 👋' })],
    });
  const stage = jest
    .fn()
    .mockResolvedValue({ id: 'temp-id', uri: 'file:///temporary/chat.txt' });
  const discard = jest.fn().mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(
    NativeModules,
    'KnockGroupDocuments',
  );
  Object.defineProperty(NativeModules, 'KnockGroupDocuments', {
    configurable: true,
    value: { stage, discard },
  });

  try {
    await exportDirectChat(conversation(post), 'Contact', viewer);
    const [filename, data] = stage.mock.calls[0] as [string, string];
    const text = Buffer.from(data, 'base64').toString('utf-8');
    expect(post).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      expect.objectContaining({ messages: { limit: 50, id_lt: 'message-0' } }),
    );
    expect(filename).toBe('Knock chat.txt');
    expect(text).toContain('வணக்கம் 👋');
    expect(text.indexOf('வணக்கம் 👋')).toBeLessThan(text.indexOf('message-0'));
    expect(mockSaveDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: 'text/plain' }),
    );
    expect(discard).toHaveBeenCalledWith('temp-id');
  } finally {
    if (original)
      Object.defineProperty(NativeModules, 'KnockGroupDocuments', original);
    else Reflect.deleteProperty(NativeModules, 'KnockGroupDocuments');
  }
});
