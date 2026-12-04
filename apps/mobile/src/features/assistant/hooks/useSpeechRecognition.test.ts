import { NativeModules, Platform } from 'react-native';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import {
  setVoiceModuleForTests,
  useSpeechRecognition,
} from '../hooks/useSpeechRecognition';
import { VOICE_SILENCE_TIMEOUT_MS, VOICE_START_GRACE_MS } from '../constants/voice';

jest.mock('react-native', () => ({
  NativeModules: { Voice: {} },
  Platform: { OS: 'ios' },
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied' },
    request: jest.fn().mockResolvedValue('granted'),
  },
  Vibration: { vibrate: jest.fn() },
  Linking: { openSettings: jest.fn().mockResolvedValue(undefined) },
}));

function createMockVoiceModule() {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  const mod = {
    isAvailable: jest.fn().mockResolvedValue(1),
    start: jest.fn().mockImplementation(async () => { handlers.onSpeechStart?.({}); }),
    stop: jest.fn().mockResolvedValue(undefined),
    cancel: jest.fn().mockResolvedValue(undefined),
    destroy: jest.fn().mockResolvedValue(undefined),
    removeAllListeners: jest.fn(),
    emitPartial: (text: string) => handlers.onSpeechPartialResults?.({ value: [text] }),
    emitResults: (text: string) => handlers.onSpeechResults?.({ value: [text] }),
    emitEnd: () => handlers.onSpeechEnd?.({}),
    emitError: (message: string) => handlers.onSpeechError?.({ error: { message } }),
  };

  for (const key of [
    'onSpeechPartialResults',
    'onSpeechResults',
    'onSpeechError',
    'onSpeechEnd',
    'onSpeechStart',
    'onSpeechRecognized',
    'onSpeechVolumeChanged',
  ]) {
    Object.defineProperty(mod, key, {
      set(fn: (...args: unknown[]) => void) {
        handlers[key] = fn;
      },
      get() {
        return handlers[key];
      },
    });
  }

  return mod;
}

function renderSpeechHook(options?: Parameters<typeof useSpeechRecognition>[0]) {
  const ref: { current: ReturnType<typeof useSpeechRecognition> | null } = { current: null };

  function Probe() {
    ref.current = useSpeechRecognition(options);
    return null;
  }

  let renderer: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(React.createElement(Probe));
  });

  return {
    get current() {
      return ref.current!;
    },
    unmount() {
      act(() => renderer.unmount());
    },
  };
}

describe('useSpeechRecognition', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    setVoiceModuleForTests(undefined);
    Platform.OS = 'ios';
  });

  afterEach(() => {
    jest.useRealTimers();
    setVoiceModuleForTests(undefined);
  });

  it('stays listening across partial and results events', async () => {
    const mock = createMockVoiceModule();
    setVoiceModuleForTests(mock as never);
    const onTranscriptChange = jest.fn();
    const probe = renderSpeechHook({ onTranscriptChange });

    await act(async () => {
      await probe.current.startListening();
    });

    expect(probe.current.listening).toBe(true);

    act(() => {
      mock.emitPartial('hello');
      mock.emitResults('hello there');
    });

    expect(probe.current.listening).toBe(true);
    expect(onTranscriptChange).toHaveBeenCalledWith('hello there');

    probe.unmount();
  });

  it('moves to confirm with transcript when stopped', async () => {
    const mock = createMockVoiceModule();
    setVoiceModuleForTests(mock as never);
    const probe = renderSpeechHook();

    await act(async () => {
      await probe.current.startListening();
    });

    act(() => {
      mock.emitPartial('book a lab test');
    });

    await act(async () => {
      await probe.current.stopListening(true);
    });

    expect(probe.current.isConfirm).toBe(true);
    expect(probe.current.transcript).toBe('book a lab test');
    expect(mock.stop).toHaveBeenCalled();

    probe.unmount();
  });

  it('auto-stops after silence timeout and enters confirm', async () => {
    const mock = createMockVoiceModule();
    setVoiceModuleForTests(mock as never);
    const probe = renderSpeechHook();

    await act(async () => {
      await probe.current.startListening();
    });

    act(() => {
      mock.emitPartial('find doctors');
    });

    await act(async () => {
      jest.advanceTimersByTime(VOICE_START_GRACE_MS + VOICE_SILENCE_TIMEOUT_MS + 300);
    });

    expect(probe.current.isConfirm).toBe(true);
    expect(probe.current.transcript).toBe('find doctors');

    probe.unmount();
  });

  it('cancel clears transcript and returns to idle', async () => {
    const mock = createMockVoiceModule();
    setVoiceModuleForTests(mock as never);
    const onTranscriptChange = jest.fn();
    const probe = renderSpeechHook({ onTranscriptChange });

    await act(async () => {
      await probe.current.startListening();
    });

    act(() => {
      mock.emitPartial('ignore this');
    });

    await act(async () => {
      await probe.current.cancelListening();
    });

    expect(probe.current.state).toBe('idle');
    expect(probe.current.transcript).toBe('');
    expect(onTranscriptChange).toHaveBeenLastCalledWith('');
    expect(mock.cancel).toHaveBeenCalled();

    probe.unmount();
  });

  it('surfaces permission errors', async () => {
    const mock = createMockVoiceModule();
    setVoiceModuleForTests(mock as never);
    const probe = renderSpeechHook();

    await act(async () => {
      await probe.current.startListening();
    });

    act(() => {
      mock.emitError('User denied access to speech recognition');
    });

    expect(probe.current.state).toBe('permission_denied');
    expect(probe.current.errorMessage).toMatch(/Microphone access/);

    probe.unmount();
  });
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it('does not time out while the permission prompt is open', async () => {
  jest.useFakeTimers();
  const permission = deferred<boolean>();
  const mock = createMockVoiceModule();
  (NativeModules as any).GenieSpeech = { requestMicrophonePermission: () => permission.promise };
  setVoiceModuleForTests(mock as never);
  const probe = renderSpeechHook();
  let start!: Promise<boolean>;
  act(() => { start = probe.current.startListening(); });
  expect(probe.current.state).toBe('starting');
  act(() => jest.advanceTimersByTime(30_000));
  expect(mock.start).not.toHaveBeenCalled();
  await act(async () => { permission.resolve(true); await start; });
  expect(probe.current.listening).toBe(true);
  probe.unmount();
  delete (NativeModules as any).GenieSpeech;
  jest.useRealTimers();
});

it('does not start after closing while permission is pending', async () => {
  jest.useFakeTimers();
  const permission = deferred<boolean>();
  const mock = createMockVoiceModule();
  (NativeModules as any).GenieSpeech = { requestMicrophonePermission: () => permission.promise };
  setVoiceModuleForTests(mock as never);
  const probe = renderSpeechHook();
  let start!: Promise<boolean>;
  act(() => { start = probe.current.startListening(); });
  await act(async () => { await probe.current.reset(); });
  await act(async () => { permission.resolve(true); await start; });
  expect(mock.start).not.toHaveBeenCalled();
  expect(probe.current.state).toBe('idle');
  probe.unmount();
  delete (NativeModules as any).GenieSpeech;
  jest.useRealTimers();
});

it('waits for Android final results before restarting recognition', async () => {
  jest.useFakeTimers();
  Platform.OS = 'android';
  const mock = createMockVoiceModule();
  setVoiceModuleForTests(mock as never);
  const probe = renderSpeechHook();
  await act(async () => { await probe.current.startListening(); });
  act(() => { mock.emitEnd(); jest.advanceTimersByTime(1000); });
  expect(mock.start).toHaveBeenCalledTimes(1);
  act(() => mock.emitResults('find a plumber'));
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(mock.start).toHaveBeenCalledTimes(2);
  expect(probe.current.transcript).toBe('find a plumber');
  probe.unmount();
  Platform.OS = 'ios';
  jest.useRealTimers();
});

it('waits for old teardown before starting a reopened voice input', async () => {
  jest.useFakeTimers();
  const mock = createMockVoiceModule();
  setVoiceModuleForTests(mock as never);
  const first = renderSpeechHook();
  await act(async () => { await first.current.startListening(); });
  const teardown = deferred<void>();
  mock.destroy.mockReturnValueOnce(teardown.promise);
  first.unmount();
  const second = renderSpeechHook();
  let start!: Promise<boolean>;
  act(() => { start = second.current.startListening(); });
  await act(async () => { await Promise.resolve(); });
  expect(mock.start).toHaveBeenCalledTimes(1);
  await act(async () => { teardown.resolve(); await start; });
  expect(mock.start).toHaveBeenCalledTimes(2);
  expect(second.current.listening).toBe(true);
  second.unmount();
  jest.useRealTimers();
});


it('keeps denied microphone access actionable instead of silently returning to idle', async () => {
  jest.useFakeTimers();
  const mock = createMockVoiceModule();
  (NativeModules as any).GenieSpeech = { requestMicrophonePermission: jest.fn().mockResolvedValue(false) };
  setVoiceModuleForTests(mock as never);
  const probe = renderSpeechHook();
  await act(async () => { await probe.current.startListening(); });
  act(() => jest.advanceTimersByTime(10_000));
  expect(mock.start).not.toHaveBeenCalled();
  expect(probe.current.state).toBe('permission_denied');
  expect(probe.current.errorMessage).toMatch(/Microphone access/);
  probe.unmount();
  delete (NativeModules as any).GenieSpeech;
  jest.useRealTimers();
});

it('ignores an old session callback after microphone restart', async () => {
  jest.useFakeTimers();
  const mock = createMockVoiceModule();
  setVoiceModuleForTests(mock as never);
  const probe = renderSpeechHook();
  await act(async () => { await probe.current.startListening(); });
  const oldResult = (mock as any).onSpeechResults;
  await act(async () => { await probe.current.cancelListening(); await probe.current.startListening(); });
  act(() => oldResult({ value: ['stale words'] }));
  expect(probe.current.listening).toBe(true);
  expect(probe.current.transcript).toBe('');
  probe.unmount();
  jest.useRealTimers();
});
