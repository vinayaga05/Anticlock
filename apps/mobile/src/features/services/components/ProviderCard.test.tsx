import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { ProviderCard } from './ProviderCard';
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/Card', () => ({
  Card: (props: any) => require('react').createElement('card', props),
}));
jest.mock('@/shared/components/Glass', () => ({
  Glass: (props: any) => require('react').createElement('glass', props),
}));
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('./ProviderCardMedia', () => ({
  ProviderCardMedia: (props: any) =>
    require('react').createElement('card-media', props),
}));
jest.mock('@/features/business-profile/components/BusinessMediaViewer', () => ({
  BusinessMediaViewer: (props: any) =>
    require('react').createElement('media-viewer', props),
}));
test.each([false, true])(
  'video taps open the player and row taps open details independently (health=%s)',
  health => {
    const onPress = jest.fn();
    const provider: any = {
      id: 'doctor',
      name: 'Doctor',
      imageUrl: 'cover.jpg',
      introVideoUrl: 'intro.mp4',
      location: { city: 'Chennai' },
      reviewCount: 0,
    };
    let tree: Renderer.ReactTestRenderer;
    act(() => {
      tree = Renderer.create(
        <ProviderCard
          provider={provider}
          onPress={onPress}
          health={health}
          previewActive
        />,
      );
    });
    const row = health
      ? tree!.root.findAll(
          node =>
            node.props.accessibilityLabel === 'Open Doctor profile' &&
            Boolean(node.props.onPress),
        )[0]
      : tree!.root.findByType('card' as any);
    const video = tree!.root.findAll(
      node =>
        node.props.accessibilityLabel === 'Play Doctor video' &&
        node.props.onPress,
    )[0];
    const stopPropagation = jest.fn();
    act(() => video.props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(tree!.root.findByType('media-viewer' as any).props).toMatchObject({
      initialIndex: 0,
      items: [{ id: 'doctor', kind: 'video', url: 'intro.mp4' }],
    });
    expect(tree!.root.findByType('card-media' as any).props.active).toBe(false);
    act(() => tree!.root.findByType('media-viewer' as any).props.onClose());
    expect(
      tree!.root.findByType('media-viewer' as any).props.initialIndex,
    ).toBeNull();
    act(() => row.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree!.toJSON())).not.toContain('View profile');
    expect(tree!.root.findByType('card-media' as any).props).toMatchObject({
      imageUrl: 'cover.jpg',
      videoUrl: 'intro.mp4',
      active: true,
    });
    act(() => tree!.unmount());
  },
);

test('a provider without video keeps the thumbnail in the profile row', () => {
  const onPress = jest.fn();
  const provider: any = {
    id: 'plumber',
    name: 'Plumber',
    imageUrl: 'cover.jpg',
    location: {},
    reviewCount: 0,
  };
  let tree!: Renderer.ReactTestRenderer;
  act(() => {
    tree = Renderer.create(
      <ProviderCard provider={provider} onPress={onPress} />,
    );
  });
  expect(
    tree.root.findAll(
      node => node.props.accessibilityLabel === 'Play Plumber video',
    ),
  ).toHaveLength(0);
  expect(
    tree.root.findByType('media-viewer' as any).props.initialIndex,
  ).toBeNull();
  act(() => tree.root.findByType('card' as any).props.onPress());
  expect(onPress).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});
