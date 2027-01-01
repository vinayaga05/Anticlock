import React from 'react';
import { Image, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { SharedKnockPostCard } from './SharedKnockPostCard';
import { useSharedKnockPost } from '../useSharedKnockPost';

const mockNavigate = jest.fn();
const mockRefetch = jest.fn();
const mockDenied = new Error('revoked');

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, isFocused: () => true }),
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@/shared/publishing/ProfileAvatar', () => ({
  ProfileAvatar: () => null,
}));
jest.mock('@/shared/components/PressableScale', () => ({
  PressableScale: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../chatRichModel', () => ({
  knockItemLabel: { clip: 'Clip', flash: 'Flash post' },
}));
jest.mock('../useSharedKnockPost', () => ({
  useSharedKnockPost: jest.fn(),
  isSharedPostUnavailable: (error: unknown) => error === mockDenied,
}));

const viewer = { type: 'personal', id: 'viewer' } as const;
const post = {
  id: 'test-post',
  publisher: { displayName: 'Creator' },
  author: { name: 'Legacy name' },
  posterUrl: 'https://media.example.test/preview.jpg',
  caption: 'The original caption',
};
const mockPostQuery = useSharedKnockPost as jest.Mock;
let tree: Renderer.ReactTestRenderer;

beforeEach(() => {
  jest.clearAllMocks();
  mockRefetch.mockResolvedValue({ isSuccess: true });
  mockPostQuery.mockReturnValue({ data: post, refetch: mockRefetch });
});
afterEach(() => Renderer.act(() => tree?.unmount()));

it.each([
  ['clip', 'SharedClip', 'clipId'],
  ['flash', 'SharedFlashPost', 'postId'],
] as const)(
  'previews and opens the exact %s after rechecking access',
  async (kind, route, idParam) => {
    await Renderer.act(async () => {
      tree = Renderer.create(
        <SharedKnockPostCard kind={kind} id={post.id} viewer={viewer} />,
      );
    });
    expect(mockPostQuery).toHaveBeenCalledWith(
      kind,
      post.id,
      viewer,
      'preview',
    );
    expect(tree.root.findByType(Image).props.source.uri).toBe(post.posterUrl);
    expect(
      tree.root
        .findAllByType(Text)
        .some(text => text.props.children === 'Creator'),
    ).toBe(true);
    await Renderer.act(async () =>
      tree.root.findByType(PressableScale).props.onPress(),
    );
    expect(mockRefetch).toHaveBeenCalledWith({ cancelRefetch: false });
    expect(mockNavigate).toHaveBeenCalledWith(route, {
      [idParam]: post.id,
      viewer,
    });
  },
);

it('removes the preview on revocation and refuses to open it', async () => {
  const element = (
    <SharedKnockPostCard kind="clip" id={post.id} viewer={viewer} />
  );
  await Renderer.act(async () => {
    tree = Renderer.create(element);
  });
  mockRefetch.mockResolvedValue({
    isSuccess: false,
    error: mockDenied,
    data: post,
  });
  await Renderer.act(async () =>
    tree.root.findByType(PressableScale).props.onPress(),
  );
  expect(mockNavigate).not.toHaveBeenCalled();

  mockPostQuery.mockReturnValue({
    data: post,
    isError: true,
    error: mockDenied,
    refetch: mockRefetch,
  });
  await Renderer.act(async () => tree.update(React.cloneElement(element)));
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(tree.root.findAllByType(PressableScale)).toHaveLength(0);
  expect(tree.root.findByType(Text).props.children).toBe('Content unavailable');
});

it('falls back to a media poster when the primary Clip cover fails', () => {
  const backup = 'https://media.example.test/backup.jpg';
  mockPostQuery.mockReturnValue({
    data: {
      ...post,
      media: [{ kind: 'video', posterUrl: backup, durationMs: 75_000 }],
    },
    refetch: mockRefetch,
  });
  Renderer.act(() => {
    tree = Renderer.create(
      <SharedKnockPostCard kind="clip" id={post.id} viewer={viewer} />,
    );
  });
  const original = tree.root.findByType(Image);
  expect(original.props.source.uri).toBe(post.posterUrl);
  expect(
    tree.root.findAllByType(Text).map(node => node.props.children),
  ).toEqual(expect.arrayContaining(['1:15', 'Watch Clip']));
  expect(
    tree.root.findAllByType(AppIcon).some(node => node.props.name === 'play'),
  ).toBe(true);
  Renderer.act(() => original.props.onError());
  expect(tree.root.findByType(Image).props.source.uri).toBe(backup);
});

it('does not use the legacy avatar for a business that has no photo', () => {
  mockPostQuery.mockReturnValue({
    data: {
      ...post,
      publisher: {
        type: 'business',
        displayName: 'Creator business',
        avatarUrl: null,
      },
      author: {
        name: 'Legacy name',
        avatarUrl: 'https://media.example.test/legacy.jpg',
      },
    },
    refetch: mockRefetch,
  });
  Renderer.act(() => {
    tree = Renderer.create(
      <SharedKnockPostCard kind="flash" id={post.id} viewer={viewer} />,
    );
  });
  expect(tree.root.findByType(ProfileAvatar).props).toMatchObject({
    name: 'Creator business',
    uri: null,
    business: true,
  });
});
