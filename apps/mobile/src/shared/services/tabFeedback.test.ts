import { NativeModules } from 'react-native';
import { playTabFeedback, prepareTabFeedback } from './tabFeedback';

const original = NativeModules.KnockTabFeedback;
afterEach(() => { NativeModules.KnockTabFeedback = original; });

it('prepares without emitting feedback, and invokes one native pair per confirmed change', () => {
  const native = { prepare: jest.fn(), play: jest.fn() };
  NativeModules.KnockTabFeedback = native;
  prepareTabFeedback();
  expect(native.prepare).toHaveBeenCalledTimes(1);
  expect(native.play).not.toHaveBeenCalled();
  playTabFeedback();
  expect(native.play).toHaveBeenCalledTimes(1);
});

it('keeps navigation working if the installed native build has no module or feedback fails', () => {
  NativeModules.KnockTabFeedback = undefined;
  expect(prepareTabFeedback).not.toThrow();
  expect(playTabFeedback).not.toThrow();
  NativeModules.KnockTabFeedback = {
    prepare: () => { throw new Error('unavailable'); },
    play: () => { throw new Error('unavailable'); },
  };
  expect(prepareTabFeedback).not.toThrow();
  expect(playTabFeedback).not.toThrow();
});
