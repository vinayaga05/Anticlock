import { NativeModules } from 'react-native';

type TabFeedback = { prepare: () => void; play: () => void };

/** Fire-and-forget native UI feedback; navigation never waits for audio/haptics. */
export function prepareTabFeedback() {
  try {
    (NativeModules.KnockTabFeedback as TabFeedback | undefined)?.prepare();
  } catch {
    // Older installed native builds can continue to navigate during JS updates.
  }
}

export function playTabFeedback() {
  try {
    (NativeModules.KnockTabFeedback as TabFeedback | undefined)?.play();
  } catch {
    // Feedback is optional; it must never interrupt tab selection.
  }
}
