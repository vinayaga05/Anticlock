import React from 'react';
import Renderer from 'react-test-renderer';
import { Keyboard } from 'react-native';
import { SearchBar } from './SearchBar';
import { PressableScale } from './PressableScale';
const mockOpenAssistant = jest.fn();
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: { getState: () => ({ openAssistant: mockOpenAssistant }) },
}));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('./AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('./PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
let tree: Renderer.ReactTestRenderer;
beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {}); });
afterEach(() => { Renderer.act(() => tree.unmount()); jest.restoreAllMocks(); });
it('opens Genie in voice mode when a screen provides no custom microphone action', () => {
  Renderer.act(() => { tree = Renderer.create(<SearchBar />); });
  const mic = tree.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === 'Open Genie')!;
  Renderer.act(() => mic.props.onPress());
  expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
  expect(mockOpenAssistant).toHaveBeenCalledWith({ voiceMode: true });
});
it('preserves a screen-specific voice action without opening Genie twice', () => {
  const action = jest.fn();
  Renderer.act(() => { tree = Renderer.create(<SearchBar onVoicePress={action} />); });
  Renderer.act(() => tree.root.findAllByType(PressableScale)[0].props.onPress());
  expect(action).toHaveBeenCalledTimes(1);
  expect(mockOpenAssistant).not.toHaveBeenCalled();
});
