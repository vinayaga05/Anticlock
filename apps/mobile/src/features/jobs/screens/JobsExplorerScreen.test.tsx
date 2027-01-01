import React from 'react';
import { ScrollView, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { JobsExplorerScreen } from './JobsExplorerScreen';

let mockReduceMotion = false;
const mockCancelAnimation = jest.fn();
const mockTiming = jest.fn((value: unknown, _config: unknown) => value);
const mockRepeat = jest.fn((value: unknown, _repetitions: number) => value);

jest.mock('../../../../assets/jobs/knock-jobs-scene.webp', () => 1);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/theme/GlassAccessibility', () => ({
  useGlassAccessibility: () => ({ reduceMotion: mockReduceMotion }),
}));
jest.mock('@/shared/components/Button', () => {
  const { Pressable: MockPressable, Text: MockText } = require('react-native');
  return {
    Button: ({ title, onPress }: { title: string; onPress: () => void }) => (
      <MockPressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={onPress}
      >
        <MockText>{title}</MockText>
      </MockPressable>
    ),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  ...require('@/test/componentMocks').safeAreaModule,
  SafeAreaView: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
  Gesture: {
    Pan: () => ({
      enabled: jest.fn().mockReturnThis(),
      maxPointers: jest.fn().mockReturnThis(),
      activeOffsetX: jest.fn().mockReturnThis(),
      failOffsetY: jest.fn().mockReturnThis(),
      onStart: jest.fn().mockReturnThis(),
      onUpdate: jest.fn().mockReturnThis(),
    }),
  },
}));
jest.mock('react-native-reanimated', () => ({
  ...require('@/test/componentMocks').reanimatedModule,
  useSharedValue: (value: unknown) =>
    require('react').useRef({ value }).current,
  cancelAnimation: (...args: unknown[]) => mockCancelAnimation(...args),
  Easing: {
    out: (easing: unknown) => easing,
    cubic: jest.fn(),
    linear: jest.fn(),
  },
  interpolate: (index: number, _inputs: number[], outputs: number[]) =>
    outputs[index],
  interpolateColor: (index: number, _inputs: number[], outputs: string[]) =>
    outputs[index],
  withTiming: (value: unknown, config: unknown) => mockTiming(value, config),
  withRepeat: (value: unknown, repetitions: number) =>
    mockRepeat(value, repetitions),
}));

type ExplorerActions = Pick<
  React.ComponentProps<typeof JobsExplorerScreen>,
  'onBack' | 'onSearch' | 'onApplications' | 'onProfile'
>;

let explorer: Renderer.ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockReduceMotion = false;
});

afterEach(() => {
  Renderer.act(() => explorer?.unmount());
  explorer = undefined;
});

function renderExplorer() {
  const actions = {
    onBack: jest.fn(),
    onSearch: jest.fn(),
    onApplications: jest.fn(),
    onProfile: jest.fn(),
  } satisfies ExplorerActions;

  let screen!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    screen = Renderer.create(<JobsExplorerScreen {...actions} />);
  });
  explorer = screen;
  return { screen, actions };
}

function buttonByLabel(screen: Renderer.ReactTestRenderer, label: string) {
  return screen.root.findAll(
    node =>
      node.props.accessibilityLabel === label &&
      typeof node.props.onPress === 'function',
  )[0];
}

function chapterTab(screen: Renderer.ReactTestRenderer, chapter: string) {
  return screen.root.findAll(
    node =>
      node.props.testID === `jobs-explorer-chapter-${chapter}` &&
      typeof node.props.onPress === 'function',
  )[0];
}

function press(button: Renderer.ReactTestInstance | undefined) {
  expect(button).toBeDefined();
  Renderer.act(() => button?.props.onPress());
}

test('keeps Search and Applications outside the scrolling scene in every chapter', () => {
  const { screen, actions } = renderExplorer();

  for (const chapter of ['search', 'profile', 'apply']) {
    const tab = chapterTab(screen, chapter);
    press(tab);
    expect(tab?.props.accessibilityState.selected).toBe(true);

    const scroll = screen.root.findByType(ScrollView);
    for (const label of ['Search jobs', 'Applications']) {
      expect(scroll.findAllByProps({ accessibilityLabel: label })).toHaveLength(
        0,
      );
      press(buttonByLabel(screen, label));
    }
  }

  expect(actions.onSearch).toHaveBeenCalledTimes(3);
  expect(actions.onApplications).toHaveBeenCalledTimes(3);
});

test('opens the profile from its own chapter', () => {
  const { screen, actions } = renderExplorer();
  expect(buttonByLabel(screen, 'View profile')).toBeUndefined();

  press(chapterTab(screen, 'profile'));
  expect(
    screen.root
      .findAllByType(Text)
      .some(text => text.props.children === 'Prepare your profile'),
  ).toBe(true);
  press(buttonByLabel(screen, 'View profile'));

  expect(actions.onProfile).toHaveBeenCalledTimes(1);
});

test('labels the motion toggle correctly and resets the scene tilt', () => {
  const { screen } = renderExplorer();
  expect(mockRepeat).toHaveBeenCalledTimes(1);

  press(buttonByLabel(screen, 'Pause scene motion'));
  expect(mockCancelAnimation).toHaveBeenCalled();
  expect(buttonByLabel(screen, 'Pause scene motion')).toBeUndefined();

  press(buttonByLabel(screen, 'Resume scene motion'));
  expect(mockRepeat).toHaveBeenCalledTimes(2);
  expect(buttonByLabel(screen, 'Pause scene motion')).toBeDefined();

  press(buttonByLabel(screen, 'Reset scene tilt'));
  expect(mockTiming).toHaveBeenLastCalledWith(
    { x: 0, y: 0 },
    expect.any(Object),
  );
});

test('leaves the static scene and its routes available with Reduce Motion enabled', () => {
  mockReduceMotion = true;
  const { screen, actions } = renderExplorer();

  expect(mockRepeat).not.toHaveBeenCalled();
  expect(
    screen.root.findAllByProps({
      accessibilityLabel: 'Three sculpted doorways on a terraced map',
    }).length,
  ).toBeGreaterThan(0);
  expect(buttonByLabel(screen, 'Pause scene motion')).toBeUndefined();
  expect(buttonByLabel(screen, 'Reset scene tilt')).toBeUndefined();
  press(buttonByLabel(screen, 'Search jobs'));
  press(buttonByLabel(screen, 'Applications'));

  expect(actions.onSearch).toHaveBeenCalledTimes(1);
  expect(actions.onApplications).toHaveBeenCalledTimes(1);
});
