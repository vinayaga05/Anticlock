import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Platform, Text, TextInput } from 'react-native';
import { CreateNewsScreen } from './CreateNewsScreen';
import { ExploreCreateScreen } from './ExploreCreateScreen';

jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/ScreenContainer', () => ({
  ScreenContainer: ({ children }: any) => children,
}));
jest.mock('@/shared/components/AppHeader', () => ({ AppHeader: () => null }));
jest.mock('@/shared/components/Card', () => ({
  Card: ({ children, ...props }: any) => {
    const { Pressable } = require('react-native');
    return <Pressable {...props}>{children}</Pressable>;
  },
}));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/Button', () => ({
  Button: (props: any) => {
    const { Pressable } = require('react-native');
    return <Pressable {...props} />;
  },
}));
jest.mock('@/shared/publishing/PostingAsCard', () => ({
  PostingAsCard: () => null,
}));
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user' } }),
}));
const mockStorage = new Map<string, string>();
jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
  },
}));
const mockNavigate = jest.fn();
const mockPopTo = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, popTo: mockPopTo }),
}));
let mockIdentity: any;
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({
    active: mockIdentity,
    identities: mockIdentity ? [mockIdentity] : [],
  }),
}));
const mockRequest = jest.fn();
const mockPublish = jest.fn();
const mockUpload = jest.fn();
jest.mock('@/shared/api/client', () => ({
  apiRequest: (...args: any[]) => mockRequest(...args),
}));
jest.mock('@/shared/api/publishingHooks', () => ({
  usePublishContentMutation: () => ({ mutateAsync: mockPublish }),
  uploadContentMedia: (...args: any[]) => mockUpload(...args),
}));
jest.mock('@/features/reels/media/clipMediaPicker', () => ({
  pickClipCover: jest.fn(async () => ({ previewSource: 'file:///image.jpg' })),
  createCoverUploadFile: jest.fn(async () => ({ kind: 'image' })),
  pickClipVideo: jest.fn(async () => ({
    filename: 'news.mp4',
    previewSource: 'file:///news.mp4',
  })),
  createVideoUploadFile: jest.fn(async () => ({ kind: 'video' })),
}));
function render(Component = CreateNewsScreen) {
  let r!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    r = Renderer.create(<Component />);
  });
  return r;
}
function button(r: Renderer.ReactTestRenderer, title: string) {
  return r.root.findAll(
    node => node.props.title === title && node.props.onPress,
  )[0];
}
function fill(r: Renderer.ReactTestRenderer) {
  Renderer.act(() => {
    r.root.findAllByType(TextInput)[0].props.onChangeText('Headline');
    r.root.findAllByType(TextInput)[1].props.onChangeText('The news content');
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockIdentity = { id: 'user', type: 'user', name: 'Person' };
  mockRequest.mockResolvedValue({ draft: { id: 'draft-1' } });
  mockPublish.mockResolvedValue({
    post: { id: 'post-1', contentStatus: 'published' },
  });
  mockUpload.mockResolvedValue('image-1');
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe.each(['ios', 'android'])('%s News creation', platform => {
  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: platform,
    });
  });
  test.each(['published', 'pending_review'])(
    'submits and returns to News with %s status',
    async status => {
      mockPublish.mockResolvedValue({
        post: { id: 'post-1', contentStatus: status },
      });
      const r = render();
      fill(r);
      await Renderer.act(async () => {
        await button(r, 'Submit news').props.onPress();
      });
      expect(mockPublish).toHaveBeenCalledWith(
        expect.objectContaining({
          format: 'news',
          headline: 'Headline',
          caption: 'The news content',
          draftId: 'draft-1',
        }),
      );
      expect(mockPopTo).toHaveBeenCalledWith('Main', {
        screen: 'Community',
        params: {
          exploreFilter: 'news',
          newsSubmissionStatus: status,
          submissionId: 'post-1',
        },
      });
      expect(mockStorage.has('news.draft.user')).toBe(false);
      Renderer.act(() => r.unmount());
    },
  );
  test('Add News menu opens the form', () => {
    const r = render(ExploreCreateScreen);
    const label = r.root
      .findAllByType(Text)
      .find(node => node.props.children === 'Add News')!;
    let action = label.parent;
    while (action && !action.props.onPress) action = action.parent;
    Renderer.act(() => action!.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('CreateNews');
    Renderer.act(() => r.unmount());
  });
  test('ineligible profiles have no menu action and cannot submit', async () => {
    mockIdentity = {
      id: 'business',
      type: 'provider',
      name: 'Business',
      role: 'analyst',
    };
    const menu = render(ExploreCreateScreen);
    expect(
      menu.root
        .findAllByType(Text)
        .some(node => node.props.children === 'Add News'),
    ).toBe(false);
    const r = render();
    fill(r);
    expect(button(r, 'Submit news').props.disabled).toBe(true);
    await Renderer.act(async () => {
      await button(r, 'Submit news').props.onPress();
    });
    expect(mockRequest).not.toHaveBeenCalled();
    Renderer.act(() => {
      menu.unmount();
      r.unmount();
    });
  });
});
test('validates required fields before making a request', async () => {
  const r = render();
  await Renderer.act(async () => {
    await button(r, 'Submit news').props.onPress();
  });
  expect(mockRequest).not.toHaveBeenCalled();
  Renderer.act(() => r.unmount());
});
test('blocks rapid duplicate taps and retries a failed submission with retained text and image after remount', async () => {
  let reject!: (e: Error) => void;
  mockPublish.mockImplementationOnce(
    () =>
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
  );
  let r = render();
  fill(r);
  await Renderer.act(async () => {
    await button(r, 'Attach image (optional)').props.onPress();
  });
  let pending!: Promise<void>;
  await Renderer.act(async () => {
    const submit = button(r, 'Submit news').props.onPress;
    pending = submit();
    await submit();
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockPublish).toHaveBeenCalledTimes(1);
  await Renderer.act(async () => {
    reject(new Error('offline'));
    await pending;
  });
  expect(mockPopTo).not.toHaveBeenCalled();
  Renderer.act(() => r.unmount());
  r = render();
  expect(r.root.findAllByType(TextInput).map(node => node.props.value)).toEqual(
    ['Headline', 'The news content'],
  );
  await Renderer.act(async () => {
    await button(r, 'Submit news').props.onPress();
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockPublish.mock.calls[1][0].draftId).toBe('draft-1');
  Renderer.act(() => r.unmount());
});

test('attaches video through the existing media upload flow', async () => {
  const r = render();
  fill(r);
  await Renderer.act(async () => {
    await button(r, 'Attach video (optional)').props.onPress();
  });
  await Renderer.act(async () => {
    await button(r, 'Submit news').props.onPress();
  });
  expect(mockUpload).toHaveBeenCalledWith(
    expect.anything(),
    { kind: 'video' },
    'public',
    'draft-1',
  );
  expect(mockPublish).toHaveBeenCalledWith(
    expect.objectContaining({ mediaType: 'video', mediaIds: ['image-1'] }),
  );
  Renderer.act(() => r.unmount());
});
