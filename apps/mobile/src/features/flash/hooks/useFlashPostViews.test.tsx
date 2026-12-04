import { AppState, type AppStateStatus } from 'react-native';
import Renderer from 'react-test-renderer';
import { getApiToken } from '@/shared/api/client';
import { recordContentFlashView } from '@/shared/api/contentEngagement';
import { useFlashPostViews } from './useFlashPostViews';

jest.mock('@/shared/api/client', () => ({ getApiToken: jest.fn() }));
jest.mock('@/shared/api/contentEngagement', () => ({
  recordContentFlashView: jest.fn(),
}));
jest.mock('@/shared/api/reelAnalytics', () => ({
  createAnalyticsEventId: () => 'view-event',
}));

const originalState = AppState.currentState;
const viewer = { id: 'viewer', type: 'personal' } as const;
const record = jest.mocked(recordContentFlashView);
const token = jest.mocked(getApiToken);
let setVisible: ReturnType<typeof useFlashPostViews>;
let tree: Renderer.ReactTestRenderer;
let appStateChanged: (state: AppStateStatus) => void;

function Probe() {
  setVisible = useFlashPostViews(viewer);
  return null;
}
function tick(ms: number) {
  return Renderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}
function show(...ids: string[]) {
  Renderer.act(() => setVisible(ids));
}
function changeAppState(state: AppStateStatus) {
  Renderer.act(() => {
    AppState.currentState = state;
    appStateChanged(state);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateChanged = listener as typeof appStateChanged;
    return { remove: jest.fn() };
  });
  token.mockReturnValue('auth-token');
  record.mockReset().mockResolvedValue({ recorded: true, viewCount: 1 });
  Renderer.act(() => {
    tree = Renderer.create(<Probe />);
  });
});

afterEach(() => {
  Renderer.act(() => tree.unmount());
  AppState.currentState = originalState;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('requires two continuous seconds and skips a repeated exposure recently confirmed', async () => {
  show('post-1');
  await tick(1_500);
  show('post-2');
  await tick(500);
  expect(record).not.toHaveBeenCalled();

  await tick(1_500);
  expect(record).toHaveBeenCalledTimes(1);
  expect(record).toHaveBeenCalledWith(
    'post-2',
    { eventId: 'view-event', watchedMs: 2_000 },
    viewer,
  );
  show();
  show('post-2');
  await tick(2_000);
  expect(record).toHaveBeenCalledTimes(1);
});

test('backgrounding resets partial visibility and only the foreground exposure counts', async () => {
  show('post-1');
  await tick(1_500);
  changeAppState('background');
  await tick(5_000);
  expect(record).not.toHaveBeenCalled();

  changeAppState('active');
  await tick(1_999);
  expect(record).not.toHaveBeenCalled();
  await tick(1);
  expect(record).toHaveBeenCalledTimes(1);
});

test('keeps the same event ID for a retry and only retries while still visible', async () => {
  record.mockResolvedValueOnce(null);
  show('post-1');
  await tick(2_000);
  await tick(3_000);
  expect(record).toHaveBeenCalledTimes(2);
  expect(record.mock.calls[0]).toEqual(record.mock.calls[1]);

  record.mockResolvedValueOnce(null);
  show('post-2');
  await tick(2_000);
  show();
  await tick(3_000);
  expect(record).toHaveBeenCalledTimes(3);
});

test('never posts a pending exposure under a different signed-in account', async () => {
  show('post-1');
  token.mockReturnValue('new-token');
  await tick(2_000);
  expect(record).not.toHaveBeenCalled();
});
