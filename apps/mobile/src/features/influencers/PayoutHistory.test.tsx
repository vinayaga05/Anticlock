import React from 'react';
import Renderer from 'react-test-renderer';
import { Text } from 'react-native';
import { Button } from '@/shared/components/Button';
import type { Dashboard } from './api';
import { PayoutHistory } from './PayoutHistory';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/Button', () => ({ Button: () => null }));
jest.mock('@/shared/components/ScreenContainer', () => ({ ScreenContainer: ({ children }: React.PropsWithChildren) => children }));
jest.mock('@/shared/components/Card', () => ({ Card: ({ children }: React.PropsWithChildren) => children }));

const failure: Dashboard['payouts'][number] = {
  id: 'failed-payout',
  amount: 9000,
  status: 'failed',
  scheduledAt: '2026-11-27T12:00:00Z',
  paidAt: null,
  providerReference: 'first-transfer',
  failureReason: 'Transfer rejected',
  retryOf: null,
};

test('shows the original failure and the linked retry while waiting for its transfer confirmation', () => {
  const retry: Dashboard['payouts'][number] = {
    ...failure,
    id: 'retry-payout',
    status: 'processing',
    scheduledAt: '2026-11-28T12:00:00Z',
    providerReference: null,
    failureReason: null,
    retryOf: failure.id,
  };
  const refresh = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    tree = Renderer.create(<PayoutHistory data={{
      payouts: [retry, failure],
      nextPayoutAt: null,
      minimumPayoutAmount: 5000,
      payoutSetup: { status: 'ready', providerAccountReference: 'account-1' },
    }} refreshing={false} onRefresh={refresh} onOpenSettings={jest.fn()} />);
  });

  const copy = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  expect(copy).toContain('Retry processing');
  expect(copy).toContain('Transfer rejected');
  expect(copy).toContain('Awaiting transfer confirmation.');
  expect(tree.root.findAllByType(Button).map(node => node.props.title)).not.toContain('Review payout details');
  Renderer.act(() => tree.root.findByType(Button).props.onPress());
  expect(refresh).toHaveBeenCalledTimes(1);
  Renderer.act(() => tree.unmount());
});
