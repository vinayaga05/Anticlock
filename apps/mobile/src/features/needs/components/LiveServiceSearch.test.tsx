import React from 'react';
import { Linking, Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Renderer from 'react-test-renderer';
import { LiveServiceSearch } from './LiveServiceSearch';
import { apiRequest } from '@/shared/api/client';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@/features/services/components/ProviderCardMedia', () => ({ ProviderCardMedia: () => null }));
jest.mock('@/shared/components/ScrollVisibility', () => ({useSeenOnScreen:()=>({ref:null,seen:false})}));
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/features/services/components/ProviderCard', () => ({
  ProviderCardLayout: (p: any) => require('react').createElement('result-card', p, p.children),
}));
jest.mock('./ProviderMap', () => ({
  ProviderMap: (p: any) => require('react').createElement('map', p),
}));

const request = apiRequest as jest.Mock;
let tree: Renderer.ReactTestRenderer;
let client: QueryClient;
function screen(map = false, district = 'Puducherry') {
  return (
    <QueryClientProvider client={client}>
      <LiveServiceSearch search={{categoryId:'fitness.yoga', district}} map={map} providers={[]} />
    </QueryClientProvider>
  );
}
beforeEach(() => {
  request.mockReset();
  client = new QueryClient();

});
afterEach(() => {
  Renderer.act(() => tree.unmount());
  client.clear();
  jest.restoreAllMocks();
});
test('loads automatically, shares cards with the map and replaces results on district change', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const googleMapsUri = 'https://www.google.com/maps/search/?api=1&query_place_id=example';
  request.mockResolvedValueOnce({data:[{
    name:'Example', address:'Street', placeId:'example', latitude:11.95, longitude:79.8,
    googleMapsUri, rating:4.2, userRatingCount:43, attributions:[],
  }]});
  await Renderer.act(async () => { tree = Renderer.create(screen()); await new Promise(resolve => setTimeout(resolve, 30)); });
  await Renderer.act(async () => { await new Promise(resolve => setTimeout(resolve,30)); });
  expect(request).toHaveBeenCalledWith('/v1/service-directory/google-search?categoryId=fitness.yoga&district=Puducherry', expect.anything());
  const card = tree.root.findByType('result-card' as any);
  expect(card.findAllByType(Text).some(t => t.props.children === '4.2 ★ · 43 reviews · Google Maps ↗')).toBe(true);
  card.props.onPress();
  expect(open).toHaveBeenCalledWith(googleMapsUri);
  Renderer.act(() => tree.update(screen(true)));
  expect(tree.root.findByType('map' as any).props.entries[0].name).toBe('Example');
  request.mockResolvedValueOnce({data:[]});
  await Renderer.act(async () => { tree.update(screen(false, 'Mahe')); await new Promise(resolve => setTimeout(resolve,30)); });
  expect(tree.root.findAllByType('result-card' as any)).toHaveLength(0);
  expect(request).toHaveBeenCalledTimes(2);
});
test('distinguishes no matches from a failed request and leaves a manual retry', async () => {
  request
    .mockResolvedValueOnce({data:[]})
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({data:[]});
  await Renderer.act(async () => { tree = Renderer.create(screen()); await new Promise(resolve => setTimeout(resolve,30)); });
  await Renderer.act(async () => { await new Promise(resolve => setTimeout(resolve,30)); });
  expect(tree.root.findByType(DirectoryFeedback).props).toEqual(expect.objectContaining({
    kind: 'empty',
    title: 'No Google Maps matches in Puducherry',
    description: 'Try another service or a nearby location.',
  }));
  await Renderer.act(async () => { await client.invalidateQueries(); await new Promise(resolve => setTimeout(resolve,30)); });
  await Renderer.act(async () => { await new Promise(resolve => setTimeout(resolve,30)); });
  const failure = tree.root.findByType(DirectoryFeedback);
  expect(failure.props).toEqual(expect.objectContaining({
    kind: 'error',
    title: 'Couldn’t search Google Maps in Puducherry',
    actionLabel: 'Retry Google Maps',
  }));
  expect(request).toHaveBeenCalledTimes(2);
  await Renderer.act(async () => {
    failure.props.onAction();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  expect(request).toHaveBeenCalledTimes(3);
  expect(tree.root.findByType(DirectoryFeedback).props.kind).toBe('empty');
});
