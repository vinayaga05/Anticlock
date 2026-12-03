jest.mock('./ScrollToTopButton', () => ({ ScrollToTopButton: () => null }));
import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Keyboard, TextInput } from 'react-native';
import { KeyboardAwareScrollView } from './KeyboardAwareScrollView';

const mockScrollTo = jest.fn();
let mockViewportHeight = 800;
let mockInputY = 690;
let mockFocused: any;
const mockListeners: Record<string, (event: any) => void> = {};
jest.mock('react-native', () => {
  const native = jest.requireActual('react-native');
  const React = require('react');
  return {
    Keyboard: native.Keyboard,
    TextInput: native.TextInput,
    Platform: native.Platform,
    StyleSheet: native.StyleSheet,
    ScrollView: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        scrollTo: mockScrollTo,
        getNativeScrollRef: () => ({
          measureInWindow: (callback: any) => callback(0, 0, 400, mockViewportHeight),
        }),
      }));
      return React.createElement('keyboard-scroll', props);
    }),
  };
});
let tree: Renderer.ReactTestRenderer;
const host = () => tree.root.findByType('keyboard-scroll' as any);
beforeEach(() => {
  jest.useFakeTimers();
  mockScrollTo.mockClear();
  mockViewportHeight = 800;
  mockInputY = 690;
  mockFocused = { measureInWindow: (cb: any) => cb(0, mockInputY, 200, 48) };
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => mockFocused);
  jest.spyOn(Keyboard, 'metrics').mockReturnValue(undefined);
  jest.spyOn(Keyboard, 'addListener').mockImplementation((name: any, cb: any) => {
    mockListeners[name] = cb;
    return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
  });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
function focusAndShow() {
  act(() => {
    host().props.onFocus({});
    mockListeners.keyboardDidShow({ endCoordinates: { screenY: 500 } });
    jest.runOnlyPendingTimers();
  });
  act(() => jest.runOnlyPendingTimers());
}
test('adds only the covered viewport space and scrolls the focused input above the keyboard', () => {
  act(() => { tree = Renderer.create(<KeyboardAwareScrollView contentContainerStyle={{ paddingBottom: 24 }} />); });
  focusAndShow();
  expect(mockScrollTo).toHaveBeenCalledWith({ y: 254, animated: true });
  expect(host().props.contentContainerStyle[1]).toEqual({ paddingBottom: 340 });
  act(() => mockListeners.keyboardDidHide({}));
  expect(host().props.contentContainerStyle[1]).toBe(false);
});
test('focusing a lower field with the keyboard open reveals it without adding keyboard height twice', () => {
  mockViewportHeight = 500;
  mockInputY = 120;
  act(() => { tree = Renderer.create(<KeyboardAwareScrollView />); });
  focusAndShow();
  expect(mockScrollTo).not.toHaveBeenCalled();
  expect(host().props.contentContainerStyle[1]).toEqual({ paddingBottom: 16 });
  mockInputY = 600;
  act(() => { host().props.onFocus({}); jest.runOnlyPendingTimers(); });
  expect(mockScrollTo).toHaveBeenCalledWith({ y: 164, animated: true });
});
test('horizontal lists do not register keyboard avoidance or move their content', () => {
  act(() => { tree = Renderer.create(<KeyboardAwareScrollView horizontal />); });
  expect(Keyboard.addListener).not.toHaveBeenCalled();
  act(() => { host().props.onFocus({}); jest.runOnlyPendingTimers(); });
  expect(mockScrollTo).not.toHaveBeenCalled();
});
