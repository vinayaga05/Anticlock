import React from 'react';
import { Image, Text } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { useQuery } from '@tanstack/react-query';
import { PressableScale } from '@/shared/components/PressableScale';
import { SharedKnockItemCard } from './SharedKnockItemCard';

const mockNavigate = jest.fn();
const mockRefetch = jest.fn();
const mockDenied = new Error('revoked');

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, isFocused: () => true }),
  useIsFocused: () => true,
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }));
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
jest.mock('../chatRichModel', () => ({
  knockItemLabel: { product: 'Product', live: 'Knock Live' },
  loadKnockResourcePreview: jest.fn(),
}));
jest.mock('../useSharedKnockPost', () => ({
  isSharedPostUnavailable: (error: unknown) => error === mockDenied,
}));

const viewer = { id: 'company', type: 'business' } as const;
const item = { id: 'bottle', kind: 'product' } as const;
const data = {
  title: 'Hiking bottle',
  imageUrl: 'https://media.example.test/bottle.jpg',
};
const mockQuery = useQuery as jest.Mock;
let tree: Renderer.ReactTestRenderer;

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReturnValue({ data, refetch: mockRefetch });
});
afterEach(() => act(() => tree?.unmount()));

it('shows the product preview and verifies the viewer can still open it', async () => {
  mockRefetch.mockResolvedValue({ isSuccess: true });
  act(() => {
    tree = Renderer.create(<SharedKnockItemCard item={item} viewer={viewer} />);
  });
  expect(mockQuery).toHaveBeenCalledWith(
    expect.objectContaining({
      queryKey: [
        'knock-resource-preview',
        'product',
        item.id,
        null,
        viewer.type,
        viewer.id,
      ],
      enabled: true,
    }),
  );
  expect(tree.root.findByType(Image).props.source.uri).toBe(data.imageUrl);
  const button = tree.root.findByType(PressableScale);
  expect(button.props.accessibilityLabel).toBe('Open product Hiking bottle');
  await act(async () => button.props.onPress());
  expect(mockRefetch).toHaveBeenCalledWith({ cancelRefetch: false });
  expect(mockNavigate).toHaveBeenCalledWith('ProductDetail', {
    productId: item.id,
  });
});

it('hides cached product metadata and blocks navigation when access changes', async () => {
  const element = <SharedKnockItemCard item={item} viewer={viewer} />;
  act(() => {
    tree = Renderer.create(element);
  });
  mockRefetch.mockResolvedValue({ isSuccess: false, error: mockDenied, data });
  await act(async () => tree.root.findByType(PressableScale).props.onPress());
  expect(mockNavigate).not.toHaveBeenCalled();

  mockQuery.mockReturnValue({
    data,
    isError: true,
    error: mockDenied,
    refetch: mockRefetch,
  });
  act(() => tree.update(React.cloneElement(element)));
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(tree.root.findAllByType(PressableScale)).toHaveLength(0);
  expect(
    tree.root.findAllByType(Text).map(text => text.props.children),
  ).toEqual(['Product', 'Content unavailable']);
});

it('shows Watch live while the session is active and rechecks viewer access', async () => {
  const live = { id: 'session', kind: 'live' } as const;
  const active = { ...data, title: 'Live from the trail', live: true };
  mockQuery.mockReturnValue({ data: active, refetch: mockRefetch });
  mockRefetch.mockResolvedValueOnce({ isSuccess: true, data: active });
  act(() => {
    tree = Renderer.create(<SharedKnockItemCard item={live} viewer={viewer} />);
  });
  expect(
    tree.root.findAllByType(Text).map(node => node.props.children),
  ).toEqual(['Live now', active.title, 'Watch live']);
  const button = tree.root.findByType(PressableScale);
  await act(async () => button.props.onPress());
  expect(mockRefetch).toHaveBeenCalledWith({ cancelRefetch: false });
  expect(mockNavigate).toHaveBeenCalledWith('LiveRoom', {
    sessionId: live.id,
    viewer,
  });

  mockNavigate.mockClear();
  mockRefetch.mockResolvedValueOnce({
    isSuccess: false,
    error: mockDenied,
    data: active,
  });
  await act(async () => button.props.onPress());
  expect(mockNavigate).not.toHaveBeenCalled();
});
