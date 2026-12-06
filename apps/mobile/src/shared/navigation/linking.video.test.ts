import { CommonActions, StackRouter, type StackNavigationState, type ParamListBase } from '@react-navigation/native';
import { linking } from './linking';

const clipId = '4b679400-aeb1-4ab8-b8d8-d7028c064072';

it('opens a shared reel as a stack viewer instead of changing the underlying Clips tab', () => {
  const state = linking.getStateFromPath!(`reels/${clipId}`, linking.config)!;
  expect(state.routes.at(-1)).toMatchObject({ name: 'SharedClip', params: { clipId } });
});

it('preserves the exact Main/Flash route when a warm reel link opens and closes', () => {
  const router = StackRouter({ initialRouteName: 'Main' });
  const options = { routeNames: ['Main', 'Search', 'SharedClip'], routeParamList: {}, routeGetIdList: {} };
  const main = { key: 'original-main', name: 'Main', state: { index: 1, routes: [
    { key: 'clips', name: 'PlayFeed' }, { key: 'original-flash', name: 'Flash', params: { filter: 'following' } },
  ] } };
  const initial = router.getRehydratedState({ stale: true, index: 0, routes: [main] }, options);
  const linked = linking.getStateFromPath!(`reels/${clipId}`, linking.config)!;
  const action = linking.getActionFromState!(linked, linking.config)!;
  const opened = router.getStateForAction(initial, action, options)! as StackNavigationState<ParamListBase>;
  expect(opened.routes.map(route => route.name)).toEqual(['Main', 'SharedClip']);
  expect(opened.routes[0]).toBe(initial.routes[0]);
  const closed = router.getStateForAction(opened, CommonActions.goBack(), options)! as StackNavigationState<ParamListBase>;
  expect(closed.routes[closed.index]).toBe(initial.routes[0]);
  expect(closed.routes[0].state).toBe(main.state);
});
