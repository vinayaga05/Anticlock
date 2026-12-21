import type { ViewStyle } from 'react-native';

export function getNearFullVideoFrame(
  viewport: { width: number; height: number },
  aspectRatio: number,
  fillSideGaps: boolean,
  extraBottomGap = 0,
  center = false,
): Pick<ViewStyle, 'height' | 'top' | 'width' | 'left'> | undefined {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return undefined;

  const { width, height } = viewport;
  const fittedHeight = width / aspectRatio;
  if (center && fittedHeight < height) {
    return { height: fittedHeight, top: (height - fittedHeight) / 2 };
  }
  if (center && height * aspectRatio < width) {
    const fittedWidth = height * aspectRatio;
    return { width: fittedWidth, left: (width - fittedWidth) / 2 };
  }
  if (fittedHeight >= (height - extraBottomGap) * 0.85 && fittedHeight < height) {
    return { height: fittedHeight, top: height - fittedHeight };
  }

  const fittedWidth = height * aspectRatio;
  if (fillSideGaps && fittedWidth >= width * 0.85 && fittedWidth < width) {
    return { width: fittedWidth, left: (width - fittedWidth) / 2 };
  }

  return undefined;
}
