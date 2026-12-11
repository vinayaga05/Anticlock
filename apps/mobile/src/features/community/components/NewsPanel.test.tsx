import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { NewsPanel } from './NewsPanel';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: any) => children }));
jest.mock('@/shared/components/Button', () => ({ Button: (props: any) => { const { Pressable } = require('react-native'); return <Pressable {...props} />; } }));
jest.mock('react-native-video', () => 'Video');
jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: { id: 'personal', type: 'user' } }) }));
let mockQuery: any;
let mockOptions: any;
jest.mock('@tanstack/react-query', () => ({ useQuery: (options: any) => { mockOptions = options; return mockQuery; } }));
const mockRequest = jest.fn();
jest.mock('@/shared/api/client', () => ({ apiRequest: (...args: any[]) => mockRequest(...args) }));
function render() { let r!: Renderer.ReactTestRenderer; Renderer.act(() => { r = Renderer.create(<NewsPanel />); }); return r; }
beforeEach(() => { mockQuery = { data: { items: [] }, refetch: jest.fn() }; });
test('loads the News format for the active viewing profile', async () => {
  const r = render(); await mockOptions.queryFn();
  expect(mockRequest).toHaveBeenCalledWith('/v1/content/posts?format=news&limit=50&viewerProfileId=personal&viewerProfileType=personal');
  expect(r.root.findAllByType(Text).map(node => node.props.children)).toContain('No news yet'); Renderer.act(() => r.unmount());
});
test('renders returned headline, content, publisher and video without autoplay', () => {
  mockQuery.data.items = [{ id: 'post', headline: 'A headline', caption: 'The content', publisher: { displayName: 'Reporter' }, media: [{ id: 'video', kind: 'video', url: 'https://example.com/video.mp4' }] }];
  const r = render(); const labels = r.root.findAllByType(Text).map(node => node.props.children);
  expect(labels).toEqual(expect.arrayContaining(['A headline', 'The content', 'Reporter']));
  expect(r.root.findAll(node => node.props.accessibilityLabel === 'News video')[0].props.paused).toBe(true); Renderer.act(() => r.unmount());
});
test('exposes an independent news retry after a load failure', () => {
  mockQuery.error = new Error('offline'); const r = render();
  const retry = r.root.findAll(node => node.props.title === 'Retry news' && node.props.onPress)[0];
  Renderer.act(() => retry.props.onPress()); expect(mockQuery.refetch).toHaveBeenCalledTimes(1); Renderer.act(() => r.unmount());
});
