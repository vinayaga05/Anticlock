import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { BackHandler } from 'react-native';
import { useVideoViewerNavigation } from './useVideoViewerNavigation';

const mockDispatch = jest.fn();
let mockFocused = true;
let mockIndex = 1;
let mockSheet = { hostKey: 'viewer', open: false, closing: false, requestClose: jest.fn() };
let mockPrevent: { enabled: boolean; close: () => void };
let mockHardwareBack: () => boolean;
const mockNavigation = {
  dispatch: mockDispatch, isFocused: () => mockFocused,
  getState: () => ({ key: 'root', type: 'stack', index: mockIndex, routes: mockIndex
    ? [{ key: 'search', name: 'Search' }, { key: 'viewer', name: 'SharedClip' }]
    : [{ key: 'viewer', name: 'SharedClip' }] }),
};
jest.mock('@react-navigation/native', () => ({
  StackActions: jest.requireActual('@react-navigation/routers').StackActions,
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: 'viewer', name: 'SharedClip' }),
  useFocusEffect: (callback: () => unknown) => require('react').useEffect(callback, [callback]),
  usePreventRemove: (enabled: boolean, close: () => void) => { mockPrevent = { enabled, close }; },
}));
jest.mock('@/shared/store/commentsSheetStore', () => ({
  useCommentsSheetStore: Object.assign((select: Function) => select(mockSheet), { getState: () => mockSheet }),
}));
let back: () => void;
let tree: Renderer.ReactTestRenderer;
function Probe({ prepare }: { prepare?: () => Promise<unknown> }) {
  back = useVideoViewerNavigation('PlayFeed', prepare).goBack;
  return null;
}
beforeEach(() => {
  jest.clearAllMocks(); mockFocused = true; mockIndex = 1;
  mockSheet = { hostKey: 'viewer', open: false, closing: false, requestClose: jest.fn() };
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, callback) => {
    mockHardwareBack = callback as () => boolean;
    return { remove: jest.fn() };
  });
  act(() => { tree = Renderer.create(<Probe />); });
});
afterEach(() => { act(() => tree.unmount()); jest.restoreAllMocks(); });

it('uses the same one-route pop for the header and Android system Back', () => {
  act(() => back());
  expect(mockDispatch).toHaveBeenLastCalledWith({ type: 'POP', payload: { count: 1 }, target: 'root', source: 'viewer' });
  mockDispatch.mockClear();
  act(() => { expect(mockHardwareBack()).toBe(true); });
  expect(mockDispatch).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenLastCalledWith({ type: 'POP', payload: { count: 1 }, target: 'root', source: 'viewer' });
});

it('closes comments before navigating for header, Android Back, and iOS removal', () => {
  mockSheet.open = true;
  act(() => tree.update(<Probe />));
  expect(mockPrevent.enabled).toBe(true);
  act(() => { back(); mockHardwareBack(); mockPrevent.close(); });
  expect(mockSheet.requestClose).toHaveBeenCalledTimes(3);
  expect(mockDispatch).not.toHaveBeenCalled();
  mockSheet.open = false; mockSheet.closing = true;
  act(() => back());
  expect(mockDispatch).not.toHaveBeenCalled();
});

it('bounds a pending return to one pop even if Back is pressed repeatedly', async () => {
  let finish!: () => void;
  const prepare = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  act(() => tree.update(<Probe prepare={prepare} />));
  act(() => { back(); back(); mockHardwareBack(); });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(mockDispatch).not.toHaveBeenCalled();
  await act(async () => { finish(); });
  expect(mockDispatch).toHaveBeenCalledTimes(1);
});

it('does not pop a new screen if the asynchronous handoff loses focus', async () => {
  let finish!: () => void;
  act(() => tree.update(<Probe prepare={() => new Promise<void>(resolve => { finish = resolve; })} />));
  act(() => back()); mockFocused = false;
  await act(async () => { finish(); });
  expect(mockDispatch).not.toHaveBeenCalled();
});

it('uses a replacement fallback when no previous screen exists', () => {
  mockIndex = 0;
  act(() => back());
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'REPLACE', payload: { name: 'Main', params: { screen: 'PlayFeed' } } }));
});
