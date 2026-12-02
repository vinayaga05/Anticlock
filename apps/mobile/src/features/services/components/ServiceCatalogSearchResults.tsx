import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import { useGenieScreen } from '@/features/assistant/search/useGenieScreen';
import { navigateToProvider } from '@/shared/navigation/businessNavigation';
import React from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { EmptyState } from '@/shared/components/EmptyState';
import { SectionHeader } from '@/shared/components/SectionHeader';
import { useTheme } from '@/shared/hooks/useTheme';
import { searchCatalog } from '@/shared/data/services';
import {
  marketplaceUsesApi,
  useMarketplaceProvidersQuery,
} from '@/shared/api/marketplaceHooks';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { ServiceCategoryCard } from './ServiceCategoryGrid';
import { ProviderCard } from './ProviderCard';
import { openProviderVideo } from '@/features/services/components/providerVideoNavigation';
import { EventCard } from './EventCard';
import { CourseCard } from './CourseCard';
import { ProductCard } from './ProductCard';

/** Live, in-place search across the complete service marketplace catalog. */
export function ServiceCatalogSearchResults({ query,onGenieQuery }: { query: string;onGenieQuery?:(query:string)=>void }) {
  useCatalogSnapshot();
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const normalizedQuery = query.trim();
  const debouncedQuery = useDebouncedValue(normalizedQuery, 250);
  const catalog = searchCatalog(normalizedQuery);
  const providersQuery = useMarketplaceProvidersQuery(
    { q: debouncedQuery, limit: 10 },
    { enabled: Boolean(debouncedQuery) },
  );
  const results = {
    ...catalog,
    providers: marketplaceUsesApi ? providersQuery.data ?? [] : catalog.providers,
  };
  const resultCount =
    results.categories.length +
    results.providers.length +
    results.events.length +
    results.courses.length +
    results.products.length;

  useGenieScreen({
    domain:'needs',filters:{q:normalizedQuery || undefined},
    status:normalizedQuery !== debouncedQuery || providersQuery.isFetching ? 'loading' : providersQuery.error ? 'error' : 'ready',
    partial:results.providers.length === 10,
    rows:[
      ...results.categories.map(c=>({id:c.id,name:c.name,open:()=>navigation.navigate('ServiceCategory',{treeId:c.treeId,categoryId:c.id})})),
      ...results.providers.map(p=>({id:p.id,name:p.name,detail:p.subtitle,open:()=>navigateToProvider(navigation,p.id,p.matchedCategoryId ?? p.categoryIds[0])})),
      ...results.events.map(e=>({id:e.id,name:e.title,open:()=>navigation.navigate('EventDetail',{eventId:e.id})})),
      ...results.courses.map(c=>({id:c.id,name:c.title,open:()=>navigation.navigate('CourseDetail',{courseId:c.id})})),
      ...results.products.map(p=>({id:p.id,name:p.name,open:()=>navigation.navigate('ProductDetail',{productId:p.id})})),
    ],
  }, next=>onGenieQuery?.(next.q ?? ''),Boolean(onGenieQuery));
  if (!normalizedQuery) return null;

  if (!resultCount) {
    return (
      <EmptyState
        icon="search"
        title="No services found"
        description={`No services match “${normalizedQuery}”.`}
      />
    );
  }

  return (
    <View style={{ gap: 12 }}>
      <Text
        style={[
          theme.typography.caption,
          { color: theme.colors.textSecondary },
        ]}
      >
        {resultCount} result{resultCount === 1 ? '' : 's'} for “
        {normalizedQuery}”
      </Text>

      {results.categories.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Service categories" />
          {results.categories.map(category => (
            <ServiceCategoryCard
              key={category.id}
              category={category}
              treeId={category.treeId}
              compact={false}
            />
          ))}
        </View>
      ) : null}

      {results.providers.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Providers" />
          {results.providers.map(provider => (
            <ProviderCard
              key={provider.id}
              provider={provider}
              onPlayVideo={id => openProviderVideo(navigation, results.providers, id)}
              onPress={() =>
                navigateToProvider(navigation, provider.id, provider.matchedCategoryId ?? provider.categoryIds[0])
              }
            />
          ))}
        </View>
      ) : null}

      {results.events.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Events & trips" />
          {results.events.map(event => (
            <EventCard
              key={event.id}
              event={event}
              onPress={() =>
                navigation.navigate('EventDetail', { eventId: event.id })
              }
            />
          ))}
        </View>
      ) : null}

      {results.courses.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Courses" />
          {results.courses.map(course => (
            <CourseCard
              key={course.id}
              course={course}
              onPress={() =>
                navigation.navigate('CourseDetail', { courseId: course.id })
              }
            />
          ))}
        </View>
      ) : null}

      {results.products.length ? (
        <View style={{ gap: 10 }}>
          <SectionHeader title="Products" />
          {results.products.map(product => (
            <ProductCard
              key={product.id}
              product={product}
              onPress={() =>
                navigation.navigate('ProductDetail', { productId: product.id })
              }
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
