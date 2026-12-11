import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { SearchFilterChips } from '@/features/assistant/search/SearchFilterChips';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView as ScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { NewsPanel } from '../components/NewsPanel';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useShallow } from 'zustand/react/shallow';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { AppHeader } from '@/shared/components/AppHeader';
import { FilterPills } from '@/shared/components/FilterPills';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ShopProductCard } from '@/features/shop/components/ShopProductCard';
import type { ExploreItem } from '@/shared/data/explore';
import { exploreEventFeedExpiresAt, type ExploreEvent, type Product } from '@anticlock/contracts';
import { useCommunityStore } from '@/shared/data/community';
import {
  ExploreEventCard,
  ExploreProductCard,
} from '@/features/community/components/ExploreCards';
import {
  ChallengeCard,
  DiscoverTeamCard,
  TeamCard,
} from '@/features/community/components/ClubChallengeCards';
import { SPORT_TAGS, CURRENT_USER_ID } from '@/shared/data/community';
import { ComplaintsPanel } from '@/features/community/components/ComplaintsPanel';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import {
  useExploreEventsQuery,
  useMyExploreEventsQuery,
} from '@/shared/api/exploreHooks';
import {
  useExploreProductsQuery,
  useProductCategoriesQuery,
  useMyProductsQuery,
} from '@/shared/api/shopHooks';

type HubFilter = 'all' | 'events' | 'complaints' | 'news';
type ModeTab = 'feed' | 'teams' | 'challenges' | 'products';
type TeamTab = 'mine' | 'discover';

const MODE_TABS: { id: ModeTab; label: string }[] = [
  { id: 'feed', label: 'Explore' },
  { id: 'teams', label: 'Teams' },
  { id: 'challenges', label: 'Challenges' },
  { id: 'products', label: 'Used products' },
];

const QUICK_FILTERS = [
  { id: 'following', label: 'Following', appliesTo: 'all' },
  { id: 'free', label: 'Free', appliesTo: 'events' },
  { id: 'under500', label: 'Under ₹500', appliesTo: 'products' },
] as const;

function eventItem(event: ExploreEvent): ExploreItem {
  const starts = new Date(event.startsAt);
  return {
    kind: 'event',
    id: event.id,
    title: event.title,
    imageUrl: event.media[0]?.thumbnailUrl ?? event.media[0]?.url ?? '',
    organizer: event.publisher.displayName,
    dateLabel: starts.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
    timeLabel: starts.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }),
    location:
      event.venueType === 'online'
        ? 'Online'
        : event.location?.name ??
          event.location?.address ??
          'Location to be announced',
    price: Math.round(event.price / 100),
    spotsLeft: event.availableCapacity,
    category: event.categoryId,
    meta: {
      reviewStatus: event.reviewStatus,
      visibility: event.requestedVisibility,
      submittedBy: event.publisher.displayName,
      submittedAt: event.submittedAt ?? event.createdAt,
      reviewNote: event.reviewReason ?? undefined,
    },
  };
}

function productItem(product: Product): ExploreItem {
  return {
    kind: 'product',
    id: product.id,
    title: product.name,
    imageUrl: product.images[0]?.thumbnailUrl ?? product.images[0]?.url ?? '',
    seller: product.publisher?.displayName ?? 'Knock Shop',
    price: product.price / 100,
    compareAtPrice:
      product.compareAtPrice == null ? undefined : product.compareAtPrice / 100,
    rating: 0,
    reviewCount: 0,
    category: product.categoryId,
    meta: {
      reviewStatus: product.reviewStatus,
      visibility: product.requestedVisibility,
      submittedBy: product.publisher?.displayName ?? 'Knock Shop',
      submittedAt: product.createdAt,
      reviewNote: product.reviewReason ?? undefined,
    },
  };
}

export function CommunitiesScreen() {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const productColumns =
    width < 350 || fontScale > 1.35 ? 1 : width >= 720 ? 3 : 2;
  const [productCategory, setProductCategory] = useState<string>();
  const [productSort, setProductSort] = useState<
    'recent' | 'price' | 'highPrice'
  >('recent');
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  useEffect(() => {
    if (route.params?.exploreFilter === 'news') { setMode('feed'); setFilter('news'); }
  }, [route.params?.submissionId, route.params?.exploreFilter]);
  const [mode, setMode] = useState<ModeTab>('feed');
  const [teamTab, setTeamTab] = useState<TeamTab>('mine');
  const [joining, setJoining] = useState(false);
  const [sportTag, setSportTag] = useState<string | null>(null);
  const [exploreFilter, setFilter] = useState<HubFilter>('all');
  const filter = mode === 'products' ? 'products' : exploreFilter;
  const showEvents = filter === 'all' || filter === 'events';
  const showProducts = mode === 'products';
  const exploreHeading =
    filter === 'news'
      ? 'News'
      : filter === 'products'
      ? 'Used products'
      : 'Events';
  const [quick, setQuick] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const { active } = useActiveProfile();
  const viewer = active
    ? { id: active.id, type: identityProfileType(active) }
    : undefined;
  const followingOnly = quick === 'following';
  const eventQuery = useExploreEventsQuery({
    search: query.trim() || undefined,
    following: followingOnly,
    freeOnly: quick === 'free',
    viewer,
  });
  const categoryQuery = useProductCategoriesQuery({ enabled: showProducts });
  const productQuery = useExploreProductsQuery({
    categoryId: productCategory,
    search: query.trim() || undefined,
    following: followingOnly,
    maxPrice: quick === 'under500' ? 50_000 : undefined,
    viewer,
  });
  const myEventsQuery = useMyExploreEventsQuery();
  const myProductsQuery = useMyProductsQuery();

  const myTeams = useCommunityStore(useShallow(s => s.getMyTeams()));
  const discoverTeams = useCommunityStore(
    useShallow(s => s.getDiscoverTeams({ sportTag })),
  );
  const joinTeam = useCommunityStore(s => s.joinTeam);
  const isMember = useCommunityStore(s => s.isMember);
  const joinRequests = useCommunityStore(s => s.joinRequests);
  const challenges = useCommunityStore(s => s.challenges);
  const getEligibleTeamsForChallenge = useCommunityStore(
    s => s.getEligibleTeamsForChallenge,
  );

  const eligibleTeams = joining
    ? discoverTeams.filter(
        team =>
          !isMember(team.id) &&
          !joinRequests.some(
            r =>
              r.teamId === team.id &&
              r.userId === CURRENT_USER_ID &&
              r.status === 'pending',
          ),
      )
    : discoverTeams;
  useGenieScreen(
    {
      domain: 'community',
      filters: {
        teams: (mode === 'teams' && teamTab === 'discover') || undefined,
        sport: sportTag && sportTag !== 'More' ? sportTag : undefined,
        joining: joining || undefined,
      },
      status: 'ready',
      message:
        mode !== 'teams' || teamTab !== 'discover'
          ? 'Community is open. Tell me if you want to find a team.'
          : undefined,
      rows:
        mode === 'teams' && teamTab === 'discover'
          ? eligibleTeams.map(team => ({
              id: team.id,
              name: team.name,
              detail: [
                team.sport,
                team.location,
                team.joinPolicy === 'open' ? 'open to join' : 'join by request',
              ]
                .filter(Boolean)
                .join(', '),
              open: () =>
                navigation.navigate('TeamDetail', { teamId: team.id }),
            }))
          : [],
    },
    next => {
      if (next.teams || next.sport || next.joining) {
        setMode('teams');
        setTeamTab('discover');
      }
      setSportTag(next.sport ?? null);
      setJoining(Boolean(next.joining));
    },
  );

  const quickPills = useMemo(
    () =>
      filter === 'news' || filter === 'complaints'
        ? []
        : QUICK_FILTERS.filter(
            q => q.appliesTo === 'all' || q.appliesTo === filter,
          ),
    [filter],
  );

  const openItem = (item: ExploreItem) => {
    const isCatalog =
      !item.id.startsWith('sub-') && item.meta.reviewStatus === 'approved';
    if (isCatalog && item.kind === 'event') {
      navigation.navigate('EventDetail', { eventId: item.id });
      return;
    }
    if (isCatalog && item.kind === 'product') {
      navigation.navigate('ProductDetail', { productId: item.id });
      return;
    }
    navigation.navigate('ExploreSubmissionDetail', {
      itemId: item.id,
      kind: item.kind,
    });
  };

  const renderItem = (item: ExploreItem, compact = false, onPress = () => openItem(item)) =>
    item.kind === 'event' ? (
      <ExploreEventCard
        key={item.id}
        item={item}
        compact={compact}
        onPress={onPress}
      />
    ) : (
      <ExploreProductCard
        key={item.id}
        item={item}
        compact={compact}
        onPress={onPress}
      />
    );
  const renderOwnItem = (item: ExploreItem) =>
    renderItem(item, true, item.kind === 'product'
      ? () => navigation.navigate('ExploreSubmissionDetail', { kind: 'product', itemId: item.id })
      : undefined);

  const loadedEvents = showEvents ? eventQuery.data?.events : undefined;
  const [feedClock, setFeedClock] = useState(Date.now);
  useEffect(() => {
    if (!loadedEvents?.length) return;
    const now = Date.now();
    const nextExpiry = loadedEvents.reduce((next, event) => {
      const expiry = exploreEventFeedExpiresAt(event);
      return expiry > now ? Math.min(next, expiry) : next;
    }, Infinity);
    const timer = Number.isFinite(nextExpiry)
      ? setTimeout(() => setFeedClock(Date.now()), Math.min(nextExpiry - now, 2_147_483_647))
      : undefined;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setFeedClock(Date.now());
    });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      subscription.remove();
    };
  }, [loadedEvents, feedClock]);

  const now = Math.max(feedClock, Date.now());
  const events = (loadedEvents ?? [])
    .filter(event => exploreEventFeedExpiresAt(event) > now)
    .map(eventItem);
  const products = useMemo(
    () =>
      showProducts ? (productQuery.data?.products ?? []).map(productItem) : [],
    [productQuery.data?.products, showProducts],
  );
  const searchResults = [...events, ...products];
  const mine = useMemo(
    () => [
      ...(showEvents ? (myEventsQuery.data?.events ?? []).map(eventItem) : []),
      ...(showProducts
        ? (myProductsQuery.data?.products ?? []).map(productItem)
        : []),
    ],
    [
      showEvents,
      showProducts,
      myEventsQuery.data?.events,
      myProductsQuery.data?.products,
    ],
  );
  const usedProducts = useMemo(() => {
    const items = [...(productQuery.data?.products ?? [])];
    if (productSort === 'price') items.sort((a, b) => a.price - b.price);
    if (productSort === 'highPrice') items.sort((a, b) => b.price - a.price);
    return items;
  }, [productQuery.data?.products, productSort]);
  const productCategories = (categoryQuery.data ?? []).filter(
    category => category.status === 'published',
  );
  const feedLoading =
    (showEvents && eventQuery.isLoading) ||
    (showProducts && productQuery.isLoading);
  const feedError =
    (showEvents && eventQuery.error) || (showProducts && productQuery.error);

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <ScreenContainer scrollable padded={false} contentStyle={{ gap: 0 }}>
        <View
          style={[styles.padded, { paddingTop: theme.spacing.sm, gap: 12 }]}
        >
          <AppHeader title="Nexus" onBack={showProducts ? () => {
            setMode('feed');
            setQuick(null);
            setQuery('');
          } : undefined} />

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.modeRow}
          >
            {MODE_TABS.map(t => {
              const active = t.id === mode;
              return (
                <PressableScale
                  key={t.id}
                  onPress={() => {
                    setMode(t.id);
                    setQuick(null);
                    setQuery('');
                  }}
                  accessibilityLabel={t.label}
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.modeTab,
                    {
                      backgroundColor: active
                        ? theme.colors.primarySoft
                        : theme.colors.surface,
                      borderColor: active
                        ? theme.colors.primary
                        : theme.colors.border,
                      borderRadius: theme.radius.md,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryLabel,
                      {
                        color: active
                          ? theme.colors.primary
                          : theme.colors.textSecondary,
                        fontWeight: '700',
                      },
                    ]}
                  >
                    {t.label}
                  </Text>
                </PressableScale>
              );
            })}
          </ScrollView>
        </View>

        {mode === 'teams' ? (
          <View
            style={[
              styles.padded,
              { gap: 14, marginTop: 12, paddingBottom: 24 },
            ]}
          >
            <View style={styles.teamTabRow}>
              {(['mine', 'discover'] as TeamTab[]).map(tab => {
                const active = teamTab === tab;
                return (
                  <PressableScale
                    key={tab}
                    onPress={() => setTeamTab(tab)}
                    style={[
                      styles.teamTab,
                      {
                        backgroundColor: active
                          ? theme.colors.surface
                          : 'transparent',
                        borderColor: active
                          ? theme.colors.border
                          : 'transparent',
                        borderRadius: theme.radius.md,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.caption,
                        {
                          color: active
                            ? theme.colors.textPrimary
                            : theme.colors.textSecondary,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      {tab === 'mine' ? 'My Teams' : 'Discover'}
                    </Text>
                  </PressableScale>
                );
              })}
              <View style={{ flex: 1 }} />
              <Button
                title="Create Team"
                icon="plus"
                onPress={() => navigation.navigate('CreateTeam')}
              />
            </View>

            {teamTab === 'mine' ? (
              myTeams.length === 0 ? (
                <Text
                  style={[
                    theme.typography.body,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  You are not on any teams yet. Discover squads or create your
                  own.
                </Text>
              ) : (
                myTeams.map(team => (
                  <TeamCard
                    key={team.id}
                    team={team}
                    onPress={() =>
                      navigation.navigate('TeamDetail', { teamId: team.id })
                    }
                  />
                ))
              )
            ) : (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {[...SPORT_TAGS, 'More'].map(tag => {
                    const active =
                      sportTag === tag ||
                      (tag === 'More' && sportTag === 'More');
                    return (
                      <PressableScale
                        key={tag}
                        onPress={() => setSportTag(active ? null : tag)}
                        style={[
                          styles.sportChip,
                          {
                            backgroundColor: active
                              ? theme.colors.primary
                              : theme.colors.surfaceMuted,
                            borderRadius: theme.radius.pill,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: active ? '#fff' : theme.colors.textSecondary,
                            fontSize: 12,
                            fontWeight: '700',
                          }}
                        >
                          {tag}
                        </Text>
                      </PressableScale>
                    );
                  })}
                </ScrollView>

                <SearchFilterChips
                  filters={{ joining }}
                  onClear={() => setJoining(false)}
                />
                {eligibleTeams.length === 0 ? (
                  <Text
                    style={[
                      theme.typography.body,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    No teams match this filter.
                  </Text>
                ) : (
                  eligibleTeams.map(team => {
                    const pending = joinRequests.some(
                      r =>
                        r.teamId === team.id &&
                        r.userId === CURRENT_USER_ID &&
                        r.status === 'pending',
                    );
                    const member = isMember(team.id);
                    return (
                      <DiscoverTeamCard
                        key={team.id}
                        team={team}
                        onView={() =>
                          navigation.navigate('TeamDetail', { teamId: team.id })
                        }
                        onJoin={() => {
                          const result = joinTeam(team.id);
                          if (result === 'joined') {
                            navigation.navigate('TeamDetail', {
                              teamId: team.id,
                            });
                          }
                        }}
                        joinLabel={
                          member
                            ? 'Joined'
                            : pending
                            ? 'Request pending'
                            : undefined
                        }
                        joinDisabled={member || pending}
                      />
                    );
                  })
                )}
              </>
            )}
          </View>
        ) : null}

        {mode === 'challenges' ? (
          <View
            style={[
              styles.padded,
              { gap: 14, marginTop: 12, paddingBottom: 24 },
            ]}
          >
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textSecondary },
              ]}
            >
              Join challenges with your team. Select an eligible squad to
              participate.
            </Text>
            {challenges.map(challenge => {
              const eligible = getEligibleTeamsForChallenge(challenge.id)[0];
              return (
                <ChallengeCard
                  key={challenge.id}
                  challenge={challenge}
                  eligibleTeam={eligible}
                  onPress={() =>
                    navigation.navigate('ChallengeDetail', {
                      challengeId: challenge.id,
                    })
                  }
                />
              );
            })}
          </View>
        ) : null}

        {showProducts ? (
          <View style={styles.marketplace} testID="nexus-used-marketplace">
            <View style={styles.marketplaceHeading}>
              <View style={{ flex: 1, gap: 5 }}>
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Used products
                </Text>
                <Text
                  style={[
                    styles.supportingText,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Find your next pre-loved purchase.
                </Text>
              </View>
              <PressableScale
                accessibilityLabel="Create used product"
                onPress={() => navigation.navigate('CreateExploreProduct')}
                style={[
                  styles.sellButton,
                  { backgroundColor: theme.colors.primary },
                ]}
              >
                <AppIcon name="plus" size={18} color="#fff" />
                <Text style={styles.sellLabel}>Sell</Text>
              </PressableScale>
            </View>
            <View
              style={[
                styles.search,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.borderSoft,
                  borderRadius: 16,
                },
              ]}
            >
              <AppIcon
                name="search"
                size={20}
                color={theme.colors.textSecondary}
              />
              <TextInput
                accessibilityLabel="Search used products"
                value={query}
                onChangeText={setQuery}
                placeholder="Search used products"
                placeholderTextColor={theme.colors.textTertiary}
                style={[
                  styles.searchInput,
                  { color: theme.colors.textPrimary },
                ]}
                returnKeyType="search"
              />
              {query ? (
                <PressableScale
                  accessibilityLabel="Clear product search"
                  onPress={() => setQuery('')}
                >
                  <AppIcon
                    name="close"
                    size={18}
                    color={theme.colors.textSecondary}
                  />
                </PressableScale>
              ) : null}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryRow}
            >
              {[
                { id: undefined, name: 'All categories' },
                ...productCategories,
              ].map(category => (
                <PressableScale
                  key={category.id ?? 'all'}
                  accessibilityLabel={category.name}
                  accessibilityState={{
                    selected: productCategory === category.id,
                  }}
                  onPress={() => setProductCategory(category.id)}
                  style={[
                    styles.categoryChip,
                    {
                      backgroundColor:
                        productCategory === category.id
                          ? theme.colors.primarySoft
                          : theme.colors.surface,
                      borderColor:
                        productCategory === category.id
                          ? theme.colors.primary
                          : theme.colors.borderSoft,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryLabel,
                      {
                        color:
                          productCategory === category.id
                            ? theme.colors.primary
                            : theme.colors.textSecondary,
                      },
                    ]}
                  >
                    {category.name}
                  </Text>
                </PressableScale>
              ))}
            </ScrollView>
            {categoryQuery.error ? (
              <PressableScale
                accessibilityLabel="Retry product categories"
                onPress={() => void categoryQuery.refetch()}
              >
                <Text style={{ color: theme.colors.primary }}>
                  Retry loading categories
                </Text>
              </PressableScale>
            ) : null}
            <View style={styles.productToolbar}>
              <Text
                style={[
                  styles.supportingText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {usedProducts.length}{' '}
                {usedProducts.length === 1 ? 'listing' : 'listings'}
              </Text>
              <PressableScale
                accessibilityLabel={`Sort used products: ${productSort}`}
                onPress={() =>
                  setProductSort(value =>
                    value === 'recent'
                      ? 'price'
                      : value === 'price'
                      ? 'highPrice'
                      : 'recent',
                  )
                }
                style={styles.sortButton}
              >
                <AppIcon name="filter" size={16} color={theme.colors.primary} />
                <Text
                  style={[
                    styles.categoryLabel,
                    { color: theme.colors.primary },
                  ]}
                >
                  {productSort === 'recent'
                    ? 'Newest'
                    : productSort === 'price'
                    ? 'Price: low to high'
                    : 'Price: high to low'}
                </Text>
              </PressableScale>
            </View>
            <View style={styles.productToolbar}>
              {QUICK_FILTERS.filter(
                item =>
                  item.appliesTo === 'all' || item.appliesTo === 'products',
              ).map(item => (
                <PressableScale
                  key={item.id}
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: quick === item.id }}
                  onPress={() => setQuick(quick === item.id ? null : item.id)}
                  style={[
                    styles.categoryChip,
                    {
                      backgroundColor:
                        quick === item.id
                          ? theme.colors.primarySoft
                          : theme.colors.surface,
                      borderColor: theme.colors.borderSoft,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryLabel,
                      {
                        color:
                          quick === item.id
                            ? theme.colors.primary
                            : theme.colors.textSecondary,
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </PressableScale>
              ))}
            </View>
            {mine.length ? (
              <View style={{ gap: 12 }}>
                <Text
                  style={[
                    styles.subsectionTitle,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Your listings
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 12 }}
                >
                  {mine.map(renderOwnItem)}
                </ScrollView>
              </View>
            ) : null}
            {productQuery.isLoading ? (
              <Text
                style={[
                  styles.supportingText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                Loading products…
              </Text>
            ) : productQuery.error ? (
              <View style={styles.marketplaceEmpty}>
                <Text
                  style={[
                    styles.subsectionTitle,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  Couldn’t load products
                </Text>
                <Button
                  title="Retry"
                  onPress={() => void productQuery.refetch()}
                />
              </View>
            ) : usedProducts.length ? (
              <View style={styles.productGrid}>
                {usedProducts.map(product => (
                  <View
                    key={product.id}
                    style={[
                      styles.productCell,
                      { width: `${100 / productColumns}%` },
                    ]}
                  >
                    <ShopProductCard
                      product={{
                        id: product.id,
                        name: product.name,
                        price: product.price / 100,
                        compareAtPrice:
                          product.compareAtPrice == null
                            ? undefined
                            : product.compareAtPrice / 100,
                        imageUrl:
                          product.images[0]?.thumbnailUrl ??
                          product.images[0]?.url,
                        categoryName: productCategories.find(
                          category => category.id === product.categoryId,
                        )?.name,
                        seller: product.publisher?.displayName,
                        inventory: product.inventory,
                      }}
                      onPress={() => openItem(productItem(product))}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.marketplaceEmpty}>
                <AppIcon
                  name="shopping-bag"
                  size={30}
                  color={theme.colors.primary}
                />
                <Text
                  style={[
                    styles.subsectionTitle,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  No products found
                </Text>
                <Text
                  style={[
                    styles.supportingText,
                    { color: theme.colors.textSecondary, textAlign: 'center' },
                  ]}
                >
                  Try another search or category, or list an item to sell.
                </Text>
              </View>
            )}
          </View>
        ) : null}

        {mode === 'feed' ? (
          <View style={{ gap: 20, marginTop: 12, paddingBottom: 24 }}>
            <View style={[styles.padded, { gap: 12 }]}>
              <Button title="Create" variant="secondary" onPress={() => navigation.navigate('ExploreCreate')} />
              {filter !== 'complaints' ? (
                <View style={styles.eventsHeading}>
                  <Text
                    style={[
                      theme.typography.section,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {exploreHeading}
                  </Text>
                  {filter === 'news' && active && active.role !== 'analyst' ? (
                    <PressableScale accessibilityLabel="Add News" testID="nexus-add-news"
                      onPress={() => navigation.navigate('CreateNews')}
                      style={[styles.createEvent, { minWidth: 48, minHeight: 48, backgroundColor: theme.colors.primary }]}>
                      <AppIcon name="plus" size={24} color="#fff" />
                    </PressableScale>
                  ) : null}
                  {showEvents ? (
                    <PressableScale
                      accessibilityLabel="Create event"
                      testID="nexus-create-event"
                      onPress={() => navigation.navigate('CreateExploreEvent')}
                      style={[
                        styles.createEvent,
                        { backgroundColor: theme.colors.primary },
                      ]}
                    >
                      <AppIcon name="plus" size={24} color="#fff" />
                    </PressableScale>
                  ) : null}
                </View>
              ) : null}
              {filter !== 'news' && filter !== 'complaints' ? (
                <View
                  style={[
                    styles.search,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                      borderRadius: theme.radius.lg,
                    },
                  ]}
                >
                  <AppIcon
                    name="search"
                    size={18}
                    color={theme.colors.textTertiary}
                  />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={
                      showProducts
                        ? 'Search used products...'
                        : 'Search events...'
                    }
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.searchInput,
                      { color: theme.colors.textPrimary },
                    ]}
                  />
                </View>
              ) : null}

              {mode === 'feed' ? (
                <FilterPills
                  activeId={filter}
                  onChange={id => {
                    setFilter(id as HubFilter);
                    setQuick(null);
                  }}
                  pills={[
                    { id: 'all', label: 'All' },
                    { id: 'events', label: 'Events' },
                    { id: 'complaints', label: 'Complaints' },
                    { id: 'news', label: 'News' },
                  ]}
                />
              ) : null}

              {showProducts ? (
                <Button
                  title="Create used product"
                  icon="plus"
                  variant="ghost"
                  onPress={() => navigation.navigate('CreateExploreProduct')}
                />
              ) : null}

              {quickPills.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {quickPills.map(q => {
                    const active = quick === q.id;
                    return (
                      <PressableScale
                        key={q.id}
                        onPress={() => setQuick(active ? null : q.id)}
                        style={[
                          styles.quickChip,
                          {
                            backgroundColor: active
                              ? theme.colors.primary
                              : theme.colors.surfaceMuted,
                            borderRadius: theme.radius.pill,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: active ? '#fff' : theme.colors.textSecondary,
                            fontSize: 12,
                            fontWeight: '700',
                          }}
                        >
                          {q.label}
                        </Text>
                      </PressableScale>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>

            {filter === 'complaints' ? (
              <ComplaintsPanel />
            ) : filter === 'news' ? (
              <View style={[styles.padded, { gap: 12 }]}>
                {route.params?.newsSubmissionStatus ? <Text accessibilityRole="alert" style={{ color: theme.colors.textPrimary }}>
                  {route.params.newsSubmissionStatus === 'published' ? 'Your news post was published.' : 'Your news post was submitted for review and will appear after approval.'}
                </Text> : null}
                <NewsPanel />
              </View>
            ) : feedLoading ? (
              <View style={[styles.padded, { gap: 12 }]}>
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Loading Explore…
                </Text>
              </View>
            ) : feedError ? (
              <View style={[styles.padded, { gap: 12 }]}>
                <Text
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.error },
                  ]}
                >
                  Could not load Explore.
                </Text>
                <Button
                  title="Retry"
                  variant="secondary"
                  onPress={() => {
                    if (showEvents) void eventQuery.refetch();
                    if (showProducts) void productQuery.refetch();
                  }}
                />
              </View>
            ) : query.trim() ? (
              <View style={[styles.padded, { gap: 12 }]}>
                <SectionHeader title="Search results" />
                {searchResults.length === 0 ? (
                  <Text
                    style={[
                      theme.typography.bodySmall,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    No matches. Try another keyword.
                  </Text>
                ) : (
                  searchResults.map(item => renderItem(item))
                )}
              </View>
            ) : (
              <>
                {mine.length > 0 ? (
                  <View style={{ gap: 12 }}>
                    <View style={styles.padded}>
                      <SectionHeader
                        title="Your submissions"
                        subtitle="Review status is separate from who can see your post"
                      />
                    </View>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.hRow}
                    >
                      {mine.map(renderOwnItem)}
                    </ScrollView>
                  </View>
                ) : null}

                {events.length > 0 ? (
                  <View style={{ gap: 12 }}>
                    <View style={styles.padded}>
                      <SectionHeader
                        title={
                          followingOnly
                            ? 'Events from people you follow'
                            : 'Upcoming Events'
                        }
                      />
                    </View>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.hRow}
                    >
                      {events.map(item => renderItem(item, true))}
                    </ScrollView>
                  </View>
                ) : null}

                {products.length > 0 ? (
                  <View style={{ gap: 12 }}>
                    <View style={styles.padded}>
                      <SectionHeader
                        title={
                          followingOnly
                            ? 'Used products from people you follow'
                            : 'Used products'
                        }
                      />
                    </View>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.hRow}
                    >
                      {products.map(item => renderItem(item, true))}
                    </ScrollView>
                  </View>
                ) : null}

                {events.length === 0 && products.length === 0 ? (
                  <View style={[styles.padded, { gap: 8 }]}>
                    <SectionHeader title="Nothing here yet" />
                    <Text
                      style={[
                        theme.typography.bodySmall,
                        { color: theme.colors.textSecondary },
                      ]}
                    >
                      Try another filter, or create the first listing.
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : null}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  marketplace: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 28,
    gap: 16,
  },
  marketplaceHeading: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  sectionTitle: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  subsectionTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  supportingText: { fontSize: 13, lineHeight: 20 },
  sellButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  sellLabel: { color: '#fff', fontSize: 14, fontWeight: '700' },
  categoryRow: { gap: 8 },
  categoryChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  categoryLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  productToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 },
  productCell: { padding: 6 },
  marketplaceEmpty: {
    alignItems: 'center',
    paddingVertical: 36,
    paddingHorizontal: 16,
    gap: 12,
  },
  padded: { paddingHorizontal: 16 },
  modeRow: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  modeTab: {
    flexShrink: 0,
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  teamTabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  teamTab: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sportChip: { paddingHorizontal: 12, paddingVertical: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 15, padding: 0 },
  quickChip: { paddingHorizontal: 12, paddingVertical: 8 },
  hRow: { paddingHorizontal: 16, gap: 12 },
  eventsHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  createEvent: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
