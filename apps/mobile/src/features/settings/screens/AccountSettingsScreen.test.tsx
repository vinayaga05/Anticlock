jest.mock('@tanstack/react-query', () => ({ ...jest.requireActual('@tanstack/react-query'), useQueryClient: () => ({ clear: jest.fn() }) }));
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Alert, Linking, Switch, Text } from 'react-native';
import { byTestId, countTestId } from '@/test/componentMocks';
import { AccountSettingsScreen } from './AccountSettingsScreen';

jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock('react-native-safe-area-context', () => require('@/test/componentMocks').safeAreaModule);
let mockReferralEnabled = false;
jest.mock('@/features/referrals/api', () => ({
  useReferralOffer: () => ({ data: { enabled: mockReferralEnabled, offer: { referrerRewardPaise: 5000, newUserRewardPaise: 2500 } } }),
  useRewards: () => ({ data: { availablePaise: 5000 } }),
}));

jest.mock('@/features/fitness/api/fitnessApi', () => ({
  useFitnessQuery: () => ({ data: undefined, isPending: false, isError: false, refetch: jest.fn() }),
}));
let mockInfluencerStatus: 'pending' | 'approved' | 'suspended' | undefined;
jest.mock('@/features/influencers/applicationApi', () => ({
  useInfluencerApplication: () => ({ data: { application: mockInfluencerStatus ? { status: mockInfluencerStatus } : null } }),
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useFocusEffect: jest.fn(),
  useIsFocused: () => true,
}));
jest.mock('@/shared/store/themeStore', () => ({
  useThemeStore: (selector: (state: unknown) => unknown) =>
    selector({ mode: 'light', setMode: jest.fn() }),
}));
jest.mock('@/shared/context/AuthProvider', () => ({
  useAuth: () => ({
    user: { id: 'u1', displayName: 'Arjun Mehta', avatarUrl: null },
    logout: jest.fn(),
  }),
}));
jest.mock('@/features/assistant/components/AssistantPrivacySection', () => ({
  AssistantPrivacySection: () => null,
}));
jest.mock('@/features/assistant/store/assistantStore', () => ({
  useAssistantStore: { getState: () => ({ openAssistant: jest.fn() }) },
}));

const personal = {
  type: 'user' as const,
  id: 'u1',
  name: 'Arjun Mehta',
  avatarUrl: 'https://img/arjun.jpg',
  profileType: 'personal' as const,
};
const lotus = {
  type: 'provider' as const,
  id: 'b1',
  name: 'Lotus Yoga Studio',
  avatarUrl: 'https://img/lotus.jpg',
  profileType: 'business' as const,
  publisher: {
    id: 'b1',
    type: 'business' as const,
    displayName: 'Lotus Yoga Studio',
    handle: 'lotusyoga',
    avatarUrl: 'https://img/lotus.jpg',
    verified: true,
    businessCategory: 'Yoga Studio',
  },
};
const application = (over: Record<string, unknown>) => ({
  providerKind: 'business',
  categoryIds: [],
  submittedAt: null,
  reviewedAt: null,
  infoRequestMessage: null,
  reviewNotes: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...over,
});
const mockApplications = [
  application({ id: 'app-1', businessName: 'Lotus Yoga Studio', status: 'approved', providerId: 'b1' }),
  application({ id: 'app-2', businessName: 'Urban Fade Barbers', status: 'pending_review', providerId: null }),
];

let mockActive: typeof personal | typeof lotus = personal;
const mockSetActive = jest.fn();
const mockUpdatePrivacy = jest.fn();
const mockProfilePrivacy = { isPrivate: false, showInFollowSuggestions: true };
jest.mock('@/shared/publishing/useActiveProfile', () => ({
  useActiveProfile: () => ({
    identities: [personal, lotus],
    active: mockActive,
    setActive: mockSetActive,
  }),
}));
jest.mock('@/shared/api/providerHooks', () => ({
  useProviderApplicationsQuery: () => ({ data: mockApplications }),
}));
jest.mock('@/shared/api/storyHooks', () => ({
  useContentProfileQuery: () => ({ data: mockProfilePrivacy }),
}));
jest.mock('@/shared/api/profileFollows', () => ({
  useProfilePrivacyMutation: (profile: unknown) => ({ mutate: (settings: unknown) => mockUpdatePrivacy(profile, settings), isPending: false }),
  useFollowRequestsQuery: () => ({ data: [] }),
  useFollowRequestAction: () => ({ mutate: jest.fn(), isPending: false }),
}));

const renderers: ReactTestRenderer.ReactTestRenderer[] = [];
function render(expandAccount = true) {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<AccountSettingsScreen />);
  });
  renderers.push(renderer);
  if (expandAccount) ReactTestRenderer.act(() => byTestId(renderer, 'row-account-settings').props.onPress());
  const texts = () =>
    renderer.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  return { renderer, texts };
}

beforeEach(() => {
  mockNavigate.mockClear();
  mockSetActive.mockClear();
  mockUpdatePrivacy.mockClear();
  mockProfilePrivacy.showInFollowSuggestions = true;
  mockActive = personal;
  mockReferralEnabled = false;
  mockInfluencerStatus = undefined;
});

afterEach(() => {
  jest.restoreAllMocks();
  ReactTestRenderer.act(() => renderers.splice(0).forEach(renderer => renderer.unmount()));
});

describe('AccountSettingsScreen (profile hub)', () => {
  it('opens both referral tiles from the profile hub when enabled', () => {
    mockReferralEnabled = true;
    const { renderer } = render();
    for (const label of ['Refer & Earn, Give ₹25. Get ₹50.', 'My Rewards, ₹50 available']) {
      const action = renderer.root.findAll(node => node.props.accessibilityLabel === label && !!node.props.onPress)[0];
      ReactTestRenderer.act(() => action.props.onPress());
    }
    expect(mockNavigate.mock.calls).toEqual([['ReferEarn'], ['MyRewards']]);
  });
  it('opens My Bookings and Notifications directly from their Settings shortcuts', () => {
    const { renderer } = render();
    const bookings = byTestId(renderer, 'tile-bookings');
    expect(bookings.props.accessibilityLabel).toBe('My Bookings');
    ReactTestRenderer.act(() => bookings.props.onPress());
    ReactTestRenderer.act(() => byTestId(renderer, 'row-notifications').props.onPress());
    expect(mockNavigate.mock.calls).toEqual([['MyBookings'], ['Notifications']]);
  });

  it('edits suggestion eligibility for the active profile from Privacy', () => {
    mockActive = lotus;
    const { renderer } = render();
    ReactTestRenderer.act(() => byTestId(renderer, 'row-privacy').props.onPress());
    const toggle = renderer.root.findByType(Switch);
    expect(toggle.props.accessibilityLabel).toBe('Show my profile in suggestions');
    expect(toggle.props.value).toBe(true);
    ReactTestRenderer.act(() => toggle.props.onValueChange(false));
    expect(mockUpdatePrivacy).toHaveBeenCalledWith({ id: 'b1', type: 'business' }, { showInFollowSuggestions: false });
  });
  it('personal active: provider CTA, personal actions, no business section', () => {
    const { renderer, texts } = render();
    expect(byTestId(renderer, 'active-profile-name').props.children).toBe('Arjun Mehta');
    expect(texts()).toEqual(
      expect.arrayContaining(['Personal', 'View profile', 'Edit profile', 'Become a Business Partner']),
    );
    expect(countTestId(renderer, 'section-business')).toBe(0);
    expect(countTestId(renderer, 'become-provider-card')).toBeGreaterThan(0);
    const profileCard = byTestId(renderer, 'active-profile-card');
    for (const id of ['switch-active-profile', 'row-view-profile', 'row-edit-profile']) {
      expect(profileCard.findAllByProps({ testID: id }).length).toBeGreaterThan(0);
    }
    // Pending application surfaces as a state chip on My businesses.
    const labels = renderer.root
      .findAll(node => node.props.testID === 'row-my-businesses' && node.props.accessibilityLabel)
      .map(node => node.props.accessibilityLabel);
    expect(labels[0]).toBe('My businesses, Under review');

    ReactTestRenderer.act(() => byTestId(renderer, 'become-provider-action').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('ProviderApplicationStart');
    ReactTestRenderer.act(() => byTestId(renderer, 'row-view-profile').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('Profile', { profileType: 'personal', profileId: 'u1' });
    ReactTestRenderer.act(() => byTestId(renderer, 'row-edit-profile').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('EditProfile');
  });

  it('business active: business actions with status chip, logo card, no CTA', () => {
    mockActive = lotus;
    const { renderer, texts } = render();
    expect(byTestId(renderer, 'active-profile-name').props.children).toBe('Lotus Yoga Studio');
    expect(texts()).toEqual(
      expect.arrayContaining(['Business', '@lotusyoga', 'Business details', 'Approved', 'Post', 'Clip', 'Story']),
    );
    expect(countTestId(renderer, 'section-business')).toBeGreaterThan(0);
    expect(countTestId(renderer, 'become-provider-card')).toBe(0);
    expect(countTestId(renderer, 'row-edit-profile')).toBe(0);

    ReactTestRenderer.act(() => byTestId(renderer, 'row-business-details').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('ProviderApplicationStatus', { applicationId: 'app-1' });
    ReactTestRenderer.act(() => byTestId(renderer, 'row-view-profile').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('BusinessProfile', { providerId: 'b1' });
  });

  it('hides rows without a destination and never shows technical terms', () => {
    mockActive = lotus;
    const all = render().texts().join(' | ');
    for (const hidden of ['Language', 'Security', 'Manage services', 'Availability', 'Products', 'Earnings']) {
      expect(all).not.toContain(hidden);
    }
    expect(all).not.toMatch(/under_review|publisherProfileId|ownerUserId|provider_id/);
    expect(all).toContain('Log out');
    expect(all).toContain('Help');
  });

  it('switcher: opens from the active card and applies the selection globally', () => {
    const { renderer, texts } = render();
    expect(countTestId(renderer, 'profile-switcher-sheet')).toBe(0);
    ReactTestRenderer.act(() => byTestId(renderer, 'switch-active-profile').props.onPress());
    expect(countTestId(renderer, 'profile-switcher-sheet')).toBeGreaterThan(0);
    expect(texts()).toEqual(expect.arrayContaining(['Urban Fade Barbers', 'Under review', 'Add business']));

    ReactTestRenderer.act(() => byTestId(renderer, 'switcher-row-b1').props.onPress());
    expect(mockSetActive).toHaveBeenCalledWith(lotus);
    expect(countTestId(renderer, 'profile-switcher-sheet')).toBe(0);
  });

  it('switcher: add business routes to the existing application flow', () => {
    const { renderer } = render();
    ReactTestRenderer.act(() => byTestId(renderer, 'switch-active-profile').props.onPress());
    ReactTestRenderer.act(() => byTestId(renderer, 'switcher-add-business').props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('ProviderApplicationStart');
  });

  it.each(['pending', 'suspended', 'approved'] as const)('only offers Influencer switching for approved access (%s)', status => {
    mockInfluencerStatus = status;
    const { renderer, texts } = render();
    expect(texts()).toContain(status === 'approved' ? 'Influencer' : 'Influencer application');
    if (status === 'pending') {
      expect(texts()).toContain('Approval pending');
      expect(texts()).toContain('Your application is awaiting admin review.');
    } else {
      expect(texts()).not.toContain('Approval pending');
    }
    ReactTestRenderer.act(() => byTestId(renderer, 'switch-active-profile').props.onPress());
    const switchAction = renderer.root.findAll(node => node.props.accessibilityLabel === 'Open Influencer profile' && !!node.props.onPress)[0];
    if (status === 'approved') {
      ReactTestRenderer.act(() => switchAction.props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('InfluencerWorkspace');
    } else {
      expect(switchAction).toBeUndefined();
    }
  });
});

it.each(['personal','business'])('opens personal Fitness from Settings with %s publishing active',type=>{mockActive=type==='business'?lotus:personal;const {renderer,texts}=render();expect(texts()).toContain('Fitness Space');expect(texts()).not.toContain("Today's Focus");expect(texts()).not.toContain('Key Stats');ReactTestRenderer.act(()=>byTestId(renderer,'settings-open-fitness').props.onPress());expect(mockNavigate).toHaveBeenCalledWith('FitnessHome');});

it('restored Fitness keeps legal pages and account closure accessible', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { renderer, texts } = render();
  expect(texts()).toContain('Fitness Space');
  ReactTestRenderer.act(() => byTestId(renderer, 'row-privacy-policy').props.onPress());
  expect(open).toHaveBeenCalledWith('https://knock.org.in/privacypolicy/');
  ReactTestRenderer.act(() => byTestId(renderer, 'row-terms').props.onPress());
  expect(open).toHaveBeenCalledWith('https://knock.org.in/termsandcondition/');
  ReactTestRenderer.act(() => byTestId(renderer, 'row-close-account').props.onPress());
  expect(alert).toHaveBeenCalledWith('Close your Knock account?', expect.stringContaining('cannot be undone'), expect.arrayContaining([expect.objectContaining({ text: 'Keep account' })]));
});

jest.mock('@/shared/services/notificationService', () => ({
  checkNotificationPermission: jest.fn(),
  openNotificationSettings: jest.fn(),
  requestNotificationPermission: jest.fn(),
}));


it('combines account options in a collapsed group while keeping logout available', () => {
  const { renderer } = render(false);
  expect(countTestId(renderer, 'row-help')).toBe(0);
  expect(countTestId(renderer, 'row-privacy-policy')).toBe(0);
  expect(countTestId(renderer, 'row-assistant-privacy')).toBe(0);
  expect(countTestId(renderer, 'row-logout')).toBeGreaterThan(0);
  ReactTestRenderer.act(() => byTestId(renderer, 'row-account-settings').props.onPress());
  for (const id of ['row-help', 'row-privacy-policy', 'row-terms', 'row-assistant-privacy', 'row-close-account']) {
    expect(countTestId(renderer, id)).toBeGreaterThan(0);
  }
  ReactTestRenderer.act(() => byTestId(renderer, 'row-account-settings').props.onPress());
  expect(countTestId(renderer, 'row-help')).toBe(0);
});
