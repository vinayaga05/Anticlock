export const VOICE_SILENCE_TIMEOUT_MS = 2800;
/** Give the recognizer time to warm up before treating idle as “no speech”. */
export const VOICE_START_GRACE_MS = 10000;
/** Android needs a beat between stop/start or it returns client/busy errors. */
export const VOICE_SESSION_RESTART_MS = 450;
export const VOICE_LOCALE = 'en-US';
export const VOICE_ERROR_CLEAR_MS = 3500;

/** Let a recognizer finish transcribing after its end-of-speech event. */
export const VOICE_RESULT_TIMEOUT_MS = 10000;
