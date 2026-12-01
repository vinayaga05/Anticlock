import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { StyleSheet, Text, TextInput, useWindowDimensions } from 'react-native';
import { ProductDetailText, ProductDetailTextInput } from './ProductDetailText';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(),
}));

it('updates native font and line measurements in place when system text size changes', () => {
  const dimensions = jest.mocked(useWindowDimensions);
  dimensions.mockReturnValue({
    width: 393,
    height: 852,
    scale: 3,
    fontScale: 1,
  });
  const content = (
    <>
      <ProductDetailText style={{ fontSize: 15, lineHeight: 22 }}>
        Seller
      </ProductDetailText>
      <ProductDetailTextInput
        value="600001"
        style={{ fontSize: 15, lineHeight: 22 }}
      />
    </>
  );
  let renderer!: Renderer.ReactTestRenderer;
  act(() => {
    renderer = Renderer.create(content);
  });
  const input = renderer.root.findByType(TextInput);
  dimensions.mockReturnValue({
    width: 393,
    height: 852,
    scale: 3,
    fontScale: 2,
  });
  act(() => {
    renderer.update(
      <>
        <ProductDetailText style={{ fontSize: 15, lineHeight: 22 }}>
          Seller
        </ProductDetailText>
        <ProductDetailTextInput
          value="600001"
          style={{ fontSize: 15, lineHeight: 22 }}
        />
      </>,
    );
  });
  expect(
    StyleSheet.flatten(renderer.root.findByType(Text).props.style),
  ).toMatchObject({ fontSize: 30, lineHeight: 44 });
  expect(renderer.root.findByType(Text).props.allowFontScaling).toBe(false);
  expect(renderer.root.findByType(TextInput)).toBe(input);
  expect(input.props.value).toBe('600001');
  expect(StyleSheet.flatten(input.props.style)).toMatchObject({
    fontSize: 30,
    lineHeight: 44,
  });
  act(() => renderer.unmount());
});
