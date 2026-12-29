import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import { navigateToProvider } from '@/shared/navigation/businessNavigation';
import React, { useLayoutEffect, useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { HealthScreenShell } from '@/shared/components/HealthScreenShell';
import { healthTheme } from '@/shared/theme/healthTheme';
import { ServiceAdSlot } from '@/features/services/components/ServiceAdSlot';
import { useServiceDetail } from '@/shared/api/serviceDetail';
import { SearchBar } from '@/shared/components/SearchBar';
import { EmptyState } from '@/shared/components/EmptyState';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { FilterPills } from '@/shared/components/FilterPills';
import { useTheme } from '@/shared/hooks/useTheme';
import { useSearchScrollRestoration } from '@/shared/hooks/useSearchScrollRestoration';
import {
  getCategory,
  getChildCategories,
  getCoursesForCategory,
  getEventsForCategory,
  getProductsForCategory,
  getTreeAccent,
  matchesCategoryOffering,
} from '@/shared/data/services';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { useGenieSearch, type SearchFilters } from '@/features/assistant/search/searchState';
import { SearchFilterChips } from '@/features/assistant/search/SearchFilterChips';
import { filterProviderResults, useProvidersAvailableToday } from '@/features/assistant/search/providerSearch';
import { ProviderCard } from '@/features/services/components/ProviderCard';
import { ProviderLocationFilter } from '@/features/services/components/ProviderLocationFilter';
import { pilotServicePriceLabel } from '@/features/business-profile/components/PilotServicePresentation';
import { openProviderVideo } from '@/features/services/components/providerVideoNavigation';
import { useProviderListPreview } from '@/features/services/components/useProviderListPreview';
import {
  isMarketplaceProviderId,
  marketplaceUsesApi,
  useMarketplaceProvidersQuery,
} from '@/shared/api/marketplaceHooks';
import { EventCard } from '@/features/services/components/EventCard';
import { CourseCard } from '@/features/services/components/CourseCard';
import { ProductCard } from '@/features/services/components/ProductCard';
import { ServiceCategoryGrid } from '@/features/services/components/ServiceCategoryGrid';
import { RootStackParamList } from '@/shared/navigation/types';
import { useLocalDirectory, type DirectoryListing } from '@/shared/api/localDirectory';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { ListingCard, ListingDetails } from '@/features/needs/screens/LocalDirectoryScreen';
import { Button } from '@/shared/components/Button';

function matchesQuery(query: string, ...values: Array<string | undefined>) {
  return !query || values.some(value => value?.toLowerCase().includes(query));
}

export function ServiceCategoryScreen() {
  useCatalogSnapshot();
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'ServiceCategory'>>();
  const {
    categoryId,
    treeId: routeTreeId,
    q: initialQ,
    areaLabel,
    sort: initialSort,
  } = route.params;
  const category = getCategory(categoryId);
  const serviceDetail = useServiceDetail(category?.id);
  const treeId = category?.treeId ?? routeTreeId;
  const [filters, setFilters] = useState<SearchFilters>(() => ({
    areaLabel, sort: initialSort === 'rating' || initialSort === 'price' ? initialSort : undefined,
  }));
  const position = useGenieSearch(s => s.position);
  const [editLocation, setEditLocation] = useState(false);
  const sort = filters.sort === 'rating' || filters.sort === 'price' ? filters.sort : 'near';
  const { searchQuery, onChangeText, scrollRef, onScroll } =
    useSearchScrollRestoration(initialQ ?? '');
  const isHealth = treeId === 'health';
  const accent =
    isHealth ? healthTheme.navy : getTreeAccent(treeId) ?? theme.colors.primary;
  const Shell = isHealth ? HealthScreenShell : ScreenContainer;

  useLayoutEffect(() => {
    if (category) navigation.setOptions({ title: category.name });
  }, [category, navigation]);

  // Approved businesses offering this category (or a sub-category) come
  // from the API; fixtures are only used when the app runs offline.
  const needsPoint = filters.nearby || filters.sort === 'closest';
  const serverFilters = marketplaceUsesApi && Boolean(needsPoint || filters.areaLabel || filters.intent || filters.mode ||
    filters.maxPrice != null || filters.minRating || filters.availability === 'open_now' || filters.sort || filters.verified);
  const providersQuery = useMarketplaceProvidersQuery({
    categoryId,
    limit: 50,
    ...(serverFilters ? {discovery:{
      ...(needsPoint ? {position,radiusKm: filters.radiusKm ?? 25} : {}),
      areaLabel:filters.areaLabel, intent:filters.intent, mode:filters.mode,
      maxPrice: filters.maxPrice, minRating: filters.minRating, openNow:filters.availability==='open_now',
      sort: filters.sort==='price'||filters.sort==='rating'||filters.sort==='closest' ? filters.sort : 'relevance' as const,
    }} : {}),
  });
  const providers = useMemo(
    () => providersQuery.data ?? [],
    [providersQuery.data],
  );
  const events = marketplaceUsesApi ? [] : getEventsForCategory(categoryId);
  const courses = marketplaceUsesApi ? [] : getCoursesForCategory(categoryId);
  const products = marketplaceUsesApi ? [] : getProductsForCategory(categoryId);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const directoryQuery = useDebouncedValue(searchQuery.trim(), 250);
  const directoryEnabled = categoryId === 'health.doctors' && !serverFilters &&
    !filters.availability && !filters.verified;
  const directory = useLocalDirectory({ kind: 'practice', q: directoryQuery }, directoryEnabled);
  const directoryListings = directoryEnabled && directoryQuery === searchQuery.trim()
    ? directory.data?.pages.flatMap(page => page.data) ?? []
    : [];
  const [selectedDoctor, setSelectedDoctor] = useState<DirectoryListing>();
  const childCategories = getChildCategories(categoryId);
  const filteredChildCategories = useMemo(
    () =>
      childCategories.filter(child =>
        matchesQuery(normalizedQuery, child.name, child.description),
      ),
    [childCategories, normalizedQuery],
  );
  const textMatches = useMemo(
    () =>
      providers.filter(provider =>
        matchesQuery(
          normalizedQuery,
          provider.name,
          provider.type,
          provider.subtitle,
          provider.location.city,
          provider.location.area,
          ...(provider.tags ?? []),
          ...Object.values(provider.serviceDetails?.facts ?? {}),
        ),
      ),
    [providers, normalizedQuery],
  );
  const candidates = useMemo(() => serverFilters ? textMatches : filterProviderResults(textMatches, filters, position),
    [textMatches, filters, position, serverFilters]);
  const availability = useProvidersAvailableToday(candidates, categoryId, filters.availability === 'today', filters.mode);
  const checkingToday = filters.availability === 'today' && candidates.some(p => p.serviceDetails?.action !== 'contact' && p.modes?.length && p.categoryIds.length);
  const availabilityError = checkingToday && availability.isError;
  const loadingResults = Boolean(providersQuery.isLoading || providersQuery.isFetching || (checkingToday && availability.isFetching));
  const failedResults = Boolean(providersQuery.error || availabilityError);
  const filteredProviders = useMemo(() => filters.availability === 'today'
    ? candidates.filter(p => availability.data?.includes(p.id))
    : candidates, [filters.availability, candidates, availability.data]);
  const preview = useProviderListPreview(filteredProviders);
  const filteredEvents = useMemo(
    () =>
      events.filter(event =>
        matchesQuery(
          normalizedQuery,
          event.title,
          event.organizer,
          event.destination,
        ),
      ),
    [events, normalizedQuery],
  );
  const filteredCourses = useMemo(
    () =>
      courses.filter(course =>
        matchesQuery(
          normalizedQuery,
          course.title,
          course.instructor,
          course.level,
        ),
      ),
    [courses, normalizedQuery],
  );
  const filteredProducts = useMemo(
    () =>
      products.filter(product =>
        matchesQuery(
          normalizedQuery,
          product.name,
          product.seller,
          product.description,
        ),
      ),
    [products, normalizedQuery],
  );

  const actionType = category?.actionType;
  // Live catalog categories are linked to approved provider offerings.
  const isEvent = !marketplaceUsesApi &&
    (actionType === 'event_booking' || actionType === 'transport_booking');
  const isCourse = !marketplaceUsesApi && actionType === 'course_enrollment';
  const isSchoolTuition = categoryId === 'course.school_tuition';
  const tutors = isSchoolTuition
    ? filteredProviders.filter(provider => provider.serviceDetails?.templateId === 'tuition')
    : [];
  const isProduct = !marketplaceUsesApi &&
    (actionType === 'product_purchase' || actionType === 'property_enquiry');
  const isRequest =
    actionType === 'home_service' ||
    actionType === 'service_request';


  const showsSpecialties = isHealth && categoryId !== 'health.doctors' && childCategories.some(child => child.id.startsWith(`${categoryId}.`));
  const isProviderList = !showsSpecialties && !isEvent && !isCourse && !isProduct;
  const openProvider = (provider: (typeof providers)[number]) => {
    // Keep the list and ordinal selection on the same destination.
    if (!isMarketplaceProviderId(provider.id)) {
      if (category?.legacyRoute === 'Doctors' && provider.id === 'prov-doc-remya') {
        navigation.navigate('DoctorProfile', { doctorId:'doc-remya' });
        return;
      }
      if (category?.legacyRoute === 'LabList' || category?.legacyRoute === 'DiagnosticsHub') {
        navigation.navigate('LabDetail', { labId:'lab-thyrocare' });
        return;
      }
      if (category?.legacyRoute === 'FitnessFeed' || category?.legacyRoute === 'PhysioHub') {
        navigation.navigate('ClassDetail', { classId:'fit-sathish-am' });
        return;
      }
    }
    const offeringId = provider.matchedCategoryId ?? (provider.categoryIds?.includes(categoryId)
      ? categoryId
      : provider.categoryIds?.find(id => matchesCategoryOffering(categoryId, id)));
    navigateToProvider(navigation, provider.id, offeringId ?? categoryId, 'needs');
  };
  const renderProviders = (rows: typeof filteredProviders) => (
    <View onLayout={preview.onGroupLayout} style={{ gap: theme.spacing.lg }}>
      {rows.map(provider => (
        <View key={provider.id} onLayout={event => preview.onRowLayout(provider.id, event)}>
          <ProviderCard
            provider={provider}
            onPlayVideo={id => openProviderVideo(navigation, rows, id)}
            visible={preview.visibleIds.includes(provider.id)}
            previewActive={preview.activeId === provider.id}
            onPreviewReady={preview.onPreviewReady}
            onPreviewFailed={preview.onPreviewFailed}
            health={isHealth}
            onPress={() => openProvider(provider)}
          />
        </View>
      ))}
    </View>
  );
  const providerResult = (p: (typeof providers)[number]) => ({
    id: p.id,
    name: p.name,
    detail: [
      p.location.distanceKm != null ? `${p.location.distanceKm.toFixed(1)} km away` : p.location.area || p.location.city,
      p.serviceDetails
        ? pilotServicePriceLabel(p.serviceDetails, p.priceFrom ?? null)
        : p.priceFrom != null ? `from ₹${p.priceFrom}` : undefined,
      p.reviewCount ? `${p.rating.toFixed(1)} stars` : undefined,
      filters.availability === 'today' ? 'has a slot today' : filters.availability === 'open_now' ? 'open now' : undefined,
    ].filter(Boolean).join(', '),
    open: () => openProvider(p),
  });
  const metadataUnavailable = isProviderList && providers.length > 0 &&
    providers.every(provider => provider.searchMetadataAvailable === false) &&
    Boolean(filters.nearby || filters.sort === 'closest' || filters.sort === 'rating' || filters.minRating || filters.availability === 'open_now');
  const resultRows = showsSpecialties
    ? filteredChildCategories.map(c=>({id:c.id,name:c.name,detail:c.description,
        open:()=>navigation.navigate('ServiceCategory',{categoryId:c.id,treeId})}))
    : isEvent
    ? filteredEvents.map(e=>({id:e.id,name:e.title,detail:e.destination,
        open:()=>navigation.navigate('EventDetail',{eventId:e.id})}))
    : isCourse
    ? [...tutors.map(providerResult), ...filteredCourses.map(c=>({id:c.id,name:c.title,detail:c.instructor,
        open:()=>navigation.navigate('CourseDetail',{courseId:c.id})}))]
    : isProduct
    ? filteredProducts.map(p=>({id:p.id,name:p.name,detail:p.seller,
        open:()=>navigation.navigate('ProductDetail',{productId:p.id})}))
    : filteredProviders.map(providerResult);
  useGenieScreen({
    domain:'services', filters:{...filters,q:searchQuery.trim() || undefined,categoryId,treeId},
    status:isProviderList && loadingResults ? 'loading' : isProviderList && failedResults ? 'error' : metadataUnavailable ? 'unavailable' : 'ready',
    message:metadataUnavailable ? 'The current API doesn’t provide the data needed for that filter.' : undefined,
    partial:isProviderList && providers.length === 50,rows:resultRows,
  }, next=>{
    setEditLocation(false);
    const { q, ...filtersForCategory } = next;
    delete filtersForCategory.categoryId;
    delete filtersForCategory.treeId;
    setFilters(filtersForCategory);
    onChangeText(q ?? '');
    if (isProviderList && providersQuery.error) void providersQuery.refetch();
    if (next.availability === 'today' && availability.isError) void availability.refetch();
  },Boolean(category),route.key);

  if (!category) {
    return (
      <Shell tabAware={false}>
        <EmptyState
          icon="search"
          title="Category not found"
          illustration="search"
        />
      </Shell>
    );
  }

  const adSlot = serviceDetail.ad ? (
    <ServiceAdSlot key={serviceDetail.ad.imageUrl} ad={serviceDetail.ad} />
  ) : null;
  const refreshControl = (
    <RefreshControl
      refreshing={serviceDetail.isRefetching || Boolean(providersQuery.isRefetching)}
      onRefresh={() => { void serviceDetail.refetch(); if (isProviderList) void providersQuery.refetch?.(); }}
    />
  );

  // Doctors opens the shared provider list directly. Keep legacy specialty
  // categories available for existing provider classifications and links.
  if (showsSpecialties) {
    return (
      <Shell
        scrollable
        tabAware={false}
        scrollRef={scrollRef}
        refreshControl={refreshControl}
        onScroll={onScroll}
      >
        {adSlot}
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          {category.description}
        </Text>
        <SearchBar
          placeholder={`Search ${category.name} specialties`}
          value={searchQuery}
          onChangeText={onChangeText}
        />
        <SectionHeader title={`${category.name} specialties`} />
        {filteredChildCategories.length ? (
          <ServiceCategoryGrid
            categories={filteredChildCategories}
            treeId={treeId}
            compact
          />
        ) : (
          <EmptyState
            icon="search"
            title="No specialties found"
            description={`No ${category.name.toLowerCase()} specialties match “${searchQuery.trim()}”.`}
          />
        )}
      </Shell>
    );
  }

  return (
    <Shell
      scrollable
      tabAware={false}
      scrollRef={scrollRef}
      refreshControl={refreshControl}
      onScroll={event => {
        onScroll(event);
        preview.onScroll(event);
      }}
      onViewportLayout={preview.onViewportLayout}
    >
      {adSlot}
      <Text
        style={[
          theme.typography.bodySmall,
          { color: theme.colors.textSecondary },
        ]}
      >
        {category.description}
      </Text>
      <SearchBar
        placeholder={`Search ${category.name}`}
        value={searchQuery}
        onChangeText={onChangeText}
      />
      <FilterPills
        activeId={sort}
        onChange={id => {
          if (id === 'near' && marketplaceUsesApi) {
            setEditLocation(value => !value);
            return;
          }
          setFilters(current => ({...current,sort: id === 'rating' || id === 'price' ? id : current.nearby ? 'closest' : undefined}));
        }}
        accent={accent}
        pills={[
          { id: 'near', label: marketplaceUsesApi ? 'Location' : 'Near you' },
          { id: 'rating', label: 'Top rated' },
          { id: 'price', label: 'Price' },
        ]}
      />

      {editLocation && <ProviderLocationFilter
        areaLabel={filters.areaLabel}
        radiusKm={filters.radiusKm}
        onClose={() => setEditLocation(false)}
        onApply={choice => {
          if ('position' in choice) {
            useGenieSearch.getState().setPosition(choice.position);
            setFilters(current => ({...current, areaLabel:undefined, nearby:true, radiusKm:choice.radiusKm, sort:'closest'}));
          } else {
            setFilters(current => ({...current, areaLabel:choice.areaLabel, nearby:undefined, radiusKm:undefined,
              sort:current.sort==='closest' ? undefined : current.sort}));
          }
          setEditLocation(false);
        }}
      />}
      <SearchFilterChips filters={filters} onClear={key => setFilters(current => ({
        ...current, [key]:undefined,
        ...(key === 'nearby' ? {radiusKm:undefined} : {}),
        ...(key === 'nearby' && current.sort === 'closest' ? {sort:undefined} : {}),
      }))} />

      {isEvent ? (
        filteredEvents.length === 0 ? (
          <EmptyState
            icon="globe"
            title={normalizedQuery ? 'No matching trips' : 'No trips yet'}
            description={
              normalizedQuery
                ? `No trips in ${category.name} match “${searchQuery.trim()}”.`
                : 'Check back soon for new dates.'
            }
          />
        ) : (
          filteredEvents.map(event => (
            <EventCard
              key={event.id}
              event={event}
              onPress={() =>
                navigation.navigate('EventDetail', { eventId: event.id })
              }
            />
          ))
        )
      ) : isCourse ? (
        <>
          {tutors.length ? (
            <>
              <SectionHeader title="Tuition providers" />
              {renderProviders(tutors)}
            </>
          ) : isSchoolTuition && providersQuery.error ? (
            <EmptyState icon="search" title="Could not load tutors" actionLabel="Retry"
              onAction={() => { void providersQuery.refetch(); }} />
          ) : isSchoolTuition && providersQuery.isLoading ? (
            <Text style={{ color: theme.colors.textSecondary }}>Loading tutors…</Text>
          ) : null}
          {filteredCourses.length ? (
            filteredCourses.map(course => (
              <CourseCard
                key={course.id}
                course={course}
                onPress={() =>
                  navigation.navigate('CourseDetail', { courseId: course.id })
                }
              />
            ))
          ) : !tutors.length && !(isSchoolTuition && (providersQuery.isLoading || providersQuery.error)) ? (
            <EmptyState
              icon="clipboard"
              title={normalizedQuery ? 'No matching results' : isSchoolTuition ? 'No tuition listings yet' : 'No courses'}
            />
          ) : null}
        </>
      ) : isProduct ? (
        filteredProducts.length === 0 ? (
          <EmptyState
            icon="shopping-bag"
            title={normalizedQuery ? 'No matching products' : 'No products'}
          />
        ) : (
          <View style={styles.productGrid}>
            {filteredProducts.map(product => (
              <ProductCard
                key={product.id}
                product={product}
                onPress={() =>
                  navigation.navigate('ProductDetail', {
                    productId: product.id,
                  })
                }
              />
            ))}
          </View>
        )
      ) : metadataUnavailable && !loadingResults ? (
        <EmptyState icon="search" title="Filter unavailable" description="Provider data for this filter is unavailable." />
      ) : failedResults ? (
        <EmptyState icon="search" title="Could not load providers" actionLabel="Retry"
          onAction={() => { void providersQuery.refetch(); if (checkingToday) void availability.refetch(); }} />
      ) : loadingResults && filteredProviders.length === 0 ? (
        <Text style={{color:theme.colors.textSecondary}}>{checkingToday ? 'Checking available times…' : 'Loading providers…'}</Text>
      ) : filteredProviders.length === 0 && directoryListings.length === 0 &&
          !(directoryEnabled && (directory.isPending || directory.isError)) ? (
        <EmptyState
          icon="search"
          title={
            normalizedQuery ? 'No matching providers' : 'No providers listed yet'
          }
          description={
            isRequest
              ? 'You can still submit a service request.'
              : 'Try another area or category.'
          }
          actionLabel={isRequest ? 'Request service' : undefined}
          onAction={
            isRequest
              ? () => navigation.navigate('ServiceRequest', { categoryId })
              : undefined
          }
        />
      ) : filteredProviders.length ? (
        renderProviders(filteredProviders)
      ) : null}
      {directoryEnabled && directory.isPending && directoryListings.length === 0 ? (
        <Text style={{ color: theme.colors.textSecondary }}>Loading directory doctors…</Text>
      ) : null}
      {directoryEnabled && directoryListings.map(listing => (
        <ListingCard key={listing.id} listing={listing} onPress={() => setSelectedDoctor(listing)} />
      ))}
      {directoryEnabled && directory.hasNextPage ? (
        <Button
          title={directory.isFetchingNextPage ? 'Loading…' : directory.isFetchNextPageError ? 'Retry loading more' : 'Load more doctors'}
          disabled={directory.isFetchingNextPage}
          onPress={() => void directory.fetchNextPage()}
        />
      ) : null}
      {directoryEnabled && directory.isError && !directory.data ? (
        <EmptyState title="Could not load directory doctors" actionLabel="Retry"
          onAction={() => void directory.refetch()} />
      ) : null}
      {selectedDoctor ? (
        <ListingDetails listing={selectedDoctor} onClose={() => setSelectedDoctor(undefined)} />
      ) : null}
    </Shell>
  );
}

const styles = StyleSheet.create({
  productGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
});
