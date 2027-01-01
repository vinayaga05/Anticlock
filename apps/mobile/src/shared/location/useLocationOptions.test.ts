import React from 'react';
import Renderer from 'react-test-renderer';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { findLocationDistrict, locationChildren } from './locationData';
import { useLocationOptions } from './useLocationOptions';

const mockUseShopLocalities = jest.fn();
jest.mock('@/features/shop/shopDiscovery', () => ({
  useShopSearch: (query: string) => query,
  useShopLocalities: (...args: unknown[]) => mockUseShopLocalities(...args),
}));
jest.mock('@/shared/api/serviceDirectory', () => ({
  useDirectoryAreas: () => ({ data: [], refetch: jest.fn() }),
}));

const viewer: ProfileRef = { type: 'personal', id: 'viewer' };
const district = findLocationDistrict('Chengalpattu')!;
const tambaram = locationChildren(district).find(node => node.name === 'Tambaram')!;
let tree: Renderer.ReactTestRenderer | undefined;
let current: ReturnType<typeof useLocationOptions>;

function Options(props: Parameters<typeof useLocationOptions>[0]) {
  current = useLocationOptions(props);
  return null;
}

function renderOptions(props: Parameters<typeof useLocationOptions>[0]) {
  Renderer.act(() => {
    const node = React.createElement(Options, props);
    if (tree) tree.update(node);
    else tree = Renderer.create(node);
  });
  return current;
}

afterEach(() => {
  Renderer.act(() => tree?.unmount());
  tree = undefined;
});

beforeEach(() => {
  mockUseShopLocalities.mockReset();
  mockUseShopLocalities.mockImplementation((term: string, _viewer: ProfileRef, enabled: boolean) => ({
    data: {
      localities: enabled && ['Sela', 'Sela, Tambaram', 'Tambaram'].includes(term)
        ? [{ city: 'Tambaram', area: 'Selaiyur' }]
        : [],
    },
    refetch: jest.fn(),
  }));
});

it('keeps merchants registered under a town when searching its broader district', () => {
  const result = renderOptions({ parent: district, query: 'Sela', viewer });
  expect(mockUseShopLocalities).toHaveBeenCalledWith('Sela', viewer, true);
  expect(mockUseShopLocalities).toHaveBeenCalledWith('Sela, Chengalpattu', viewer, true);
  expect(result.nodes).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'Selaiyur', city: 'Tambaram', district: 'Chengalpattu' }),
  ]));
});

it('qualifies scoped Shop browse and search with the registered city', () => {
  const result = renderOptions({ parent: tambaram, query: '', viewer });
  expect(mockUseShopLocalities).toHaveBeenCalledWith('Tambaram', viewer, true);
  expect(result.nodes).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'Selaiyur', parentId: tambaram.id }),
  ]));
  renderOptions({ parent: tambaram, query: 'Sela', viewer });
  expect(mockUseShopLocalities).toHaveBeenCalledWith('Sela, Tambaram', viewer, true);
});

it('does not request private Shop suggestions when the picker has no Shop viewer', () => {
  renderOptions({ parent: district, query: '' });
  expect(mockUseShopLocalities).toHaveBeenCalledWith('', undefined, false);
  expect(mockUseShopLocalities).toHaveBeenCalledWith('Chengalpattu', undefined, false);
});
