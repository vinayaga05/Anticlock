import { CommonActions, StackRouter, type ParamListBase, type StackNavigationState } from '@react-navigation/native';
import { videoBackAction, videoBackLabel } from './videoViewerNavigation';

const router = StackRouter({ initialRouteName: 'Main' });
const options = { routeNames: ['Main', 'Search', 'SavedHub', 'Profile', 'Notifications', 'SharedFlashPost', 'FlashVideos', 'SharedClip'], routeParamList: {}, routeGetIdList: {} };

it.each(['Main', 'Search', 'SavedHub', 'Profile', 'Notifications', 'SharedFlashPost'])(
  'closes exactly one viewer above %s without replacing its origin state', name => {
    const origin = { name, key: 'origin', params: { query: 'fitness', filter: 'following' }, state: name === 'Main'
      ? { index: 1, routes: [{ key: 'clips', name: 'PlayFeed' }, { key: 'flash', name: 'Flash' }] } : undefined };
    const state = router.getRehydratedState({ stale: true, index: 1, routes: [origin, { key: 'viewer', name: 'FlashVideos', params: { initialIndex: 4 } }] }, options);
    const closed = router.getStateForAction(state, videoBackAction(state, 'Flash'), options) as StackNavigationState<ParamListBase>;
    expect(closed.routes).toHaveLength(1);
    expect(closed.routes[0]).toBe(state.routes[0]);
    expect(closed.routes[0].state).toBe(origin.state);
    const systemBack = router.getStateForAction(state, CommonActions.goBack(), options);
    expect(closed).toEqual(systemBack);
  },
);

it.each(['Flash', 'PlayFeed'] as const)('replaces an orphaned viewer with %s without leaving a back loop', fallback => {
  const state = router.getRehydratedState({ stale: true, index: 0, routes: [{ name: 'SharedClip', key: 'orphan' }] }, options);
  const closed = router.getStateForAction(state, videoBackAction(state, fallback), options) as StackNavigationState<ParamListBase>;
  expect(closed.routes).toHaveLength(1);
  expect(closed.routes[0]).toMatchObject({ name: 'Main', params: { screen: fallback } });
  expect(router.getStateForAction(closed, CommonActions.goBack(), options)).toBeNull();
});

it.each([
  ['Search', 'Back to Search'], ['SavedHub', 'Back to Saved'], ['Profile', 'Back to profile'],
  ['Notifications', 'Back to notifications'], ['SharedFlashPost', 'Back to post'], ['Thread', 'Back to conversation'],
])('labels the actual %s origin', (name, label) => {
  expect(videoBackLabel({ stale: true, index: 1, routes: [{ name }, { name: 'FlashVideos' }] }, 'Flash')).toBe(label);
});

it('labels the selected tab instead of assuming all viewers came from Flash', () => {
  const state = { stale: true as const, index: 1, routes: [
    { name: 'Main', state: { index: 1, routes: [{ name: 'PlayFeed' }, { name: 'Flash' }] } },
    { name: 'FlashVideos' },
  ] };
  expect(videoBackLabel(state, 'PlayFeed')).toBe('Back to Flash');
});
