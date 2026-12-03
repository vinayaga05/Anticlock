import React, {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Keyboard,
  Platform,
  StyleSheet,
  TextInput,
  type ScrollViewProps,
} from 'react-native';

import { ScrollView } from './ScrollToTop';

export type KeyboardAwareScrollView = ScrollView;

/** Reveal focused descendants using the actual viewport after keyboard avoidance/resizing. */
export const KeyboardAwareScrollView = forwardRef<ScrollView, ScrollViewProps>(
  function KeyboardAwareScrollView(
    {
      children,
      onFocus,
      onBlur,
      onLayout,
      onScroll,
      contentContainerStyle,
      horizontal,
      ...props
    },
    forwardedRef,
  ) {
    const scroll = useRef<ScrollView>(null);
    const focused =
      useRef<ReturnType<typeof TextInput.State.currentlyFocusedInput>>(null);
    const offset = useRef(0);
    const keyboardTop = useRef<number | null>(null);
    const frame = useRef<number | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [overlap, setOverlap] = useState(0);
    const reveal = useCallback(() => {
      if (horizontal || !focused.current || keyboardTop.current == null) return;
      if (frame.current != null) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        const input = focused.current;
        const top = keyboardTop.current;
        if (
          !input ||
          input !== TextInput.State.currentlyFocusedInput() ||
          top == null
        )
          return;
        scroll.current
          ?.getNativeScrollRef()
          ?.measureInWindow((_x, y, _width, height) => {
            if (height <= 0) return;
            const bottom = Math.min(y + height, top);
            setOverlap(Math.max(0, y + height - top) + 16);
            input.measureInWindow((_ix, inputY, _iw, inputHeight) => {
              if (
                focused.current !== input ||
                input !== TextInput.State.currentlyFocusedInput()
              )
                return;
              const delta = inputY + inputHeight + 16 - bottom;
              if (delta > 0)
                scroll.current?.scrollTo({
                  y: offset.current + delta,
                  animated: true,
                });
              else if (inputY < y + 12)
                scroll.current?.scrollTo({
                  y: Math.max(0, offset.current + inputY - y - 12),
                  animated: true,
                });
            });
          });
      });
    }, [horizontal]);

    useEffect(() => {
      if (horizontal) return;
      const show = Keyboard.addListener('keyboardDidShow', event => {
        keyboardTop.current = event.endCoordinates.screenY;
        reveal();
      });
      const change = Keyboard.addListener('keyboardDidChangeFrame', event => {
        keyboardTop.current = event.endCoordinates.screenY;
        reveal();
      });
      const hide = Keyboard.addListener('keyboardDidHide', () => {
        keyboardTop.current = null;
        setOverlap(0);
      });
      return () => {
        show.remove();
        change.remove();
        hide.remove();
        if (frame.current != null) cancelAnimationFrame(frame.current);
        if (timer.current != null) clearTimeout(timer.current);
      };
    }, [horizontal, reveal]);
    useEffect(reveal, [overlap, reveal]);

    const padding = StyleSheet.flatten(contentContainerStyle)?.paddingBottom;
    return (
      <ScrollView
        {...props}
        horizontal={horizontal}
        ref={node => {
          scroll.current = node;
          if (typeof forwardedRef === 'function') forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        automaticallyAdjustKeyboardInsets={false}
        keyboardShouldPersistTaps={props.keyboardShouldPersistTaps ?? 'handled'}
        keyboardDismissMode={
          props.keyboardDismissMode ??
          (Platform.OS === 'ios' ? 'interactive' : 'on-drag')
        }
        contentContainerStyle={[
          contentContainerStyle,
          overlap > 0 && {
            paddingBottom:
              (typeof padding === 'number' ? padding : 0) + overlap,
          },
        ]}
        onFocus={event => {
          focused.current = TextInput.State.currentlyFocusedInput();
          keyboardTop.current =
            Keyboard.metrics()?.screenY ?? keyboardTop.current;
          reveal();
          // Focus can precede the native keyboard and scroll viewport layout.
          if (timer.current != null) clearTimeout(timer.current);
          timer.current = setTimeout(reveal, 300);
          onFocus?.(event);
        }}
        onBlur={event => {
          focused.current = null;
          onBlur?.(event);
        }}
        onLayout={event => {
          onLayout?.(event);
          reveal();
        }}
        onContentSizeChange={(width, height) => {
          props.onContentSizeChange?.(width, height);
          reveal();
        }}
        scrollEventThrottle={props.scrollEventThrottle ?? 16}
        onScroll={event => {
          offset.current = event.nativeEvent.contentOffset.y;
          onScroll?.(event);
        }}
      >
        {children}
      </ScrollView>
    );
  },
);
