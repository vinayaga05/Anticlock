import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import {
  FlatList as NativeFlatList,
  Keyboard,
  ScrollView as NativeScrollView,
} from 'react-native';
import { FlatList, ScrollView } from './ScrollToTop';

jest.mock('./ScrollToTopButton', () => ({
  ScrollToTopButton: (props: any) =>
    require('react').createElement('scroll-top-button', props),
}));
let tree: Renderer.ReactTestRenderer;
let listeners: Record<string, () => void>;
const buttons = () => tree.root.findAllByType('scroll-top-button' as any);
const layout = (node: Renderer.ReactTestInstance, height = 700) =>
  act(() => node.props.onLayout({ nativeEvent: { layout: { height } } }));
const scroll = (node: Renderer.ReactTestInstance, y: number) =>
  act(() => node.props.onScroll({ nativeEvent: { contentOffset: { y } } }));
beforeEach(() => {
  listeners = {};
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest
    .spyOn(Keyboard, 'addListener')
    .mockImplementation((name: any, callback: any) => {
      listeners[name] = callback;
      return { remove: jest.fn() } as any;
    });
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
});

it('preserves native refs and callbacks and returns a long form to the top', () => {
  const ref = React.createRef<NativeScrollView>();
  const onScroll = jest.fn();
  const onLayout = jest.fn();
  const onContentSizeChange = jest.fn();
  act(() => {
    tree = Renderer.create(
      <ScrollView
        ref={ref}
        onScroll={onScroll}
        onLayout={onLayout}
        onContentSizeChange={onContentSizeChange}
      />,
    );
  });
  const native = tree.root.findByType(NativeScrollView);
  const scrollTo = jest
    .spyOn(ref.current!, 'scrollTo')
    .mockImplementation(() => {});
  layout(native);
  scroll(native, 650);
  expect(buttons()).toHaveLength(0);
  scroll(native, 900);
  expect(buttons()).toHaveLength(1);
  act(() => buttons()[0].props.onPress());
  expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
  expect(onScroll).toHaveBeenCalledTimes(2);
  expect(onLayout).toHaveBeenCalledTimes(1);
  act(() => listeners.keyboardDidShow());
  expect(buttons()).toHaveLength(0);
  act(() => listeners.keyboardDidHide());
  expect(buttons()).toHaveLength(1);
  act(() => native.props.onContentSizeChange(400, 300));
  expect(onContentSizeChange).toHaveBeenCalledWith(400, 300);
  expect(buttons()).toHaveLength(0);
});

it('returns a virtualized listing to offset zero and hides near the top', () => {
  const ref = React.createRef<NativeFlatList<string>>();
  act(() => {
    tree = Renderer.create(
      <FlatList ref={ref} data={[]} renderItem={() => null} />,
    );
  });
  const native = tree.root.findByType(NativeFlatList);
  const scrollToOffset = jest
    .spyOn(ref.current!, 'scrollToOffset')
    .mockImplementation(() => {});
  layout(native);
  scroll(native, 900);
  act(() => buttons()[0].props.onPress());
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
  scroll(native, 0);
  expect(buttons()).toHaveLength(0);
});

it.each([
  { horizontal: true },
  { pagingEnabled: true },
  { scrollEnabled: false },
])('does not add a control for %j', props => {
  act(() => {
    tree = Renderer.create(<ScrollView {...props} />);
  });
  const native = tree.root.findByType(NativeScrollView);
  layout(native);
  scroll(native, 2000);
  expect(buttons()).toHaveLength(0);
});

it('does not compete with an inverted message list', () => {
  act(() => {
    tree = Renderer.create(
      <FlatList inverted data={[]} renderItem={() => null} />,
    );
  });
  const native = tree.root.findByType(NativeFlatList);
  layout(native);
  scroll(native, 2000);
  expect(buttons()).toHaveLength(0);
});

it('gives the outer vertical viewport ownership instead of duplicating controls', () => {
  act(() => {
    tree = Renderer.create(
      <ScrollView>
        <ScrollView />
      </ScrollView>,
    );
  });
  const natives = tree.root.findAllByType(NativeScrollView);
  natives.forEach(node => {
    layout(node);
    scroll(node, 2000);
  });
  expect(buttons()).toHaveLength(1);
});
