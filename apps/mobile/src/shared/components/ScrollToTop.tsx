import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  FlatList as NativeFlatList,
  Keyboard,
  ScrollView as NativeScrollView,
  type FlatListProps,
  type ScrollViewProps,
} from 'react-native';
import { MainTabHorizontalScrollView, MainTabVerticalScrollBoundary } from '@/shared/navigation/MainTabGestures';
import { ScrollVisibility, useScrollVisibility } from './ScrollVisibility';
import { ScrollToTopButton } from './ScrollToTopButton';

// Only the outer vertical viewport owns the floating control. Horizontal
// carousels do not claim ownership, so they can live inside any screen.
const InsideScrollingContent = createContext(false);

type Options = Pick<
  ScrollViewProps,
  'onScroll' | 'onLayout' | 'onContentSizeChange'
> & {
  enabled: boolean;
};
function useScrollToTop({
  enabled,
  onScroll,
  onLayout,
  onContentSizeChange,
}: Options) {
  const viewport = useRef(600);
  const offset = useRef(0);
  const [visible, setVisible] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(Keyboard.isVisible());
  useEffect(() => {
    if (!enabled) return;
    setKeyboardOpen(Keyboard.isVisible());
    const show = Keyboard.addListener('keyboardDidShow', () =>
      setKeyboardOpen(true),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enabled]);
  const update = useCallback(
    () => setVisible(offset.current > Math.max(600, viewport.current)),
    [],
  );
  return {
    visible: enabled && visible && !keyboardOpen,
    onLayout: useCallback<NonNullable<ScrollViewProps['onLayout']>>(
      event => {
        viewport.current = event.nativeEvent.layout.height;
        update();
        onLayout?.(event);
      },
      [onLayout, update],
    ),
    onScroll: useCallback<NonNullable<ScrollViewProps['onScroll']>>(
      event => {
        offset.current = event.nativeEvent.contentOffset.y;
        update();
        onScroll?.(event);
      },
      [onScroll, update],
    ),
    onContentSizeChange: useCallback(
      (width: number, height: number) => {
        offset.current = Math.min(
          offset.current,
          Math.max(0, height - viewport.current),
        );
        update();
        onContentSizeChange?.(width, height);
      },
      [onContentSizeChange, update],
    ),
  };
}

/** Same native scroll view, refs and callbacks, with a floating return-to-top control. */
export type ScrollView = NativeScrollView;
export const ScrollView = forwardRef<NativeScrollView, ScrollViewProps>(
  function ScrollViewWithTopButton(props, forwardedRef) {
    const parentScrolls = useContext(InsideScrollingContent);
    const enabled =
      !parentScrolls &&
      !props.horizontal &&
      !props.pagingEnabled &&
      props.scrollEnabled !== false;
    const scroll = useRef<NativeScrollView | null>(null);
    const control = useScrollToTop({ ...props, enabled });
    const visibility = useScrollVisibility();
    const ScrollComponent = props.horizontal ? MainTabHorizontalScrollView : NativeScrollView;
    const scrollView = (
      <ScrollComponent
        {...props}
        ref={useCallback(
          (node: NativeScrollView | null) => {
            scroll.current = node;
            if (typeof forwardedRef === 'function') forwardedRef(node);
            else if (forwardedRef) forwardedRef.current = node;
          },
          [forwardedRef],
        )}
        scrollEventThrottle={props.scrollEventThrottle ?? 16}
        onScroll={event => {
          control.onScroll(event);
          visibility.notify();
        }}
        onLayout={control.onLayout}
        onContentSizeChange={(width, height) => {
          control.onContentSizeChange(width, height);
          visibility.notify();
        }}
      >
        <InsideScrollingContent.Provider value={parentScrolls || enabled}>
          {enabled ? (
            <ScrollVisibility.Provider value={visibility.listeners}>
              {props.children}
            </ScrollVisibility.Provider>
          ) : props.children}
        </InsideScrollingContent.Provider>
      </ScrollComponent>
    );
    return (
      <>
        {!props.horizontal && !parentScrolls ? (
          <MainTabVerticalScrollBoundary>{scrollView}</MainTabVerticalScrollBoundary>
        ) : scrollView}
        {control.visible ? (
          <ScrollToTopButton
            onPress={() => scroll.current?.scrollTo({ y: 0, animated: true })}
          />
        ) : null}
      </>
    );
  },
);

export type FlatList<T> = NativeFlatList<T>;
type ScrollToTopFlatListProps<T> = FlatListProps<T> & { mainTabPagingEnabled?: boolean };
export const FlatList = forwardRef(function FlatListWithTopButton<T>(
  { mainTabPagingEnabled, ...props }: ScrollToTopFlatListProps<T>,
  forwardedRef: React.ForwardedRef<NativeFlatList<T>>,
) {
  const parentScrolls = useContext(InsideScrollingContent);
  const enabled =
    !parentScrolls &&
    !props.horizontal &&
    !props.inverted &&
    !props.pagingEnabled &&
    props.scrollEnabled !== false;
  const list = useRef<NativeFlatList<T> | null>(null);
  const control = useScrollToTop({ ...props, enabled });
  const scrollList = (
    <NativeFlatList
      {...props}
      ref={useCallback(
        (node: NativeFlatList<T> | null) => {
          list.current = node;
          if (typeof forwardedRef === 'function') forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        },
        [forwardedRef],
      )}
      scrollEventThrottle={props.scrollEventThrottle ?? 16}
      onScroll={control.onScroll}
      onLayout={control.onLayout}
      onContentSizeChange={control.onContentSizeChange}
    />
  );
  return (
    <>
      <InsideScrollingContent.Provider value={parentScrolls || enabled}>
        {mainTabPagingEnabled ? (
          <MainTabVerticalScrollBoundary>{scrollList}</MainTabVerticalScrollBoundary>
        ) : scrollList}
      </InsideScrollingContent.Provider>
      {control.visible ? (
        <ScrollToTopButton
          onPress={() =>
            list.current?.scrollToOffset({ offset: 0, animated: true })
          }
        />
      ) : null}
    </>
  );
}) as <T>(
  props: ScrollToTopFlatListProps<T> & React.RefAttributes<NativeFlatList<T>>,
) => React.ReactElement;
