import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  NativeModules,
  PermissionsAndroid,
  Platform,
  Vibration,
} from 'react-native';
import {
  VOICE_ERROR_CLEAR_MS,
  VOICE_LOCALE,
  VOICE_SESSION_RESTART_MS,
  VOICE_RESULT_TIMEOUT_MS,
  VOICE_SILENCE_TIMEOUT_MS,
  VOICE_START_GRACE_MS,
} from '@/features/assistant/constants/voice';
import {
  attachVoiceHandlers,
  classifySpeechError,
  commitSegment,
  formatTranscript,
  isBenignSpeechError,
  shouldFireSilenceTimeout,
  speechErrorMessage,
} from '@/features/assistant/utils/voiceSession';

export type VoiceInputState =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'confirm'
  | 'processing'
  | 'error'
  | 'unavailable'
  | 'permission_denied';

type AndroidStartOptions = {
  EXTRA_LANGUAGE_MODEL?: string;
  EXTRA_MAX_RESULTS?: number;
  EXTRA_PARTIAL_RESULTS?: boolean;
  EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS?: number;
  EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS?: number;
  EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS?: number;
  REQUEST_PERMISSIONS_AUTO?: boolean;
};

type VoiceModule = {
  isAvailable: () => Promise<boolean | 0 | 1>;
  start: (locale: string, options?: AndroidStartOptions) => Promise<unknown>;
  stop: () => Promise<unknown>;
  cancel: () => Promise<unknown>;
  destroy: () => Promise<unknown>;
  removeAllListeners: () => void;
  onSpeechResults: (e: { value?: string[] }) => void;
  onSpeechPartialResults: (e: { value?: string[] }) => void;
  onSpeechError: (e: { error?: { message?: string; code?: string } }) => void;
  onSpeechEnd: (e?: { error?: boolean }) => void;
  onSpeechStart: (e?: { error?: boolean }) => void;
  onSpeechRecognized: (e: { isFinal?: boolean }) => void;
  onSpeechVolumeChanged: (e: { value?: number }) => void;
};

// The voice package is a singleton. Finish old cleanup before another sheet
// can start it, otherwise a late destroy can stop a newly opened microphone.
let voiceOperations: Promise<unknown> = Promise.resolve();
function queueVoiceOperation<T>(action: () => Promise<T>): Promise<T> {
  const work = voiceOperations.then(action, action);
  voiceOperations = work.catch(() => undefined);
  return work;
}

let voiceModuleCache: VoiceModule | null | undefined;

function isVoiceModule(value: unknown): value is VoiceModule {
  if (!value || typeof value !== 'object') return false;
  const mod = value as VoiceModule;
  return (
    typeof mod.isAvailable === 'function' &&
    typeof mod.start === 'function' &&
    typeof mod.stop === 'function' &&
    typeof mod.cancel === 'function' &&
    typeof mod.destroy === 'function' &&
    typeof mod.removeAllListeners === 'function'
  );
}

export function getVoiceModuleForTests(): VoiceModule | null {
  return getVoiceModule();
}

export function setVoiceModuleForTests(mod: VoiceModule | null | undefined) {
  voiceModuleCache = mod;
}

/** Avoid loading @react-native-voice/voice unless the native module is linked. */
function getVoiceModule(): VoiceModule | null {
  if (voiceModuleCache !== undefined) return voiceModuleCache;

  if (!NativeModules.Voice) {
    voiceModuleCache = null;
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-voice/voice') as { default?: unknown };
    const candidate = mod.default ?? mod;
    voiceModuleCache = isVoiceModule(candidate) ? candidate : null;
  } catch {
    voiceModuleCache = null;
  }

  return voiceModuleCache;
}

function androidStartOptions(): AndroidStartOptions {
  return {
    EXTRA_PARTIAL_RESULTS: true,
    EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS: 1500,
    EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 2500,
    EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 2000,
    REQUEST_PERMISSIONS_AUTO: true,
  };
}

function hapticPulse() {
  try {
    Vibration.vibrate(10);
  } catch {
    /* optional */
  }
}

type SpeechHandlers = {
  onPartial: (text: string) => void;
  onResult: (text: string) => void;
  onFinalSegment: () => void;
  onEnd: () => void;
  onError: (message: string) => void;
  onVolume: () => void;
  onStart?: () => void;
};

function bindSpeechHandlers(mod: VoiceModule, handlers: SpeechHandlers) {
  attachVoiceHandlers(mod, handlers);
}

export function useSpeechRecognition(options?: {
  onTranscriptChange?: (text: string) => void;
  onStateChange?: (state: VoiceInputState) => void;
  sending?: boolean;
}) {
  const [state, setState] = useState<VoiceInputState>('idle');
  const [transcript, setTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);

  const voice = useMemo(() => getVoiceModule(), []);
  const stateRef = useRef(state);
  const listeningIntentRef = useRef(false);
  const committedRef = useRef('');
  const segmentRef = useRef('');
  const sessionStartedAtRef = useRef<number | null>(null);
  const lastActivityAtRef = useRef<number | null>(null);
  const hasHeardSpeechRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const engineGenerationRef = useRef(0);
  const awaitingResultAtRef = useRef<number | null>(null);
  const sessionReadyRef = useRef(false);
  const onTranscriptChangeRef = useRef(options?.onTranscriptChange);
  const onStateChangeRef = useRef(options?.onStateChange);

  useEffect(() => {
    onTranscriptChangeRef.current = options?.onTranscriptChange;
    onStateChangeRef.current = options?.onStateChange;
  });

  const updateState = useCallback((next: VoiceInputState) => {
    stateRef.current = next;
    setState(next);
    onStateChangeRef.current?.(next);
  }, []);

  const publishTranscript = useCallback((base: string, segment: string) => {
    const next = formatTranscript(base, segment);
    setTranscript(next);
    onTranscriptChangeRef.current?.(next);
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const markActivity = useCallback((heardSpeech = false) => {
    if (heardSpeech) hasHeardSpeechRef.current = true;
    lastActivityAtRef.current = Date.now();
  }, []);

  const commitCurrentSegment = useCallback(() => {
    if (!segmentRef.current.trim()) return;
    committedRef.current = commitSegment(
      committedRef.current,
      segmentRef.current,
    );
    segmentRef.current = '';
    publishTranscript(committedRef.current, '');
  }, [publishTranscript]);

  const showError = useCallback(
    (message: string, kind: ReturnType<typeof classifySpeechError>) => {
      setErrorMessage(message);
      updateState(kind === 'permission' ? 'permission_denied' : 'error');
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
      if (kind === 'permission') return;
      errorTimerRef.current = setTimeout(() => {
        setErrorMessage(null);
        if (
          stateRef.current === 'error' ||
          stateRef.current === 'permission_denied'
        ) {
          updateState('idle');
        }
      }, VOICE_ERROR_CLEAR_MS);
    },
    [updateState],
  );

  const internalStopEngine = useCallback(async (cancel: boolean) => {
    const mod = getVoiceModule();
    if (!mod) return;
    try {
      await queueVoiceOperation(() => (cancel ? mod.cancel() : mod.stop()));
    } catch {
      /* ignore */
    }
  }, []);

  const finishListening = useCallback(
    async (commit: boolean) => {
      listeningIntentRef.current = false;
      clearSilenceTimer();
      clearRestartTimer();
      await internalStopEngine(false);
      commitCurrentSegment();
      const finalText = committedRef.current.trim();
      committedRef.current = '';
      segmentRef.current = '';
      sessionStartedAtRef.current = null;
      lastActivityAtRef.current = null;
      hasHeardSpeechRef.current = false;

      if (commit && finalText) {
        setTranscript(finalText);
        onTranscriptChangeRef.current?.(finalText);
        updateState('confirm');
      } else {
        setTranscript('');
        onTranscriptChangeRef.current?.('');
        updateState('idle');
      }
    },
    [
      clearRestartTimer,
      clearSilenceTimer,
      commitCurrentSegment,
      internalStopEngine,
      updateState,
    ],
  );

  const startSilenceWatcher = useCallback(() => {
    clearSilenceTimer();
    silenceTimerRef.current = setInterval(() => {
      if (!listeningIntentRef.current || stateRef.current !== 'listening')
        return;
      const now = Date.now();
      const startedAt = sessionStartedAtRef.current ?? now;
      if (
        awaitingResultAtRef.current != null &&
        now - awaitingResultAtRef.current < VOICE_RESULT_TIMEOUT_MS
      )
        return;
      if (
        shouldFireSilenceTimeout(
          now,
          lastActivityAtRef.current,
          startedAt,
          VOICE_SILENCE_TIMEOUT_MS,
          VOICE_START_GRACE_MS,
          hasHeardSpeechRef.current,
        )
      ) {
        void finishListening(true);
      }
    }, 200);
  }, [clearSilenceTimer, finishListening]);

  const bindAndStartEngine = useCallback(async () => {
    const mod = getVoiceModule();
    if (!mod || !listeningIntentRef.current) return false;

    const generation = generationRef.current;
    const engine = ++engineGenerationRef.current;
    const current = () =>
      mountedRef.current &&
      listeningIntentRef.current &&
      generationRef.current === generation &&
      engineGenerationRef.current === engine;
    return queueVoiceOperation(async () => {
      if (!current()) return false;
      try {
        await mod.destroy();
        if (!current()) return false;
        mod.removeAllListeners();
        awaitingResultAtRef.current = null;
        bindSpeechHandlers(mod, {
          onStart: () => {
            if (!current()) return;
            if (!sessionReadyRef.current) {
              sessionStartedAtRef.current = Date.now();
              sessionReadyRef.current = true;
            }
            updateState('listening');
            startSilenceWatcher();
          },
          onPartial: text => {
            if (!current()) return;
            segmentRef.current = text;
            markActivity(Boolean(text.trim()));
            publishTranscript(committedRef.current, segmentRef.current);
          },
          onResult: text => {
            if (!current()) return;
            segmentRef.current = text;
            markActivity(Boolean(text.trim()));
            publishTranscript(committedRef.current, segmentRef.current);
            if (Platform.OS === 'android') {
              awaitingResultAtRef.current = null;
              commitCurrentSegment();
              clearRestartTimer();
              restartTimerRef.current = setTimeout(() => {
                if (current()) void bindAndStartEngine();
              }, VOICE_SESSION_RESTART_MS);
            }
          },
          onFinalSegment: () => {
            if (!current()) return;
            commitCurrentSegment();
            markActivity(true);
          },
          onEnd: () => {
            if (!current()) return;
            if (Platform.OS === 'android') {
              // Android ends microphone capture before delivering the final text.
              awaitingResultAtRef.current = Date.now();
              return;
            }
            commitCurrentSegment();
            clearRestartTimer();
            restartTimerRef.current = setTimeout(() => {
              if (!current()) return;
              void bindAndStartEngine();
            }, VOICE_SESSION_RESTART_MS);
          },
          onVolume: () => {
            if (!current()) return;
            // Volume alone is not speech — only refresh idle clock after we've heard words.
            if (hasHeardSpeechRef.current) markActivity(false);
          },
          onError: message => {
            if (!current()) return;
            awaitingResultAtRef.current = null;
            const kind = classifySpeechError(message);
            const startedAt = sessionStartedAtRef.current ?? Date.now();
            const withinWarmup = Date.now() - startedAt < VOICE_START_GRACE_MS;
            // Early unknown/client blips while the engine warms up are common on Android
            // when the user speaks immediately — keep listening instead of failing.
            const softFail =
              isBenignSpeechError(kind) ||
              (withinWarmup &&
                (kind === 'unknown' || kind === 'busy' || kind === 'no_match'));

            if (softFail) {
              clearRestartTimer();
              restartTimerRef.current = setTimeout(() => {
                if (!current()) return;
                void bindAndStartEngine();
              }, VOICE_SESSION_RESTART_MS);
              return;
            }
            listeningIntentRef.current = false;
            clearSilenceTimer();
            clearRestartTimer();
            void internalStopEngine(true);
            showError(speechErrorMessage(kind), kind);
          },
        });

        if (Platform.OS === 'android') {
          await mod.start(VOICE_LOCALE, androidStartOptions());
        } else {
          await mod.start(VOICE_LOCALE);
        }
        return current();
      } catch (error) {
        if (current()) {
          listeningIntentRef.current = false;
          clearSilenceTimer();
          clearRestartTimer();
          const kind = classifySpeechError(
            error instanceof Error ? error.message : String(error),
          );
          showError(speechErrorMessage(kind), kind);
        }
        return false;
      }
    });
  }, [
    clearRestartTimer,
    clearSilenceTimer,
    commitCurrentSegment,
    internalStopEngine,
    markActivity,
    publishTranscript,
    showError,
    startSilenceWatcher,
    updateState,
  ]);

  const requestPermission = useCallback(async () => {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      return granted === PermissionsAndroid.RESULTS.GRANTED;
    }
    const requestMicrophone = NativeModules.GenieSpeech
      ?.requestMicrophonePermission as (() => Promise<boolean>) | undefined;
    if (requestMicrophone && !(await requestMicrophone())) return false;
    return Boolean(await getVoiceModule()?.isAvailable());
  }, []);

  const startListening = useCallback(async () => {
    if (startingRef.current) return false;
    const mod = getVoiceModule();
    if (!mod) {
      updateState('unavailable');
      setErrorMessage('Speech recognition is not available on this device.');
      return false;
    }

    startingRef.current = true;
    const generation = ++generationRef.current;
    updateState('starting');
    setErrorMessage(null);
    try {
      const ok = await requestPermission();
      if (!mountedRef.current || generationRef.current !== generation)
        return false;
      if (!ok) {
        showError(
          'Microphone access and speech recognition permission are required for voice input.',
          'permission',
        );
        return false;
      }

      listeningIntentRef.current = true;
      committedRef.current = '';
      segmentRef.current = '';
      sessionStartedAtRef.current = Date.now();
      sessionReadyRef.current = false;
      lastActivityAtRef.current = null;
      hasHeardSpeechRef.current = false;
      setErrorMessage(null);
      setTranscript('');
      onTranscriptChangeRef.current?.('');
      hapticPulse();

      const started = await bindAndStartEngine();
      if (!mountedRef.current || generationRef.current !== generation)
        return false;
      if (
        !started &&
        stateRef.current !== 'error' &&
        stateRef.current !== 'permission_denied'
      ) {
        listeningIntentRef.current = false;
        clearSilenceTimer();
        showError("Couldn't start listening. Try again.", 'unknown');
        return false;
      }
      return started;
    } catch (error) {
      if (mountedRef.current && generationRef.current === generation) {
        const kind = classifySpeechError(
          error instanceof Error ? error.message : String(error),
        );
        showError(speechErrorMessage(kind), kind);
      }
      return false;
    } finally {
      if (generationRef.current === generation) startingRef.current = false;
    }
  }, [
    bindAndStartEngine,
    clearSilenceTimer,
    requestPermission,
    showError,
    updateState,
  ]);

  const stopListening = useCallback(
    async (commit = true) => {
      if (stateRef.current !== 'listening') return;
      hapticPulse();
      await finishListening(commit);
    },
    [finishListening],
  );

  const cancelListening = useCallback(async () => {
    const generation = ++generationRef.current;
    startingRef.current = false;
    listeningIntentRef.current = false;
    clearSilenceTimer();
    clearRestartTimer();
    await internalStopEngine(true);
    if (!mountedRef.current || generationRef.current !== generation) return;
    committedRef.current = '';
    segmentRef.current = '';
    sessionStartedAtRef.current = null;
    lastActivityAtRef.current = null;
    hasHeardSpeechRef.current = false;
    setTranscript('');
    onTranscriptChangeRef.current?.('');
    updateState('idle');
  }, [clearRestartTimer, clearSilenceTimer, internalStopEngine, updateState]);

  const dismissConfirm = useCallback(() => {
    setTranscript('');
    onTranscriptChangeRef.current?.('');
    updateState('idle');
  }, [updateState]);

  /** Leave confirm without wiping the draft (e.g. user started typing). */
  const exitConfirm = useCallback(() => {
    if (stateRef.current === 'confirm') {
      updateState('idle');
    }
  }, [updateState]);

  const reset = useCallback(async () => {
    const generation = ++generationRef.current;
    startingRef.current = false;
    listeningIntentRef.current = false;
    clearSilenceTimer();
    clearRestartTimer();
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    const mod = getVoiceModule();
    if (mod) {
      mod.removeAllListeners();
      try {
        await queueVoiceOperation(() => mod.cancel());
      } catch {
        /* ignore */
      }
    }
    if (!mountedRef.current || generationRef.current !== generation) return;
    committedRef.current = '';
    segmentRef.current = '';
    sessionStartedAtRef.current = null;
    lastActivityAtRef.current = null;
    hasHeardSpeechRef.current = false;
    setTranscript('');
    setErrorMessage(null);
    onTranscriptChangeRef.current?.('');
    updateState('idle');
  }, [clearRestartTimer, clearSilenceTimer, updateState]);

  const openSettings = useCallback(async () => {
    await Linking.openSettings();
  }, []);

  const invalidateSession = useCallback(() => {
    mountedRef.current = false;
    generationRef.current++;
    listeningIntentRef.current = false;
    clearSilenceTimer();
    clearRestartTimer();
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
  }, [clearRestartTimer, clearSilenceTimer]);

  useEffect(() => {
    mountedRef.current = true;
    if (!voice) {
      updateState('unavailable');
      return invalidateSession;
    }
    // iOS isAvailable prompts for speech authorization. Ask on a mic tap,
    // together with microphone permission, rather than disabling a denied mic.
    if (Platform.OS === 'ios') setAvailable(true);
    else
      void voice
        .isAvailable()
        .then(result => {
          if (mountedRef.current) setAvailable(Boolean(result));
        })
        .catch(() => {
          if (mountedRef.current) setAvailable(false);
        });
    return () => {
      invalidateSession();
      void queueVoiceOperation(async () => {
        try {
          await voice.cancel();
        } catch {
          /* already stopped */
        }
        try {
          await voice.destroy();
        } catch {
          /* already destroyed */
        }
        voice.removeAllListeners();
      });
    };
  }, [invalidateSession, updateState, voice]);

  useEffect(() => {
    if (options?.sending) {
      if (stateRef.current === 'confirm') updateState('processing');
      return;
    }
    if (stateRef.current === 'processing') updateState('idle');
  }, [options?.sending, updateState]);

  return {
    state,
    transcript,
    errorMessage,
    available: available && Boolean(voice) && state !== 'unavailable',
    listening: state === 'listening',
    isConfirm: state === 'confirm',
    startListening,
    stopListening,
    cancelListening,
    dismissConfirm,
    exitConfirm,
    reset,
    openSettings,
  };
}
