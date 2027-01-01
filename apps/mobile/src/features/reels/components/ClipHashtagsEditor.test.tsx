import React from 'react';
import { TextInput } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import { ClipHashtagsEditor } from './ClipHashtagsEditor';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);

let tree: Renderer.ReactTestRenderer;
const onChangeText = jest.fn();
const findChip = (label: string) => tree.root
  .findAllByType(PressableScale)
  .find(chip => chip.props.accessibilityLabel === label);
const press = (label: string) => act(() => findChip(label)!.props.onPress());
const field = () => tree.root.findByType(TextInput);

afterEach(() => {
  act(() => tree.unmount());
  jest.clearAllMocks();
});

it('adds a tag suggested by the caption and removes a saved tag without duplicating it', () => {
  act(() => {
    tree = Renderer.create(
      <ClipHashtagsEditor value="#Travel" onChangeText={onChangeText} caption="A travel diary #Postcards" />,
    );
  });
  expect(findChip('Add #travel')).toBeUndefined();

  press('Add #postcards');
  expect(onChangeText).toHaveBeenLastCalledWith('#travel #postcards');
  expect(findChip('Add #postcards')).toBeUndefined();

  press('Remove #travel');
  expect(onChangeText).toHaveBeenLastCalledWith('#postcards');
});

it('completes a typed prefix with a suggestion and includes custom input before submitting it', () => {
  act(() => {
    tree = Renderer.create(<ClipHashtagsEditor value="" onChangeText={onChangeText} caption="" />);
  });
  act(() => field().props.onChangeText('#week'));
  press('Add #weekend');
  expect(onChangeText).toHaveBeenLastCalledWith('#weekend');
  expect(field().props.value).toBe('');

  act(() => field().props.onChangeText('#New_Tag'));
  expect(onChangeText).toHaveBeenLastCalledWith('#weekend #New_Tag');
  act(() => field().props.onSubmitEditing());
  expect(onChangeText).toHaveBeenLastCalledWith('#weekend #new_tag');
});
