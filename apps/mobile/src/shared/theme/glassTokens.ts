import { palette } from './colors';

export type GlassVariant =
  | 'floating'
  | 'media'
  | 'sheet'
  | 'dense'
  | 'selected'
  | 'tabSelection';

export const glassTokens = {
  radius: {
    control: 24,
    sheet: 28,
    card: 20,
    pill: 999,
    tabBar: 31,
    selection: 23,
  },
  motion: {
    glideMs: 260,
    stretchOutMs: 95,
    stretchInMs: 165,
    stretchScale: 1.1,
    simpleMs: 120,
    sheetEnterMs: 240,
    sheetExitMs: 180,
    sheetSpring: { damping: 26, stiffness: 290, mass: 0.82 },
  },
  ink: {
    light: '#323F54',
    dark: '#E7EFFF',
    selected: palette.white,
    tabSelectedLight: palette.cobaltDeep,
    badge: '#A91D44',
  },
  message: { outgoingLight: '#E2ECFF', outgoingDark: '#1A2D4A' },
  scrim: 'rgba(8, 16, 32, 0.42)',
  tabShadow: '0px 6px 18px rgba(5, 17, 37, 0.22)',
} as const;

/** Contrast is set by the tint even when the host cannot sample the backdrop. */
export function getGlassMaterial(
  variant: GlassVariant,
  dark: boolean,
  reduceTransparency: boolean,
  optics = false,
) {
  if (variant === 'selected' || (variant === 'tabSelection' && dark)) {
    return {
      tint: reduceTransparency ? palette.cobalt : 'rgba(0, 67, 165, 0.94)',
      border: 'rgba(193, 221, 255, 0.52)',
    };
  }
  if (variant === 'tabSelection') {
    return {
      tint: reduceTransparency ? '#D6E5FC' : 'rgba(205, 225, 253, 0.94)',
      border: 'rgba(0, 71, 171, 0.48)',
    };
  }
  if (variant === 'media') {
    return {
      tint: reduceTransparency
        ? '#15243C'
        : `rgba(14, 25, 46, ${optics ? 0.69 : 0.78})`,
      border: 'rgba(221, 234, 255, 0.38)',
    };
  }
  const border = dark ? 'rgba(208, 226, 255, 0.22)' : 'rgba(37, 69, 111, 0.18)';
  if (variant === 'dense' || reduceTransparency) {
    return { tint: dark ? '#1D2738' : '#F7F9FE', border };
  }
  if (variant === 'sheet') {
    return {
      tint: dark ? 'rgba(23, 31, 47, 0.92)' : 'rgba(250, 252, 255, 0.92)',
      border,
    };
  }
  const opacity = optics ? 0.74 : 0.88;
  return {
    tint: dark
      ? `rgba(23, 32, 49, ${opacity})`
      : `rgba(246, 250, 255, ${opacity})`,
    border,
  };
}
