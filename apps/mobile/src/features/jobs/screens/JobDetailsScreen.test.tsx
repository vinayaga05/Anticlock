import React from 'react';
import { Alert, Linking, ScrollView } from 'react-native';
import Renderer from 'react-test-renderer';
import { Button } from '@/shared/components/Button';
import { readJobActivity, updateJobActivity } from '../jobsActivity';
import type { JobListing } from '../jobsApi';
import { JobDetailsScreen } from './JobDetailsScreen';

const mockJob: JobListing = {
  url: 'https://www.shine.com/jobs/example-designer/example-studio/101',
  title: 'Product Designer',
  company: 'Example Studio',
  location: 'Chennai',
  skills: ['Prototyping'],
};
const mockUpdate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn() }),
  useRoute: () => ({ params: { job: mockJob } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('react-native-mmkv', () => ({ useMMKVString: jest.fn() }));
jest.mock('@/shared/context/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/shared/services/storage', () => ({ storage: {} }));
jest.mock('@/shared/components/Button', () => ({
  Button: (props: unknown) =>
    require('react').createElement('job-button', props),
}));
jest.mock('@/shared/components/DirectoryFeedback', () => ({
  DirectoryFeedback: () => null,
}));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('../jobsActivity', () => ({
  ...jest.requireActual('../jobsActivity'),
  useJobActivity: () => ({ enabled: true, entries: [], update: mockUpdate }),
}));

let tree: Renderer.ReactTestRenderer | undefined;

beforeEach(() => mockUpdate.mockClear());
afterEach(() => {
  if (tree) Renderer.act(() => tree?.unmount());
  tree = undefined;
  jest.restoreAllMocks();
});

function showDetails() {
  Renderer.act(() => {
    tree = Renderer.create(<JobDetailsScreen />);
  });
  return tree!.root;
}

test('keeps Apply now outside the scrolling content and records only that the listing opened', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const root = showDetails();
  const apply = root
    .findAllByType(Button)
    .find(node => node.props.title === 'Apply now')!;
  expect(root.findByType(ScrollView).findAllByType(Button)).not.toContain(
    apply,
  );

  await Renderer.act(async () => apply.props.onPress());
  expect(open).toHaveBeenCalledWith(mockJob.url);
  expect(mockUpdate).toHaveBeenCalledWith(
    expect.objectContaining({ url: mockJob.url }),
    'open',
  );
});

test('offers an error and leaves the tracker alone when the original listing fails to open', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No browser'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const root = showDetails();

  await Renderer.act(async () => {
    root
      .findAllByType(Button)
      .find(node => node.props.title === 'Apply now')!
      .props.onPress();
  });
  expect(alert).toHaveBeenCalledWith(
    'Couldn’t open this listing',
    expect.any(String),
  );
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('reopening or unsaving a role preserves a manually recorded application', () => {
  const saved = updateJobActivity([], mockJob, 'save', 1);
  expect(updateJobActivity(saved, mockJob, 'markApplied', 2)).toBe(saved);

  const opened = updateJobActivity(saved, mockJob, 'open', 3);
  expect(opened[0].appliedAt).toBeUndefined();

  const applied = updateJobActivity(opened, mockJob, 'markApplied', 4);
  const reopened = updateJobActivity(applied, mockJob, 'open', 5);
  const unsaved = updateJobActivity(reopened, mockJob, 'save', 6);
  expect(readJobActivity(JSON.stringify(unsaved))).toEqual([
    expect.objectContaining({ saved: false, openedAt: 5, appliedAt: 4 }),
  ]);
});

test('drops malformed and untrusted persisted listings', () => {
  expect(readJobActivity('invalid json')).toEqual([]);
  expect(
    readJobActivity(
      JSON.stringify([
        {
          job: { ...mockJob, url: 'https://shine.com.evil.example/jobs/role' },
          saved: true,
        },
        { job: mockJob, saved: true },
        { job: mockJob, saved: true },
      ]),
    ),
  ).toEqual([
    expect.objectContaining({
      job: expect.objectContaining({ url: mockJob.url }),
    }),
  ]);
});
