import { areaTitle,useServiceArea } from '@/features/needs/useServiceArea';
import { MapToggle,ProviderMap } from '@/features/needs/components/ProviderMap';
import { DirectoryResults } from '@/features/needs/components/ServiceDirectorySection';
import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import type { MarketplaceProvider } from '@/shared/data/services/serviceTypes';
import { navigateToProvider } from '@/shared/navigation/businessNavigation';
import React, { useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, RefreshControl, StyleSheet, Text, View } from 'react-native';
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
import { usePlaceOrigin, useDoctorSearch } from '@/features/needs/useDoctorSearch';
import { districtName, doctorQuery, rankDoctors, practiceSpecialty, type DoctorRow } from '@/features/needs/doctorSearch';
import { DoctorAreaFilter } from '@/features/needs/components/DoctorAreaFilter';
import { businessDistance,businessDistanceKm,validPoint } from '@/features/business-profile/businessProfileModel';
import { DirectoryDoctorCard } from '@/features/needs/components/DirectoryDoctorCard';
import { Button } from '@/shared/components/Button';

const noOfflineItems: never[] = [];

function matchesQuery(query: string, ...values: Array<string | undefined>) {
  return !query || values.some(value => value?.toLowerCase().includes(query));
}

function providerTypes(provider: MarketplaceProvider) {
  return (provider.categoryIds ?? [])
    .filter(id => id.startsWith('health.doctors.'))
    .map(id => getCategory(id)?.name.toLowerCase())
    .filter((name): name is string => !!name);
}

export function ServiceCategoryScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'ServiceCategory'>>();
  const { categoryId, q, areaLabel, sort } = route.params;
  // A second deep link can reuse the current screen with a new search.
  return (
    <ServiceCategoryResults
      key={JSON.stringify([categoryId, q, areaLabel, sort])}
      route={route}
    />
  );
}

function ServiceCategoryResults({ route }: { route: RouteProp<RootStackParamList, 'ServiceCategory'> }) {
  useCatalogSnapshot();
  const theme = useTheme();
  const navigation = useNavigation<any>();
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
  const [baseFilters, setFilters] = useState<SearchFilters>(() => ({
    areaLabel, sort: initialSort === 'rating' || initialSort === 'price' ? initialSort : undefined,
  }));
  const location = useServiceArea(!areaLabel);
  const { area } = location;
  const [map, setMap] = useState(false);
  const [specialist, setSpecialist] = useState('');
  const savedPosition = useGenieSearch(s => s.position);
  const position = area.point ?? savedPosition;
  const filters = useMemo<SearchFilters>(
    () => ({
      ...baseFilters,
      ...(area.district
        ? { district: area.district, ward: area.ward, locality: area.locality }
        : {}),
      ...(area.radiusKm
        ? { radiusKm: area.radiusKm, nearby: area.current }
        : {}),
    }),
    [baseFilters, area],
  );
  const [editLocation, setEditLocation] = useState(false);
  const [editDistrict, setEditDistrict] = useState(false);
  const isDoctors = categoryId === 'health.doctors';
  const [pageSize, setPageSize] = useState(25);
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
  const marketplaceArea = filters.district ?? filters.areaLabel;
  const placePoint=usePlaceOrigin(filters.areaLabel);
  const origin={point:area.point??(needsPoint?position:placePoint),locating:location.locating};
  const serverFilters = marketplaceUsesApi && Boolean(needsPoint || marketplaceArea || filters.intent || filters.mode ||
    filters.maxPrice != null || filters.minRating || filters.availability === 'open_now' || filters.sort || filters.verified);
  const providersQuery = useMarketplaceProvidersQuery({
    categoryId,
    limit: 50,
    ...(serverFilters ? {discovery:{
      ...(needsPoint ? {position,radiusKm: filters.radiusKm ?? 25} : {}),
      areaLabel:marketplaceArea, intent:filters.intent, mode:filters.mode,
      maxPrice: filters.maxPrice, minRating: filters.minRating, openNow:filters.availability==='open_now',
      sort: filters.sort==='price'||filters.sort==='rating'||filters.sort==='closest' ? filters.sort : 'relevance' as const,
    }} : {}),
  });
  const providers = useMemo(
    () => providersQuery.data ?? [],
    [providersQuery.data],
  );
  const events = marketplaceUsesApi ? noOfflineItems : getEventsForCategory(categoryId);
  const courses = marketplaceUsesApi ? noOfflineItems : getCoursesForCategory(categoryId);
  const products = marketplaceUsesApi ? noOfflineItems : getProductsForCategory(categoryId);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const directoryEnabled = isDoctors &&
    !filters.availability && !filters.verified && !filters.intent && !filters.mode &&
    filters.maxPrice == null && !filters.minRating;
  const byDistance = directoryEnabled && sort === 'near';

  const directory = useDoctorSearch(directoryEnabled, searchQuery, filters, needsPoint ? position : origin.point);
  const ranking = byDistance && !normalizedQuery &&
    (directory.loadingMapped || (origin.locating && directory.hasMapped));
  useLayoutEffect(() => { setPageSize(25); }, [searchQuery, filters, categoryId]);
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
      providers.filter(
        provider =>
          (!(filters.ward || filters.locality) ||
            (filters.locality &&
              provider.location.area?.toLowerCase() ===
                filters.locality.toLowerCase()) ||
            (area.point &&
              validPoint(provider.location) &&
              (businessDistanceKm(area.point, provider.location) ?? Infinity) <=
                (area.radiusKm ?? 0))) &&
          matchesQuery(
            isDoctors ? doctorQuery(normalizedQuery) : normalizedQuery,
            provider.name,
            provider.type,
            provider.subtitle,
            provider.location.city,
            provider.location.area,
            ...(provider.tags ?? []),
            ...Object.values(provider.serviceDetails?.facts ?? {}),
          ),
      ),
    [
      providers,
      normalizedQuery,
      filters.ward,
      filters.locality,
      area,
      isDoctors,
    ],
  );
  const candidates = useMemo(
    () =>
      serverFilters
        ? textMatches
        : filterProviderResults(
            textMatches,
            { ...filters, areaLabel: marketplaceArea },
            position,
          ),
    [textMatches, filters, position, serverFilters, marketplaceArea],
  );
  const availability = useProvidersAvailableToday(
    candidates,
    categoryId,
    filters.availability === 'today',
    filters.mode,
  );
  const checkingToday =
    filters.availability === 'today' &&
    candidates.some(
      p =>
        p.serviceDetails?.action !== 'contact' &&
        p.modes?.length &&
        p.categoryIds.length,
    );
  const availabilityError = checkingToday && availability.isError;
  const loadingResults = Boolean(
    providersQuery.isLoading ||
      providersQuery.isFetching ||
      (checkingToday && availability.isFetching),
  );
  const failedResults = Boolean(providersQuery.error || availabilityError);
  const filteredProviders = useMemo(
    () =>
      filters.availability === 'today'
        ? candidates.filter(p => availability.data?.includes(p.id))
        : candidates,
    [filters.availability, candidates, availability.data],
  );
  const specialties = new Set(childCategories.map(c => c.name.toLowerCase()));
  if (isDoctors) {
    directory.mapped.forEach(row => {
      const type = practiceSpecialty(row);
      if (type) specialties.add(type);
    });
    providers.forEach(p => providerTypes(p).forEach(t => specialties.add(t)));
  }
  const showSpecialties = specialties.size > 1 || (specialties.size === 1 && directory.mapped.some(row => !practiceSpecialty(row)));
  const activeSpecialty =
    directoryEnabled && showSpecialties && specialties.has(specialist)
      ? specialist
      : '';
  const ranked = useMemo(() => {
    if (!directoryEnabled) return [];
    const rows = rankDoctors(
      filteredProviders,
      directory.rows,
      byDistance ? origin.point : undefined,
    );
    return activeSpecialty
      ? rows.filter(row =>
          'provider' in row
            ? providerTypes(row.provider).includes(activeSpecialty)
            : practiceSpecialty(row.listing) === activeSpecialty,
        )
      : rows;
  }, [
    directoryEnabled,
    filteredProviders,
    directory.rows,
    byDistance,
    origin.point,
    activeSpecialty,
  ]);
  const visibleDoctors = useMemo(() => ranked.slice(0, pageSize), [ranked, pageSize]);
  const visibleProviders = useMemo(() => directoryEnabled
    ? visibleDoctors.flatMap(row => 'provider' in row ? [row.provider] : [])
    : filteredProviders, [directoryEnabled, visibleDoctors, filteredProviders]);
  const preview = useProviderListPreview(visibleProviders);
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
  const openDoctor = (row: Extract<DoctorRow, {listing: unknown}>) =>
    navigation.navigate('DirectoryDoctorProfile', {listing: row.listing, distanceKm: row.distanceKm});
  const renderProviders = (rows: typeof filteredProviders, doctors?: DoctorRow[]) => (
    <View onLayout={preview.onGroupLayout} style={{ gap: theme.spacing.lg }}>
      {(doctors ?? rows.map(provider => ({ provider }))).map(row => {
        if ('listing' in row) return (
          <DirectoryDoctorCard key={row.listing.id} listing={row.listing}
            distanceKm={row.distanceKm} onPress={() => openDoctor(row)} />
        );
        const {provider} = row;
        return (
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
        );
      })}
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
  const metadataUnavailable = isProviderList && !visibleDoctors.length && providers.length > 0 &&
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
    : directoryEnabled
    ? visibleDoctors.map(row => 'provider' in row ? providerResult(row.provider) : {
        id: row.listing.id, name: row.listing.name,
        detail: ['Unverified', row.listing.district, businessDistance(row.distanceKm)].filter(Boolean).join(' · '),
        open: () => openDoctor(row),
      })
    : filteredProviders.map(providerResult);
  useGenieScreen({
    domain:'services', filters:{...filters,q:searchQuery.trim() || undefined,categoryId,treeId},
    status:isProviderList && (loadingResults || directory.isPending || origin.locating) ? 'loading' : isProviderList && (failedResults || directory.isError) && !resultRows.length ? 'error' : metadataUnavailable ? 'unavailable' : 'ready',
    message:metadataUnavailable ? 'The current API doesn’t provide the data needed for that filter.' : undefined,
    partial:isProviderList && (providers.length === 50 || directory.hasNextPage || ranked.length > pageSize),rows:resultRows,
  }, next=>{
    location.choose({});
    setEditLocation(false);
    setEditDistrict(false);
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
      refreshing={serviceDetail.isRefetching || Boolean(providersQuery.isRefetching) || (directoryEnabled && directory.isRefetching)}
      onRefresh={() => {
        void serviceDetail.refetch();
        if (isProviderList) void providersQuery.refetch?.();
        if (directoryEnabled) void directory.refetch();
      }}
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

  const clearManualArea = () =>
    setFilters(current => ({
      ...current,
      ward: undefined,
      locality: undefined,
      district: undefined,
      areaLabel: undefined,
      nearby: undefined,
      radiusKm: undefined,
      sort: current.sort === 'closest' ? undefined : current.sort,
    }));
  const emptyProviders = (
    <EmptyState
      icon="search"
      title={
        normalizedQuery || activeSpecialty
          ? 'No matching providers'
          : 'No providers listed yet'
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
  );
  const providerPin = (provider: (typeof providers)[number]) => ({
    id: provider.id,
    name: provider.name,
    location: provider.location,
    card: () => renderProviders([provider]),
  });
  const doctorPins =
    !map || !isDoctors
      ? []
      : (directoryEnabled
          ? visibleDoctors
          : filteredProviders.map(provider => ({ provider }))
        ).map(row =>
          'listing' in row
            ? {
                id: row.listing.id,
                name: row.listing.name,
                location: row.listing,
                card: () => renderProviders([], [row]),
              }
            : providerPin(row.provider),
        );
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
      <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
        <Text style={[theme.typography.bodySmall,{flex:1,color:theme.colors.textSecondary}]}>
          {location.locating?'Locating…':areaTitle(area)||marketplaceArea||(needsPoint?'Current location':'All locations')}
        </Text>
        {isProviderList&&<MapToggle map={map} onChange={setMap}/>}
      </View>
      {!!location.error&&<Text accessibilityRole="alert" style={{color:theme.colors.error}}>{location.error}</Text>}
      <SearchBar
        placeholder={`Search ${category.name}`}
        value={searchQuery}
        onChangeText={onChangeText}
      />
      <FilterPills
        activeId={sort}
        onChange={id=>{
          Keyboard.dismiss();
          setEditLocation(false);
          if(id==='near'){
            setEditDistrict(value=>!value);
            return;
          }
          setEditDistrict(false);
          setFilters(current => ({...current,sort: (id === 'rating' || id === 'price') && !(isDoctors && current.sort === id) ? id : current.nearby ? 'closest' : undefined}));
        }}
        accent={accent}
        pills={[
          { id: 'near', label: 'Location' },
          { id: 'rating', label: 'Top rated' },
          { id: 'price', label: 'Price' },
        ]}
      />

      {directoryEnabled&&showSpecialties&&<FilterPills activeId={activeSpecialty} onChange={id=>{setSpecialist(id);setPageSize(25);}}
        pills={[{id:'',label:'All specialists'},...Array.from(specialties).sort().map(id=>({id,label:id.charAt(0).toUpperCase()+id.slice(1)}))]}/>}
      {editDistrict && <DoctorAreaFilter
        current={{...area,district:filters.district??districtName(filters.areaLabel)}}
        extra={isDoctors ? directory.mapped : undefined}
        onClose={()=>setEditDistrict(false)}
        onCurrent={()=>{clearManualArea();location.current();setEditDistrict(false);}}
        onApply={choice=>{
          location.choose(choice);
          clearManualArea();
          setEditDistrict(false);
        }}
      >
        {marketplaceUsesApi&&<Button title="City, PIN or radius" variant="ghost" onPress={()=>{setEditDistrict(false);setEditLocation(true);}}/>}
      </DoctorAreaFilter>}
      {editLocation && <ProviderLocationFilter
        areaLabel={filters.areaLabel}
        radiusKm={filters.radiusKm}
        onClose={() => setEditLocation(false)}
        onApply={choice => {
          Keyboard.dismiss();
          location.choose({});
          if ('position' in choice) {
            useGenieSearch.getState().setPosition(choice.position);
            setFilters(current => ({...current, district:undefined, ward:undefined, areaLabel:undefined, nearby:true, radiusKm:choice.radiusKm, sort:'closest'}));
          } else {
            setFilters(current => ({...current, district:undefined, ward:undefined, areaLabel:choice.areaLabel, nearby:undefined, radiusKm:undefined,
              sort:isDoctors || current.sort==='closest' ? undefined : current.sort}));
          }
          setEditLocation(false);
        }}
      />}
      <SearchFilterChips filters={baseFilters} onClear={key => setFilters(current => ({
        ...current, [key]:undefined,
        ...(key === 'nearby' ? {radiusKm:undefined} : {}),
        ...(key === 'nearby' && current.sort === 'closest' ? {sort:undefined} : {}),
      }))} />

      {!isDoctors && <DirectoryResults key={categoryId} categoryId={categoryId} q={searchQuery}
        area={{...area,district:filters.district??districtName(filters.areaLabel),ward:filters.ward,point:origin.point,
          radiusKm:filters.nearby?filters.radiusKm:area.radiusKm,locality:filters.areaLabel&&!districtName(filters.areaLabel)?filters.areaLabel:area.locality}}
        map={map} providers={filteredProviders.map(providerPin)}
        empty={isProviderList&&!failedResults&&!loadingResults&&!metadataUnavailable?emptyProviders:null}/>}
      {map && isProviderList ? (isDoctors?<ProviderMap entries={doctorPins}/>:null) : isEvent ? (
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
      ) : ranking ? (
        <ActivityIndicator accessibilityLabel="Sorting nearby doctors" color={accent} />
      ) : directoryEnabled && visibleDoctors.length ? (
        renderProviders(visibleProviders, visibleDoctors)
      ) : metadataUnavailable && !loadingResults ? (
        <EmptyState icon="search" title="Filter unavailable" description="Provider data for this filter is unavailable." />
      ) : failedResults ? (
        <EmptyState icon="search" title="Could not load providers" actionLabel="Retry"
          onAction={() => { void providersQuery.refetch(); if (checkingToday) void availability.refetch(); }} />
      ) : loadingResults && filteredProviders.length === 0 ? (
        <Text style={{color:theme.colors.textSecondary}}>{checkingToday ? 'Checking available times…' : 'Loading providers…'}</Text>
      ) : (directoryEnabled || filteredProviders.length === 0) && !directory.isPending && !directory.isError ? (
        isDoctors ? emptyProviders : null
      ) : !directoryEnabled && filteredProviders.length ? (
        renderProviders(filteredProviders)
      ) : null}
      {!ranking && directory.isPending && !visibleDoctors.length ? (
        <Text style={{ color: theme.colors.textSecondary }}>Loading doctors…</Text>
      ) : null}
      {directoryEnabled && !ranking && (ranked.length > pageSize || directory.hasNextPage) ? (
        <Button
          title={directory.isFetchingNextPage ? 'Loading…' : directory.isFetchNextPageError ? 'Retry loading more' : 'Load more doctors'}
          disabled={directory.isFetchingNextPage}
          onPress={() => {
            if (ranked.length <= pageSize && directory.hasNextPage) void directory.fetchNextPage();
            setPageSize(current => current + 25);
          }}
        />
      ) : null}
      {directory.isError ? (
        <EmptyState title="Could not load all doctors" actionLabel="Retry"
          onAction={directory.refetch} />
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
