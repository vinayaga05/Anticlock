import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Image, Text} from 'react-native';
import {CatalogImage} from './CatalogImage';
test('failed remote artwork shows a fallback and a new server URL loads normally', () => {
  let tree!: Renderer.ReactTestRenderer;
  act(() => { tree=Renderer.create(<CatalogImage source={{uri:'https://example.com/a.webp'}} fallback={<Text>Service icon</Text>} />); });
  act(() => { tree.root.findByType(Image).props.onError({nativeEvent:{error:'offline'}}); });
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(tree.root.findByType(Text).props.children).toBe('Service icon');
  act(() => { tree.update(<CatalogImage source={{uri:'https://example.com/b.webp'}} fallback={<Text>Service icon</Text>} />); });
  expect(tree.root.findByType(Image).props.source.uri).toBe('https://example.com/b.webp');
  act(() => tree.unmount());
});
