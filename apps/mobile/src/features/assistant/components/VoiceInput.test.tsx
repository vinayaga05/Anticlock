import React from 'react';
import Renderer from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import { VoiceInput } from './VoiceInput';
const mockStart = jest.fn().mockResolvedValue(true);
const mockReset = jest.fn().mockResolvedValue(undefined);
const mockSpeech: any = {
  available: false, listening: false, isConfirm: false, state: 'idle',
  startListening: mockStart, reset: mockReset,
};
jest.mock('@/features/assistant/hooks/useSpeechRecognition', () => ({ useSpeechRecognition: () => mockSpeech }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  withRepeat: (value: any) => value,
}));
let tree: Renderer.ReactTestRenderer;
const props = { value: '', onChangeText: jest.fn(), onSubmit: jest.fn(), sending: false };
beforeEach(() => { jest.clearAllMocks(); mockSpeech.available = false; mockSpeech.state = 'idle'; });
afterEach(() => Renderer.act(() => tree.unmount()));
it('allows the microphone to request permission instead of silently disabling it', async () => {
  Renderer.act(() => { tree = Renderer.create(<VoiceInput {...props} />); });
  const mic = tree.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === 'Start voice input')!;
  expect(mic.props.disabled).toBe(false);
  await Renderer.act(async () => { await mic.props.onPress(); });
  expect(mockStart).toHaveBeenCalledTimes(1);
});
it('starts a voice-mode search entry once without waiting for an availability probe', () => {
  Renderer.act(() => { tree = Renderer.create(<VoiceInput {...props} autoStartListening />); });
  expect(mockStart).toHaveBeenCalledTimes(1);
  mockSpeech.available = true;
  Renderer.act(() => tree.update(<VoiceInput {...props} autoStartListening />));
  expect(mockStart).toHaveBeenCalledTimes(1);
});
