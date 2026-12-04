import React from 'react';
import { Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { CaptionPreview } from './CaptionPreview';

function reportLines(tree: Renderer.ReactTestRenderer, lineCount: number) {
  const measurement = tree.root.findAll(
    node => typeof node.props.onTextLayout === 'function',
  )[0]!;
  Renderer.act(() => {
    measurement.props.onTextLayout({
      nativeEvent: { lines: Array.from({ length: lineCount }, () => ({})) },
    });
  });
}

function moreButtons(tree: Renderer.ReactTestRenderer) {
  return tree.root.findAll(
    node =>
      node.props.accessibilityLabel === 'Show full caption and comments' &&
      typeof node.props.onPress === 'function',
  );
}

test('shows More only once native layout clips the caption', () => {
  const onMore = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(
      <CaptionPreview
        text="The original caption"
        maxLines={2}
        textStyle={{}}
        moreStyle={{}}
        onMore={onMore}
      />,
    );
  });

  reportLines(tree, 2);
  expect(moreButtons(tree)).toHaveLength(0);
  reportLines(tree, 3);
  const button = moreButtons(tree)[0]!;
  expect(button.props.accessibilityLabel).toBe(
    'Show full caption and comments',
  );
  Renderer.act(() => button.props.onPress());
  expect(onMore).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({ numberOfLines: 2 }).length > 0).toBe(true);

  reportLines(tree, 1);
  expect(moreButtons(tree)).toHaveLength(0);
  Renderer.act(() => tree.unmount());
});

test('drops overflow from the previous caption when a virtualized card is reused', () => {
  const onMore = jest.fn();
  const preview = (text: string) => (
    <CaptionPreview
      text={text}
      maxLines={1}
      textStyle={{}}
      moreStyle={{}}
      onMore={onMore}
    />
  );
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(preview('First caption'));
  });
  reportLines(tree, 2);
  expect(moreButtons(tree)).not.toHaveLength(0);
  Renderer.act(() => tree.update(preview('Next caption')));
  expect(moreButtons(tree)).toHaveLength(0);
  Renderer.act(() => tree.unmount());
});

test.each([20, 21])(
  'puts gray more inline and handles a %s-line caption',
  lineCount => {
    const onMore = jest.fn();
    const text = 'A longer caption with more words to read.';
    const moreStyle = { color: '#666' };
    let tree!: Renderer.ReactTestRenderer;
    Renderer.act(() => {
      tree = Renderer.create(
        <CaptionPreview
          text={text}
          maxLines={3}
          inlineExpandLimit={20}
          textStyle={{}}
          moreStyle={moreStyle}
          onMore={onMore}
        />,
      );
    });
    reportLines(tree, lineCount);
    const findMore = () =>
      tree.root
        .findAllByType(Text)
        .find(node => node.props.accessibilityLabel === 'Show full caption');
    // Simulate a device where up to 18 characters fit before the inline link.
    for (let i = 0; i < 8 && !findMore(); i++) {
      const probe = tree.root
        .findAllByType(Text)
        .filter(node => node.props.onTextLayout)[1]!;
      const fits = probe.props.children[1].length <= 18;
      Renderer.act(() =>
        probe.props.onTextLayout({
          nativeEvent: {
            lines: Array.from({ length: fits ? 3 : 4 }, () => ({})),
          },
        }),
      );
    }
    const more = findMore()!;
    expect(more.props.style).toBe(moreStyle);
    expect(more.props.children).toBe('…\u00a0more');
    expect(more.parent?.props.children).toContain(text.slice(0, 18).trimEnd());
    Renderer.act(() => more.props.onPress());
    if (lineCount === 20) {
      expect(onMore).not.toHaveBeenCalled();
      expect(findMore()).toBeUndefined();
      expect(
        tree.root
          .findAllByType(Text)
          .some(
            node =>
              node.props.numberOfLines === undefined &&
              !node.props.onTextLayout &&
              React.Children.toArray(
                node.props.children?.props?.children,
              ).includes(text),
          ),
      ).toBe(true);
    } else {
      expect(onMore).toHaveBeenCalledTimes(1);
    }
    Renderer.act(() => tree.unmount());
  },
);
