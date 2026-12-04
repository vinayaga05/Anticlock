import { ScrollView } from '@/shared/components/ScrollToTop';
import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import { RootStackParamList } from '@/shared/navigation/types';
import { isEntertainmentService } from '@/shared/data/services/serviceAvailability';
import { getAllCategories, getCategory, getTrees } from '@/shared/data/services';
import { useServiceCategoriesQuery, type ApiServiceCategory } from '@/shared/api/hooks';
import { ApiError } from '@/shared/api/client';
import {
  useProviderApplicationQuery,
  useSetProviderServicesMutation,
} from '@/shared/api/providerHooks';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { SearchBar } from '@/shared/components/SearchBar';

/** Local-only ids that are not in the API catalog and fail the category foreign key. */
const UNSUPPORTED_CATEGORY_IDS = new Set([
  'health.doctors.general_physician',
  'health.doctors.dermatologist',
  'health.doctors.pediatrician',
  'fitness.womens',
]);

function localCategoryFallback(): ApiServiceCategory[] {
  return getAllCategories()
    .filter(category => !UNSUPPORTED_CATEGORY_IDS.has(category.id) && !isEntertainmentService(category.id, category.treeId))
    .map(category => ({
      id: category.id,
      treeId: category.treeId,
      parentId: category.parentId,
      name: category.name,
      description: category.description,
      icon: category.icon,
      actionType: category.actionType,
      sortOrder: category.order,
      status: 'published',
    }));
}

export function ProviderApplicationServiceSelectScreen() {
  useCatalogSnapshot();
  const serviceTrees = getTrees().filter(tree => !isEntertainmentService(undefined, tree.id));
  const firstTreeId = serviceTrees[0]?.id ?? null;
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'ProviderApplicationServices'>>();
  const applicationQuery = useProviderApplicationQuery(route.params.applicationId);
  const application = applicationQuery.data;
  const setServices = useSetProviderServicesMutation(route.params.applicationId);
  const [selectedTree, setSelectedTree] = useState<string | null>(
    firstTreeId,
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    isEntertainmentService(application?.categoryIds[0], application?.categories?.[0]?.treeId)
      ? null : application?.categoryIds[0] ?? null,
  );
  const [search, setSearch] = useState('');
  const saving = useRef(false);

  const applicationId = application?.id;
  const applicationCategory = application?.categoryIds[0] ?? null;
  const applicationTree = application?.categories?.[0]?.treeId
    ?? (applicationCategory ? getCategory(applicationCategory)?.treeId : undefined);
  useEffect(() => {
    if (!applicationId) return;
    const excluded = isEntertainmentService(applicationCategory, applicationTree);
    setSelectedCategoryId(excluded ? null : applicationCategory);
    if (excluded) setSelectedTree(firstTreeId);
    else if (applicationTree) setSelectedTree(applicationTree);
  }, [applicationId, applicationCategory, applicationTree, firstTreeId]);

  const categoriesQuery = useServiceCategoriesQuery(
    undefined,
    localCategoryFallback(),
    application?.providerKind ?? 'business',
  );
  const selectedCategoryExcluded = isEntertainmentService(
    selectedCategoryId,
    categoriesQuery.data?.find(category => category.id === selectedCategoryId)?.treeId,
  );
  useEffect(() => {
    if (selectedCategoryExcluded) setSelectedCategoryId(null);
  }, [selectedCategoryExcluded]);
  const allCategories = (categoriesQuery.data ?? []).filter(category => !isEntertainmentService(category.id, category.treeId));
  const names = new Map(allCategories.map(category => [category.id, category.name]));
  const trees = new Map(serviceTrees.map(tree => [tree.id as string, tree.name]));
  const keyword = search.trim().toLocaleLowerCase();
  const categories = allCategories.filter(category => {
    if (!keyword) return category.treeId === selectedTree;
    const parent = category.parentId ? names.get(category.parentId) : undefined;
    const haystack = [category.name, parent, category.description, trees.get(category.treeId)].filter(Boolean).join(' ').toLocaleLowerCase();
    return keyword.split(/\s+/).every(term => haystack.includes(term));
  });

  const applySelection = async (categoryId: string) => {
    if (saving.current || !application) return;
    saving.current = true;
    try {
      // Opening an existing form does not rewrite its saved category selection.
      if (categoryId !== applicationCategory) {
        await setServices.mutateAsync({
          categoryIds: [categoryId],
          useServiceWorkflow: true,
          ...(application.workflow ? { workflowRevision: application.workflow.revision } : {}),
        });
      }
      navigation.navigate('ProviderApplicationForm', {
        applicationId: route.params.applicationId,
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'stale_service_workflow') {
        await applicationQuery.refetch();
        Alert.alert('Your service changed', 'Check the saved selection and try again.');
        return;
      }
      Alert.alert(
        'Could not save the service',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      saving.current = false;
    }
  };

  const onContinue = () => {
    if (!selectedCategoryId || selectedCategoryExcluded || saving.current) return;
    const categoryId = selectedCategoryId;
    if (applicationCategory && categoryId !== applicationCategory) {
      Alert.alert('Change primary service?', 'Your basic business information stays in the draft. You’ll need to complete the details for the new service.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Change service', onPress: () => void applySelection(categoryId) },
      ]);
      return;
    }
    void applySelection(categoryId);
  };

  if (applicationQuery.isLoading) {
    return (
      <ScreenContainer tabAware={false}>
        <Text style={{ color: theme.colors.textSecondary, padding: 20 }}>Loading services…</Text>
      </ScreenContainer>
    );
  }

  if (applicationQuery.isError || !application) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text style={[styles.stateTitle, { color: theme.colors.textPrimary }]}>We couldn’t open this business</Text>
          <Text style={{ color: theme.colors.textSecondary, textAlign: 'center' }}>
            {applicationQuery.error instanceof Error
              ? applicationQuery.error.message
              : 'Please check your connection and try again.'}
          </Text>
          <Button title="Try again" onPress={() => void applicationQuery.refetch()} />
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer tabAware={false} padded={false} contentStyle={styles.flex}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.colors.textPrimary }]}>
          Choose your primary service
        </Text>
        <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>
          Your form will ask for the details customers need for this service.
        </Text>
        <SearchBar
          placeholder="Search services"
          value={search}
          onChangeText={setSearch}
          showVoiceControls={false}
          emphasized={false}
        />
        {!keyword ? <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.treeRow}>
          {serviceTrees.map(tree => (
            <PressableScale
              key={tree.id}
              accessibilityState={{ selected: selectedTree === tree.id }}
              onPress={() => setSelectedTree(tree.id)}
              style={[
                styles.treeChip,
                {
                  backgroundColor:
                    selectedTree === tree.id
                      ? theme.colors.primarySoft
                      : theme.colors.surface,
                  borderColor:
                    selectedTree === tree.id
                      ? `${theme.colors.primary}45`
                      : theme.colors.borderSoft,
                },
              ]}>
              <AppIcon
                name={tree.icon}
                size={16}
                color={
                  selectedTree === tree.id
                    ? theme.colors.primaryMuted
                    : theme.colors.textSecondary
                }
              />
              <Text
                style={[styles.treeLabel, {
                  color:
                    selectedTree === tree.id
                      ? theme.colors.primaryMuted
                      : theme.colors.textSecondary,
                }]}>
                {tree.name}
              </Text>
            </PressableScale>
          ))}
        </ScrollView> : null}
          <View style={styles.list}>
            {categoriesQuery.isLoading ? (
              <Text style={{ color: theme.colors.textSecondary }}>Loading services…</Text>
            ) : categoriesQuery.isError ? (
              <View>
                <Text style={{ color: theme.colors.textSecondary }}>Could not load services.</Text>
                <Button title="Try again" variant="ghost" onPress={() => void categoriesQuery.refetch()} />
              </View>
            ) : categories.length === 0 ? (
              <Text style={{ color: theme.colors.textSecondary }}>
                {keyword ? 'No services match your search.' : 'No services are available in this category.'}
              </Text>
            ) : null}
            {categories.map(cat => {
              const active = selectedCategoryId === cat.id;
              const context = (cat.parentId ? names.get(cat.parentId) : undefined)
                ?? (keyword ? trees.get(cat.treeId) : cat.description);
              return (
                <PressableScale
                  key={cat.id}
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedCategoryId(cat.id)}
                  style={[
                    styles.item,
                    {
                      borderColor: active
                        ? `${theme.colors.primary}55`
                        : theme.colors.borderSoft,
                      backgroundColor: active
                        ? theme.colors.primarySoft
                        : theme.colors.surface,
                    },
                  ]}>
                  <View style={[styles.categoryIcon, { backgroundColor: active ? `${theme.colors.primary}22` : theme.colors.surfaceMuted }]}>
                    <AppIcon name="clipboard-list" size={19} color={active ? theme.colors.primaryMuted : theme.colors.textSecondary} />
                  </View>
                  <View style={styles.categoryCopy}>
                    <Text style={[styles.categoryName, { color: theme.colors.textPrimary }]}>{cat.name}</Text>
                    {context ? <Text numberOfLines={2} style={{ color: theme.colors.textSecondary }}>{context}</Text> : null}
                  </View>
                  <AppIcon name={active ? 'check-circle' : 'chevron-right'} size={20} color={active ? theme.colors.primaryMuted : theme.colors.textTertiary} />
                </PressableScale>
              );
            })}
          </View>
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: theme.colors.borderSoft, backgroundColor: theme.colors.background }]}>
        <Text style={[styles.selectionNote, { color: theme.colors.textSecondary }]}>
          {(selectedCategoryId ? names.get(selectedCategoryId) : undefined)
            ?? (selectedCategoryId === applicationCategory ? application.categories?.[0]?.name : undefined)
            ?? 'Select one service to continue'}
        </Text>
        <Button
          title="Continue to business profile"
          onPress={onContinue}
          disabled={!selectedCategoryId || selectedCategoryExcluded || setServices.isPending}
          loading={setServices.isPending}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  treeRow: {
    marginVertical: 8,
  },
  treeChip: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    marginRight: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  treeLabel: { fontSize: 13, fontWeight: '700' },
  list: {
    gap: 8,
  },
  item: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  categoryIcon: {
    alignItems: 'center',
    borderRadius: 15,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  categoryCopy: {
    flex: 1,
    gap: 3,
  },
  categoryName: {
    fontSize: 16,
    fontWeight: '800',
  },
  selectionNote: {
    fontSize: 13,
    fontWeight: '600',
  },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20, paddingVertical: 12, gap: 8 },
  state: {
    alignItems: 'center',
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    padding: 24,
  },
  stateTitle: {
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
});
