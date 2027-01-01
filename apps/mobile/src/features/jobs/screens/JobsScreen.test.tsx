import React from 'react';
import { Linking, TextInput } from 'react-native';
import Renderer from 'react-test-renderer';
import {
  JOB_FINDER_URL,
  type JobListing,
  type JobSearchFilters,
} from '../jobsApi';
import { JobsScreen } from './JobsScreen';

jest.mock('../../../../assets/jobs/knock-jobs-scene.webp', () => 1);
jest.mock('../jobsApi', () => ({
  JOB_FINDER_URL: jest.requireActual('../jobsApi').JOB_FINDER_URL,
  useJobSearch: (filters: JobSearchFilters) => mockSearch(filters),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/shared/components/SearchBar', () => {
  const { TextInput: Input } = require('react-native');
  return {
    SearchBar: ({
      placeholder,
      value,
      onChangeText,
    }: {
      placeholder: string;
      value: string;
      onChangeText: (value: string) => void;
    }) => (
      <Input
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
      />
    ),
  };
});
jest.mock('@/shared/components/Button', () => {
  const { Pressable: Control } = require('react-native');
  return {
    Button: ({
      title,
      accessibilityLabel,
      onPress,
    }: {
      title?: string;
      accessibilityLabel?: string;
      onPress: () => void;
    }) => (
      <Control
        accessibilityLabel={accessibilityLabel ?? title}
        onPress={onPress}
      />
    ),
  };
});
jest.mock('@/shared/components/PaginationLoader', () => ({
  PaginationLoader: 'pagination-loader',
}));

const job: JobListing = {
  url: 'https://www.shine.com/jobs/product-designer/12345678',
  title: 'Product Designer',
  company: 'Studio North',
  location: 'Chennai',
  mode: 'Hybrid',
  skills: [],
};
const results = {
  data: { pages: [{ jobs: [job], more: false }] } as
    | { pages: { jobs: JobListing[]; more: boolean }[] }
    | undefined,
  hasNextPage: false,
  isError: false,
  isPending: false,
  isFetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  isRefetching: false,
  fetchNextPage: jest.fn(),
  refetch: jest.fn(),
};
const mockSearch = jest.fn<typeof results, [JobSearchFilters]>();
const callbacks = {
  onBack: jest.fn(),
  onExplore: jest.fn(),
  onApplications: jest.fn(),
  onJob: jest.fn(),
  onDirectory: jest.fn(),
};

let tree: Renderer.ReactTestRenderer;

function render() {
  Renderer.act(() => {
    tree = Renderer.create(
      <JobsScreen
        initialQuery="Designer"
        initialLocation="Chennai"
        {...callbacks}
      />,
    );
  });
}

function changeText(label: string, value: string) {
  const input = tree.root
    .findAllByType(TextInput)
    .find(node => node.props.accessibilityLabel === label);
  expect(input).toBeDefined();
  Renderer.act(() => input?.props.onChangeText(value));
}

function press(label: string) {
  const button = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function');
  expect(button).toBeDefined();
  Renderer.act(() => button?.props.onPress());
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockSearch.mockReturnValue(results);
});

afterEach(() => {
  Renderer.act(() => tree?.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('debounces job text and applies work and location filters to that search', () => {
  render();
  expect(mockSearch).toHaveBeenLastCalledWith({
    query: 'Designer',
    location: 'Chennai',
    type: '',
    mode: '',
  });

  changeText('Search jobs', '  Product Design  ');
  expect(mockSearch).toHaveBeenLastCalledWith({
    query: 'Designer',
    location: 'Chennai',
    type: '',
    mode: '',
  });
  Renderer.act(() => jest.advanceTimersByTime(250));
  press('Full-time');
  press('Remote');
  press('Job filters');
  changeText('City or region', ' Bengaluru ');
  press('Show jobs');

  expect(mockSearch).toHaveBeenLastCalledWith({
    query: 'Product Design',
    location: 'Bengaluru',
    type: 'Full-time',
    mode: 'Remote',
  });
});

test('opens applications, the optional explorer, recruitment agencies and the selected posting', () => {
  render();
  expect(callbacks.onExplore).not.toHaveBeenCalled();

  press('Applications');
  press('Explore in 3D');
  press('Recruitment agencies');
  press('Product Designer, Studio North, Chennai, Hybrid');

  expect(callbacks.onApplications).toHaveBeenCalledTimes(1);
  expect(callbacks.onExplore).toHaveBeenCalledTimes(1);
  expect(callbacks.onDirectory).toHaveBeenCalledTimes(1);
  expect(callbacks.onJob).toHaveBeenCalledWith(job);
});

test('offers Retry and opens the JobFinder website when listings are unavailable', () => {
  const openLink = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  mockSearch.mockReturnValue({ ...results, data: undefined, isError: true });
  render();

  press('Try again');
  press('Open JobFinder');

  expect(results.refetch).toHaveBeenCalledTimes(1);
  expect(openLink).toHaveBeenCalledWith(JOB_FINDER_URL);
  expect(callbacks.onJob).not.toHaveBeenCalled();
});
