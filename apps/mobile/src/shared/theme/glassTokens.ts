import { palette } from './colors';

export type GlassVariant =
  | 'floating'
  | 'media'
  | 'sheet'
  | 'dense'
  | 'selected'
  | 'tabBar'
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
    tabInactiveLight: '#252628',
    tabInactiveDark: '#F0F0F2',
    selected: palette.white,
    tabSelectedLight: '#101113',
    badge: '#A91D44',
  },
  message: { outgoingLight: '#E2ECFF', outgoingDark: '#1A2D4A' },
  scrim: 'rgba(8, 16, 32, 0.42)',
  tabShadow: '0px 4px 18px rgba(0, 0, 0, 0.14)',
} as const;

/** Contrast is set by the tint even when the host cannot sample the backdrop. */
export function getGlassMaterial(
  variant: GlassVariant,
  dark: boolean,
  reduceTransparency: boolean,
  optics = false,
) {
  if (variant === 'tabBar') {
    return {
      tint: reduceTransparency
        ? dark ? '#222325' : '#F4F4F5'
        : dark ? `rgba(24, 24, 26, ${optics ? 0.18 : 0.88})`
          : `rgba(255, 255, 255, ${optics ? 0.22 : 0.9})`,
      border: dark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.72)',
    };
  }
  if (variant === 'selected') {
    return {
      tint: reduceTransparency ? palette.cobalt : 'rgba(0, 67, 165, 0.94)',
      border: 'rgba(193, 221, 255, 0.52)',
    };
  }
  if (variant === 'tabSelection') {
    return {
      tint: reduceTransparency
        ? dark ? '#515254' : '#DDE0E2'
        : dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(80, 87, 95, 0.14)',
      border: dark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.32)',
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
