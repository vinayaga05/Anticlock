import { areaTitle,useServiceArea } from '@/features/needs/useServiceArea';
import { MapToggle,ProviderMap } from '@/features/needs/components/ProviderMap';
import { DirectoryResults } from '@/features/needs/components/ServiceDirectorySection';
import { JobsEntryRoute } from '@/features/jobs/JobsRoutes';
import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import type { MarketplaceProvider } from '@/shared/data/services/serviceTypes';
import { navigateToProvider } from '@/shared/navigation/businessNavigation';
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { HealthScreenShell } from '@/shared/components/HealthScreenShell';
import { healthTheme } from '@/shared/theme/healthTheme';
import { ServiceAdSlot } from '@/features/services/components/ServiceAdSlot';
import { useServiceDetail } from '@/shared/api/serviceDetail';
import { useServiceDirectory } from '@/shared/api/serviceDirectory';
import { useHealthcareOffers } from '@/shared/api/healthcareOffers';
import type { ServiceDirectoryRecord } from '@anticlock/contracts';
import {
  HealthcareListingControls,
  healthcareSortOptions,
  type HealthcareFilter,
  type HealthcareScope,
  type HealthcareSort,
} from '@/features/services/components/HealthcareListingControls';
import { HealthcareOfferCards } from '@/features/services/components/HealthcareOfferCards';
import { HealthcareDirectoryHospitalCard } from '@/features/services/components/HealthcareDirectoryHospitalCard';
import { SearchBar } from '@/shared/components/SearchBar';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import { PaginationLoader } from '@/shared/components/PaginationLoader';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { FilterPills } from '@/shared/components/FilterPills';
import { useTheme } from '@/shared/hooks/useTheme';
import { useSearchScrollRestoration } from '@/shared/hooks/useSearchScrollRestoration';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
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
const hospitalCategoryId = 'health.hospitals';
const healthcarePageSize = 25;

type HealthcareRow = DoctorRow | { hospital: ServiceDirectoryRecord; distanceKm?: number };

function hospitalRating(hospital: ServiceDirectoryRecord) {
  return hospital.rating ?? hospital.googleDetails?.rating ?? undefined;
}

function rowRating(row: HealthcareRow, directoryRatings: ReadonlyMap<string, number>) {
  if ('provider' in row) return row.provider.reviewCount > 0 ? row.provider.rating : undefined;
  if ('hospital' in row) return hospitalRating(row.hospital);
  return directoryRatings.get(row.listing.id) ?? row.listing.rating ?? undefined;
}

function compareHealthcareRows(
  a: HealthcareRow, b: HealthcareRow, sort: HealthcareSort,
  directoryRatings: ReadonlyMap<string, number>,
) {
  if (sort === 'rating') return (rowRating(b, directoryRatings) ?? -1) - (rowRating(a, directoryRatings) ?? -1);
  if (sort === 'price') {
    const aPrice = 'provider' in a ? a.provider.priceFrom : undefined;
    const bPrice = 'provider' in b ? b.provider.priceFrom : undefined;
    if (aPrice === bPrice) return 0;
    return (aPrice ?? Infinity) - (bPrice ?? Infinity);
  }
  if (a.distanceKm === b.distanceKm) return 0;
  return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
}

function matchesQuery(query: string, ...values: Array<string | undefined>) {
  return !query || values.some(value => value?.toLowerCase().includes(query));
}

function providerTypes(provider: MarketplaceProvider) {
  return (provider.categoryIds ?? [])
    .filter(id => id.startsWith('health.doctors.'))
    .map(id => getCategory(id)?.name.toLowerCase())
    .filter((name): name is string => !!name);
}

function providerMatchesScope(provider: MarketplaceProvider, scope: HealthcareScope) {
  if (scope === 'all') return true;
  const categories = provider.categoryIds?.length
    ? provider.categoryIds
    : provider.matchedCategoryId ? [provider.matchedCategoryId] : [];
  const hospital = categories.some(id => matchesCategoryOffering(hospitalCategoryId, id));
  if (scope === 'hospitals') return hospital;
  return !hospital || categories.some(id =>
    !matchesCategoryOffering(hospitalCategoryId, id) && matchesCategoryOffering('health.doctors', id));
}

export function ServiceCategoryScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'ServiceCategory'>>();
  const { categoryId, q, areaLabel, sort } = route.params;
  if (categoryId === 'home.jobs' && !route.params.showRecruitmentDirectory) {
    return <JobsEntryRoute key={JSON.stringify([q, areaLabel])} params={route.params} />;
  }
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
  const [scope, setScope] = useState<HealthcareScope>('all');
  const [offersOnly, setOffersOnly] = useState(false);
  const [expandedFilter, setExpandedFilter] = useState<'sort' | 'specialty' | null>(null);
  const [resolvedRatings, setResolvedRatings] = useState<ReadonlyMap<string, number>>(() => new Map());
  const onGoogleRating = useCallback((id: string, rating: number) => {
    setResolvedRatings(current => current.get(id) === rating ? current : new Map(current).set(id, rating));
  }, []);
  const [pageSize, setPageSize] = useState(healthcarePageSize);
  const sort = filters.sort === 'rating' || filters.sort === 'price' ? filters.sort : 'near';
  const { searchQuery, onChangeText, scrollRef, onScroll } =
    useSearchScrollRestoration(initialQ ?? '');
  const isHealth = treeId === 'health';
  const accent =
    isDoctors ? theme.colors.primary : isHealth ? healthTheme.navy : getTreeAccent(treeId) ?? theme.colors.primary;
  const Shell = isHealth && !isDoctors ? HealthScreenShell : ScreenContainer;

  useLayoutEffect(() => {
    if (category) navigation.setOptions({ title: isDoctors ? 'Hospitals & doctors' : category.name });
  }, [category, isDoctors, navigation]);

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
    () => isDoctors && !marketplaceUsesApi ? noOfflineItems : providersQuery.data ?? [],
    [isDoctors, providersQuery.data],
  );
  const events = marketplaceUsesApi ? noOfflineItems : getEventsForCategory(categoryId);
  const courses = marketplaceUsesApi ? noOfflineItems : getCoursesForCategory(categoryId);
  const products = marketplaceUsesApi ? noOfflineItems : getProductsForCategory(categoryId);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const contactsAllowed =
    !filters.availability && !filters.verified && !filters.intent && !filters.mode &&
    filters.maxPrice == null && !filters.minRating;
  const directoryEnabled = isDoctors && scope !== 'hospitals' && contactsAllowed;
  const byDistance = directoryEnabled && sort === 'near';

  const directory = useDoctorSearch(directoryEnabled, searchQuery, filters, needsPoint ? position : origin.point);
  const ranking = byDistance && !normalizedQuery &&
    (directory.loadingMapped || (origin.locating && directory.hasMapped));
  useLayoutEffect(() => { setPageSize(healthcarePageSize); }, [searchQuery, filters, categoryId, scope]);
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
          (!isDoctors || providerMatchesScope(provider, scope)) &&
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
      scope,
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
  const selectedDistrict = districtName(marketplaceArea);
  const mappedPractices = selectedDistrict
    ? directory.mapped.filter(row => districtName(row.district) === selectedDistrict)
    : directory.mapped;
  const specialties = new Set(childCategories.map(c => c.name.toLowerCase()));
  if (isDoctors) {
    mappedPractices.forEach(row => {
      const type = practiceSpecialty(row);
      if (type) specialties.add(type);
    });
    providers.forEach(p => providerTypes(p).forEach(t => specialties.add(t)));
  }
  const showSpecialties = specialties.size > 1 || (specialties.size === 1 && mappedPractices.some(row => !practiceSpecialty(row)));
  const activeSpecialty =
    directoryEnabled && showSpecialties && specialties.has(specialist)
      ? specialist
      : '';
  const areaParts = filters.areaLabel?.split(',').map(part => part.trim()).filter(Boolean) ?? [];
  const areaDistrict = filters.district ?? districtName(filters.areaLabel) ??
    (areaParts.length > 1 ? districtName(areaParts[areaParts.length - 1]) : undefined);
  const areaLocality = area.locality ?? (areaParts.length > 1 && areaDistrict
    ? areaParts[0] : !areaDistrict ? filters.areaLabel : undefined);
  const queryPoint = origin.point;
  const hospitalSearch = useDebouncedValue(searchQuery.trim().slice(0, 150), 250);
  const hospitalEnabled = isDoctors && scope !== 'doctors' && !activeSpecialty && contactsAllowed;
  const hospitals = useServiceDirectory({
    categoryId: hospitalCategoryId,
    q: hospitalSearch,
    district: areaDistrict,
    ward: filters.ward,
    locality: areaLocality,
    ...(queryPoint ? {
      lat: queryPoint.latitude,
      lng: queryPoint.longitude,
      radiusKm: filters.radiusKm,
      sort: sort === 'rating' ? 'rating' : 'nearest',
    } : sort === 'rating' ? { sort: 'rating' } : {}),
  }, hospitalEnabled);
  const offerCategoryId = activeSpecialty
    ? childCategories.find(child => child.name.toLowerCase() === activeSpecialty)?.id
    : undefined;
  const hasOfferArea = Boolean(areaDistrict || areaLocality || queryPoint);
  const offersEnabled = isDoctors && marketplaceUsesApi &&
    hasOfferArea && (!filters.ward || Boolean(queryPoint && filters.radiusKm)) &&
    (!activeSpecialty || Boolean(offerCategoryId));
  const healthcareOffers = useHealthcareOffers({
    enabled: offersEnabled,
    categoryId: offerCategoryId,
    scope: scope === 'all' ? undefined : scope,
    search: hospitalSearch || undefined,
    district: areaDistrict,
    locality: areaLocality,
    latitude: queryPoint?.latitude,
    longitude: queryPoint?.longitude,
    radiusKm: queryPoint ? filters.radiusKm : undefined,
    sort,
  });
  const offers = offersEnabled && searchQuery.trim().slice(0, 150) === hospitalSearch
    ? healthcareOffers.data ?? [] : [];
  const offerCards = offers.map(offer => ({
    id: offer.id,
    providerName: offer.providerName,
    title: offer.title,
    benefit: offer.badge ?? undefined,
    imageUrl: offer.imageUrl ?? undefined,
    bookable: offer.bookable,
  }));
  const ranked = useMemo(() => {
    if (!isDoctors) return [];
    let rows: HealthcareRow[] = rankDoctors(
      filteredProviders,
      directoryEnabled ? directory.rows : [],
      queryPoint,
    );
    if (activeSpecialty) {
      rows = rows.filter(row => 'provider' in row
        ? providerTypes(row.provider).includes(activeSpecialty)
        : 'listing' in row && practiceSpecialty(row.listing) === activeSpecialty);
    }
    const directoryRatings = new Map(resolvedRatings);
    if (hospitalEnabled && searchQuery.trim().slice(0, 150) === hospitalSearch) {
      const practiceIds = new Set(directory.rows.map(row => row.id));
      for (const page of hospitals.data?.pages ?? []) {
        for (const hospital of page.data) {
          if (practiceIds.has(hospital.id)) {
            // Keep the practice card and profile destination while using the
            // score published on the matching record in the hospital feed.
            const score = hospitalRating(hospital);
            if (score != null && !directoryRatings.has(hospital.id)) directoryRatings.set(hospital.id, score);
          } else {
            rows.push({ hospital, distanceKm: hospital.distanceKm ?? undefined });
          }
        }
      }
    }
    return rows.sort((a, b) => compareHealthcareRows(a, b, sort, directoryRatings));
  }, [
    isDoctors,
    directoryEnabled,
    filteredProviders,
    directory.rows,
    queryPoint,
    activeSpecialty,
    hospitalEnabled,
    hospitals.data?.pages,
    hospitalSearch,
    searchQuery,
    sort,
    resolvedRatings,
  ]);
  const visibleDoctors = useMemo(() => ranked.slice(0, pageSize), [ranked, pageSize]);
  const visibleProviders = useMemo(() => isDoctors
    ? visibleDoctors.flatMap(row => 'provider' in row ? [row.provider] : [])
    : filteredProviders, [isDoctors, visibleDoctors, filteredProviders]);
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
  const openHospital = (hospital: ServiceDirectoryRecord) =>
    navigation.navigate('DirectoryServiceProfile', { id: hospital.id });
  const openOffer = (id: string) => {
    const offer = offers.find(item => item.id === id);
    if (!offer) return;
    Alert.alert(offer.title, offer.terms, [
      { text: 'Close', style: 'cancel' },
      { text: 'View clinic', onPress: () => navigateToProvider(navigation, offer.providerId, offer.categoryId, 'needs') },
    ]);
  };
  const bookOffer = (id: string) => {
    const offer = offers.find(item => item.id === id && item.bookable);
    if (offer) navigation.navigate('BusinessBooking', {
      providerId: offer.providerId, categoryId: offer.categoryId, discoverySurface: 'needs',
    });
  };
  const renderProviders = (rows: typeof filteredProviders, doctors?: HealthcareRow[]) => (
    <View onLayout={preview.onGroupLayout} style={{ gap: isDoctors ? 10 : theme.spacing.lg }}>
      {(doctors ?? rows.map(provider => ({ provider }))).map(row => {
        if ('hospital' in row) return (
          <HealthcareDirectoryHospitalCard key={row.hospital.id} listing={row.hospital} onPress={() => openHospital(row.hospital)} />
        );
        if ('listing' in row) return (
          <DirectoryDoctorCard key={row.listing.id} listing={row.listing}
            distanceKm={row.distanceKm} onPress={() => openDoctor(row)} compact={isDoctors}
            onGoogleRating={scope === 'all' ? onGoogleRating : undefined} />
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
              listing={isDoctors}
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
      (isDoctors
        ? businessDistance(p.location.distanceKm, 'km')
        : p.location.distanceKm != null ? `${p.location.distanceKm.toFixed(1)} km away` : undefined)
        ?? (p.location.area || p.location.city),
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
  const resultRows = isDoctors && offersOnly
    ? offers.map(offer => ({ id: offer.id, name: offer.title, detail: offer.providerName, open: () => openOffer(offer.id) }))
    : showsSpecialties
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
    : isDoctors
    ? visibleDoctors.map(row => 'provider' in row ? providerResult(row.provider) : 'hospital' in row ? {
        id: row.hospital.id, name: row.hospital.name,
        detail: ['Unverified hospital listing', row.hospital.district, businessDistance(row.distanceKm, 'km')].filter(Boolean).join(' · '),
        open: () => openHospital(row.hospital),
      } : {
        id: row.listing.id, name: row.listing.name,
        detail: ['Unverified', row.listing.district, businessDistance(row.distanceKm, 'km')].filter(Boolean).join(' · '),
        open: () => openDoctor(row),
      })
    : filteredProviders.map(providerResult);
  useGenieScreen({
    domain:'services', filters:{...filters,q:searchQuery.trim() || undefined,categoryId,treeId},
    status:isDoctors && offersOnly ? (offersEnabled && healthcareOffers.isLoading ? 'loading' : healthcareOffers.isError ? 'error' : 'ready')
      : isProviderList && (loadingResults || directory.isPending || origin.locating || (hospitalEnabled && hospitals.isPending)) ? 'loading'
      : isProviderList && (failedResults || directory.isError || (hospitalEnabled && hospitals.isError)) && !resultRows.length ? 'error'
      : metadataUnavailable ? 'unavailable' : 'ready',
    message:metadataUnavailable ? 'The current API doesn’t provide the data needed for that filter.' : undefined,
    partial:isProviderList && !offersOnly && (providers.length === 50 || directory.hasNextPage || (hospitalEnabled && hospitals.hasNextPage) || ranked.length > pageSize),rows:resultRows,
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
        <DirectoryFeedback kind="empty" title="This category is no longer available"
          description="Go back to explore other services." />
      </Shell>
    );
  }

  const adSlot = serviceDetail.ad ? (
    <ServiceAdSlot key={serviceDetail.ad.imageUrl} ad={serviceDetail.ad} />
  ) : null;
  const refreshControl = (
    <RefreshControl
      refreshing={serviceDetail.isRefetching || Boolean(providersQuery.isRefetching) ||
        (directoryEnabled && directory.isRefetching) || (hospitalEnabled && hospitals.isRefetching) ||
        (offersEnabled && healthcareOffers.isRefetching)}
      onRefresh={() => {
        void serviceDetail.refetch();
        if (isProviderList) void providersQuery.refetch?.();
        if (directoryEnabled) void directory.refetch();
        if (hospitalEnabled) void hospitals.refetch();
        if (offersEnabled) void healthcareOffers.refetch();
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
          <DirectoryFeedback kind="empty" title="No specialties match this search"
            description="Try a broader specialty name or clear your search." />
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
    <DirectoryFeedback
      kind="empty"
      title={
        normalizedQuery || activeSpecialty
          ? 'No providers match yet'
          : 'No providers listed yet'
      }
      description={
        isRequest
          ? 'Tell us what you need by sending a service request.'
          : 'Try another search or choose a different location.'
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
  const locationEditors = (
    <>
      {editDistrict && <DoctorAreaFilter
        current={{
          ...area,
          district: filters.district ?? districtName(filters.areaLabel),
          label: area.label ?? filters.areaLabel,
          point: area.point ?? (needsPoint ? position : undefined),
          radiusKm: area.radiusKm ?? filters.radiusKm,
          current: area.current || filters.nearby,
        }}
        extra={isDoctors ? directory.mapped : undefined}
        onClose={() => {
          setEditLocation(false);
          setEditDistrict(false);
        }}
        onApply={choice=>{
          location.choose(choice);
          clearManualArea();
          setEditDistrict(false);
        }}
      >
        {marketplaceUsesApi && <Button title="City, PIN or radius" variant="ghost" onPress={() => setEditLocation(true)} />}
        {editLocation && <ProviderLocationFilter
          areaLabel={filters.areaLabel}
          radiusKm={filters.radiusKm}
          currentPoint={needsPoint ? position : undefined}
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
            setEditDistrict(false);
          }}
        />}
      </DoctorAreaFilter>}
      <SearchFilterChips filters={baseFilters} onClear={key => setFilters(current => ({
        ...current, [key]:undefined,
        ...(key === 'nearby' ? {radiusKm:undefined} : {}),
        ...(key === 'nearby' && current.sort === 'closest' ? {sort:undefined} : {}),
      }))} />
    </>
  );
  const locationLabel = location.locating ? 'Locating…'
    : areaTitle(area) || marketplaceArea || (needsPoint ? 'Current location' : 'All locations');
  const locationError = location.error ? (
    <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{location.error}</Text>
  ) : null;
  const trackScroll = (event: Parameters<typeof onScroll>[0]) => {
    onScroll(event);
    preview.onScroll(event);
  };
  if (isDoctors) {
    const selectSort = (id: string) => {
      setFilters(current => ({
        ...current,
        sort: id === 'rating' || id === 'price' ? id : current.nearby ? 'closest' : undefined,
      }));
      setPageSize(healthcarePageSize);
      setExpandedFilter(null);
    };
    const viewOffers = (active: boolean) => {
      setOffersOnly(active);
      setMap(false);
      setExpandedFilter(null);
    };
    const onQuickFilter = (filter: HealthcareFilter) => {
      Keyboard.dismiss();
      setEditDistrict(false);
      setEditLocation(false);
      if (filter === 'offers') viewOffers(!offersOnly);
      else if (filter === 'sort' || filter === 'specialty') {
        setExpandedFilter(current => current === filter ? null : filter);
      } else selectSort(sort === filter ? 'near' : filter);
    };
    const healthcarePins = map ? visibleDoctors.map(row => {
      if ('provider' in row) return providerPin(row.provider);
      const listing = 'hospital' in row ? row.hospital : row.listing;
      return { id: listing.id, name: listing.name, location: listing, card: () => renderProviders([], [row]) };
    }) : [];
    const pending = loadingResults || directory.isPending ||
      (hospitalEnabled && hospitals.isPending);
    const directoryFailed = directory.isError ||
      (hospitalEnabled && hospitals.isError && !hospitals.isFetchNextPageError);
    const retryProviders = () => {
      void providersQuery.refetch?.();
      if (directoryEnabled) directory.refetch();
      if (hospitalEnabled) void hospitals.refetch();
      if (checkingToday) void availability.refetch();
    };
    const hasDoctorPage = directoryEnabled && directory.hasNextPage;
    const hasHospitalPage = hospitalEnabled && hospitals.hasNextPage;
    const doctorsPageFailed = hasDoctorPage && directory.isFetchNextPageError;
    const hospitalsPageFailed = hasHospitalPage && hospitals.isFetchNextPageError;
    const fetchingMore = (hasDoctorPage && directory.isFetchingNextPage) ||
      (hasHospitalPage && hospitals.isFetchingNextPage);
    const nextPageFailed = doctorsPageFailed || hospitalsPageFailed;
    const canShowMore = ranked.length > pageSize || hasDoctorPage || hasHospitalPage;
    const canRequestMore = !offersOnly && !ranking && !pending &&
      searchQuery.trim().slice(0, 150) === hospitalSearch &&
      !directory.isFetching && !(hospitalEnabled && hospitals.isFetching);
    const showOsmCredit = visibleDoctors.some(row => {
      const listing = 'listing' in row ? row.listing : 'hospital' in row ? row.hospital : undefined;
      return listing?.sourceUrl?.startsWith('https://www.openstreetmap.org/') ||
        listing?.sourceName?.includes('OpenStreetMap');
    });
    const loadMore = (retry = false) => {
      if (!canRequestMore || !canShowMore || fetchingMore || (!retry && nextPageFailed)) return;
      if (ranked.length <= pageSize || retry) {
        if (hasDoctorPage && (!retry || doctorsPageFailed)) {
          void directory.fetchNextPage({ cancelRefetch: false });
        }
        if (hasHospitalPage && (!retry || hospitalsPageFailed)) {
          void hospitals.fetchNextPage({ cancelRefetch: false });
        }
      }
      if (!retry) setPageSize(current => Math.max(current, pageSize + healthcarePageSize));
    };

    return (
      <ScreenContainer scrollable tabAware={false} scrollRef={scrollRef} refreshControl={refreshControl}
        onScroll={trackScroll} onViewportLayout={preview.onViewportLayout}
        onEndReached={!map && !offersOnly ? loadMore : undefined}
        contentStyle={styles.healthcareContent}>
        <HealthcareListingControls
          query={searchQuery}
          onQueryChange={onChangeText}
          locationLabel={locationLabel}
          onLocationPress={() => {
            Keyboard.dismiss();
            setExpandedFilter(null);
            setEditLocation(false);
            setEditDistrict(current => !current);
          }}
          map={map}
          onMapChange={next => {
            setMap(next);
            if (next) setOffersOnly(false);
          }}
          scope={scope}
          onScopeChange={next => {
            setScope(next);
            setExpandedFilter(null);
            if (next === 'hospitals') setSpecialist('');
          }}
          sort={sort}
          specialty={activeSpecialty}
          showSpecialty={directoryEnabled && showSpecialties}
          offersOnly={offersOnly}
          expanded={expandedFilter}
          onFilterPress={onQuickFilter}
        />
        {locationError}
        {expandedFilter === 'sort' && (
          <FilterPills activeId={sort} accent={accent} onChange={selectSort} pills={healthcareSortOptions} />
        )}
        {expandedFilter === 'specialty' && directoryEnabled && showSpecialties && (
          <FilterPills
            activeId={activeSpecialty}
            accent={accent}
            onChange={id => { setSpecialist(id); setPageSize(healthcarePageSize); setExpandedFilter(null); }}
            pills={[{id:'',label:'All specialties'}, ...Array.from(specialties).sort().map(id => ({
              id, label: id.charAt(0).toUpperCase() + id.slice(1),
            }))]}
          />
        )}
        {locationEditors}
        {offersOnly ? (
          offerCards.length ? (
            <HealthcareOfferCards offers={offerCards} mode="results" onViewOffer={openOffer} onBookVisit={bookOffer} />
          ) : offersEnabled && (healthcareOffers.isLoading || searchQuery.trim().slice(0, 150) !== hospitalSearch) ? (
            <ActivityIndicator accessibilityLabel="Loading offers" color={accent} />
          ) : offersEnabled && healthcareOffers.isError ? (
            <DirectoryFeedback kind="error" title="Offers couldn’t be loaded"
              description="Try again to refresh the offers for this area."
              actionLabel="Try again" onAction={() => void healthcareOffers.refetch()} />
          ) : (
            <DirectoryFeedback kind="empty" title="No offers in this view"
              description={!hasOfferArea ? 'Choose a location to see nearby offers.' : 'Try another location or clear a filter.'}
              actionLabel="See all results" onAction={() => viewOffers(false)}
            />
          )
        ) : (
          <>
            {adSlot}
            {!map && offerCards.length > 0 && (
              <HealthcareOfferCards offers={offerCards} mode="featured" onViewOffer={openOffer} onViewAll={() => viewOffers(true)} />
            )}
            {ranking ? (
              <ActivityIndicator accessibilityLabel="Sorting nearby doctors" color={accent} />
            ) : map && visibleDoctors.length ? (
              <ProviderMap entries={healthcarePins} />
            ) : visibleDoctors.length ? (
              <>
                <SectionHeader title={queryPoint || areaDistrict || areaLocality ? 'Nearby results' : 'Results'} />
                {renderProviders(visibleProviders, visibleDoctors)}
              </>
            ) : pending ? (
              <ActivityIndicator accessibilityLabel="Loading hospitals and doctors" color={accent} />
            ) : failedResults || directoryFailed ? (
              <DirectoryFeedback kind="error" title="Healthcare results couldn’t be loaded"
                description="Try again to refresh hospitals and doctors for this area."
                actionLabel="Try again" onAction={retryProviders} />
            ) : metadataUnavailable ? (
              <DirectoryFeedback kind="empty" title="This filter has limited coverage"
                description="Clear the filter to see the providers we can show." />
            ) : fetchingMore || nextPageFailed ? null : map ? (
              <ProviderMap entries={healthcarePins} />
            ) : emptyProviders}
            {showOsmCredit && (
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                © OpenStreetMap contributors · ODbL
              </Text>
            )}
            {fetchingMore ? (
              <PaginationLoader label="Loading more healthcare results…" accent={accent} />
            ) : nextPageFailed ? (
              <DirectoryFeedback kind="error" compact title="More results couldn’t be loaded"
                actionLabel="Try again" onAction={() => loadMore(true)} />
            ) : map && canShowMore && !ranking && (
              <Button title="Show more on map" variant="secondary" disabled={!canRequestMore} onPress={() => loadMore()} />
            )}
            {visibleDoctors.length > 0 && (directoryFailed || failedResults) && (
              <DirectoryFeedback kind="error" compact title="Some providers couldn’t be loaded"
                actionLabel="Try again" onAction={retryProviders} />
            )}
          </>
        )}
      </ScreenContainer>
    );
  }
  return (
    <Shell
      scrollable
      tabAware={false}
      scrollRef={scrollRef}
      refreshControl={refreshControl}
      onScroll={trackScroll}
      onViewportLayout={preview.onViewportLayout}
    >
      {adSlot}
      <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
        <Text style={[theme.typography.bodySmall,{flex:1,color:theme.colors.textSecondary}]}>
          {locationLabel}
        </Text>
        {isProviderList&&<MapToggle map={map} onChange={setMap}/>}
      </View>
      {locationError}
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
          setFilters(current => ({...current,sort: id === 'rating' || id === 'price' ? id : current.nearby ? 'closest' : undefined}));
        }}
        accent={accent}
        pills={[
          { id: 'near', label: 'Location' },
          { id: 'rating', label: 'Top rated' },
          { id: 'price', label: 'Price' },
        ]}
      />

      {locationEditors}

      <DirectoryResults key={categoryId} categoryId={categoryId} q={searchQuery}
        area={{...area,district:filters.district??districtName(filters.areaLabel),ward:filters.ward,point:origin.point,
          radiusKm:filters.nearby?filters.radiusKm:area.radiusKm,locality:filters.areaLabel&&!districtName(filters.areaLabel)?filters.areaLabel:area.locality}}
        map={map} providers={filteredProviders.map(providerPin)}
        empty={isProviderList&&!failedResults&&!loadingResults&&!metadataUnavailable?emptyProviders:null}/>
      {map && isProviderList ? null : isEvent ? (
        filteredEvents.length === 0 ? (
          <DirectoryFeedback
            kind="empty"
            title={normalizedQuery ? 'No trips match this search' : 'No trips listed yet'}
            description={
              normalizedQuery
                ? 'Try a different destination or a shorter search.'
                : 'Check back for new dates.'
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
            <DirectoryFeedback kind="error" title="Tutors couldn’t be loaded"
              description="Try again to refresh available tutors." actionLabel="Try again"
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
            <DirectoryFeedback
              kind="empty"
              title={normalizedQuery ? 'No classes match this search' : isSchoolTuition ? 'No tuition listings yet' : 'No courses listed yet'}
              description={normalizedQuery ? 'Try a subject name or clear your search.' : 'Browse another category to discover more classes.'}
            />
          ) : null}
        </>
      ) : isProduct ? (
        filteredProducts.length === 0 ? (
          <DirectoryFeedback
            kind="empty"
            title={normalizedQuery ? 'No products match this search' : 'No products listed yet'}
            description={normalizedQuery ? 'Try another product name or clear your search.' : 'Browse another category to see more products.'}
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
        <DirectoryFeedback kind="empty" title="This filter has limited coverage"
          description="Clear the filter to see the providers we can show." />
      ) : failedResults ? (
        <DirectoryFeedback kind="error" title="Providers couldn’t be loaded"
          description="Try again to refresh the results for this area." actionLabel="Try again"
          onAction={() => { void providersQuery.refetch(); if (checkingToday) void availability.refetch(); }} />
      ) : loadingResults && filteredProviders.length === 0 ? (
        <Text style={{color:theme.colors.textSecondary}}>{checkingToday ? 'Checking available times…' : 'Loading providers…'}</Text>
      ) : filteredProviders.length ? (
        renderProviders(filteredProviders)
      ) : null}
    </Shell>
  );
}

const styles = StyleSheet.create({
  healthcareContent: { gap: 12 },
  productGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
});
