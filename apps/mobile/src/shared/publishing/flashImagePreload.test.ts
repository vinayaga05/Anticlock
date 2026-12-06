import { Image } from 'react-native';
import { preloadFlashImages } from './flashImagePreload';

test('limits concurrent work, deduplicates pending URLs, and drops skipped images', async () => {
  const completions: (() => void)[] = [];
  const prefetch = jest.spyOn(Image, 'prefetch').mockImplementation(() => new Promise(resolve => {
    completions.push(() => resolve(true));
  }));
  const url = (id: number) => `https://media.test/${id}.jpg`;
  preloadFlashImages([url(1), url(1), url(2)]);
  await Promise.resolve();
  expect(prefetch.mock.calls).toEqual([[url(1)], [url(2)]]);
  preloadFlashImages([url(3), url(4), url(5), url(6), url(7)]);
  completions.shift()!();
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  expect(prefetch).not.toHaveBeenCalledWith(url(3));
  expect(prefetch).toHaveBeenCalledWith(url(4));
  for (let i = 0; i < 6; i += 1) {
    completions.splice(0).forEach(complete => complete());
    for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
  }
  prefetch.mockRestore();
});
