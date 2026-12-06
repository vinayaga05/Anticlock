import { glyphInk } from './AdaptiveGlyph';

test('chooses black and white from local luminance and preserves ink near the threshold', () => {
  expect(glyphInk(0.92)).toBe('#000');
  expect(glyphInk(0.08)).toBe('#fff');
  expect(glyphInk(0.54)).toBeNull();
  expect(glyphInk(0.46)).toBeNull();
});
