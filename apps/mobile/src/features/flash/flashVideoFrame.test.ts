import { NativeModules, Platform } from 'react-native';
import { captureFlashVideoFrame, canCaptureFlashVideoFrame } from './flashVideoFrame';

const previousBridge = NativeModules.KnockGlyphContrast;
const previousPlatform = Platform.OS;
beforeEach(() => {
  jest.useFakeTimers();
  Platform.OS = 'ios';
});
afterEach(() => {
  NativeModules.KnockGlyphContrast = previousBridge;
  Platform.OS = previousPlatform;
  jest.useRealTimers();
});

it('passes the visible media bounds to native capture and tolerates unavailable or older binaries', async () => {
  NativeModules.KnockGlyphContrast = undefined;
  expect(canCaptureFlashVideoFrame()).toBe(false);
  expect(await captureFlashVideoFrame()).toBeNull();
  const captureVideoFrame = jest.fn().mockResolvedValue('data:image/jpeg;base64,frame');
  NativeModules.KnockGlyphContrast = { captureVideoFrame };
  const bounds = { x: 0, y: 100, width: 390, height: 400 };
  expect(await captureFlashVideoFrame(bounds)).toBe('data:image/jpeg;base64,frame');
  expect(captureVideoFrame).toHaveBeenCalledWith(bounds);
  Platform.OS = 'android';
  expect(canCaptureFlashVideoFrame()).toBe(false);
  expect(await captureFlashVideoFrame(bounds)).toBeNull();
  expect(captureVideoFrame).toHaveBeenCalledTimes(1);
});

it('bounds native capture so a stalled or rejected frame request cannot trap navigation', async () => {
  const captureVideoFrame = jest.fn().mockReturnValue(new Promise(() => {}));
  NativeModules.KnockGlyphContrast = { captureVideoFrame };
  const result = captureFlashVideoFrame();
  jest.advanceTimersByTime(250);
  expect(await result).toBeNull();
  captureVideoFrame.mockRejectedValueOnce(new Error('Player was removed'));
  expect(await captureFlashVideoFrame()).toBeNull();
  expect(jest.getTimerCount()).toBe(0);
});
