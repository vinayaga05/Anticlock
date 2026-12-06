import { NativeModules, Platform } from 'react-native';

export type FlashFrameRegion = { x: number; y: number; width: number; height: number };

/** A short-lived image only; the native player and original source stay intact. */
export function canCaptureFlashVideoFrame() {
  return Platform.OS === 'ios' && Boolean(NativeModules.KnockGlyphContrast?.captureVideoFrame);
}

export async function captureFlashVideoFrame(region: Partial<FlashFrameRegion> = {}) {
  const capture = Platform.OS === 'ios' && NativeModules.KnockGlyphContrast?.captureVideoFrame;
  if (!capture) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      capture(region) as Promise<string | null>,
      new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 250); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
