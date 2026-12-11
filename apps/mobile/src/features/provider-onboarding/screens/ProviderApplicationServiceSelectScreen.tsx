import { useCatalogSnapshot } from '@/shared/data/services/catalogState';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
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
import { softFill } from '@/shared/theme/colors';

/** Local-only ids that are not in the API catalog and fail the category foreign key. */
const UNSUPPORTED_CATEGORY_IDS = new Set([
  'health.doctors.general_physician',
  'health.doctors.dermatologist',
  'health.doctors.pediatrician',
  'fitness.womens',
]);

type ServiceGroup = {
  id: string;
  name: string;
  icon: string;
  accent?: string;
  services: ApiServiceCategory[];
};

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
  const catalog = useCatalogSnapshot();
  const serviceTrees = useMemo(() => getTrees().filter(tree => !isEntertainmentService(undefined, tree.id)), [catalog]);
  const fallback = useMemo(localCategoryFallback, [catalog]);
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'ProviderApplicationServices'>>();
  const applicationQuery = useProviderApplicationQuery(route.params.applicationId);
  const application = applicationQuery.data;
  const setServices = useSetProviderServicesMutation(route.params.applicationId);
  const [visibleGroup, setVisibleGroup] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    isEntertainmentService(application?.categoryIds[0], application?.categories?.[0]?.treeId)
      ? null : application?.categoryIds[0] ?? null,
  );
  const [search, setSearch] = useState('');
  const saving = useRef(false);
  const serviceList = useRef<ScrollView>(null);
  const groupOffsets = useRef(new Map<string, number>());
  const syncRailOnScroll = useRef(true);
  const positionedSavedGroup = useRef(false);

  const applicationId = application?.id;
  const applicationCategory = application?.categoryIds[0] ?? null;
  const applicationTree = application?.categories?.[0]?.treeId
    ?? (applicationCategory ? getCategory(applicationCategory)?.treeId : undefined);
  useEffect(() => {
    if (!applicationId) return;
    setSelectedCategoryId(isEntertainmentService(applicationCategory, applicationTree) ? null : applicationCategory);
  }, [applicationId, applicationCategory, applicationTree]);

  const categoriesQuery = useServiceCategoriesQuery(
    undefined,
    fallback,
    application?.providerKind ?? 'business',
  );
  const selectedCategory = categoriesQuery.data?.find(category => category.id === selectedCategoryId);
  const selectedCategoryExcluded = isEntertainmentService(selectedCategoryId, selectedCategory?.treeId);
  useEffect(() => {
    if (selectedCategoryExcluded) setSelectedCategoryId(null);
  }, [selectedCategoryExcluded]);
  const keyword = search.trim().toLocaleLowerCase();
  const { groups, names } = useMemo(() => {
    const available = (categoriesQuery.data ?? []).filter(category => !isEntertainmentService(category.id, category.treeId));
    const namesById = new Map(available.map(category => [category.id, category.name]));
    const byTree = new Map<string, ServiceGroup>();
    for (const tree of serviceTrees) byTree.set(tree.id, { ...tree, services: [] });
    const other: ServiceGroup = { id: 'other', name: 'Other services', icon: 'clipboard-list', services: [] };
    const terms = keyword ? keyword.split(/\s+/) : [];
    for (const service of available) {
      const group = byTree.get(service.treeId) ?? other;
      const parent = service.parentId ? namesById.get(service.parentId) : undefined;
      const haystack = [service.name, parent, service.description, group.name].join(' ').toLocaleLowerCase();
      if (terms.every(term => haystack.includes(term))) group.services.push(service);
    }
    const sections = [...byTree.values(), other].filter(group => group.services.length);
    for (const group of sections) group.services.sort((a, b) => a.sortOrder - b.sortOrder);
    return { groups: sections, names: namesById };
  }, [categoriesQuery.data, keyword, serviceTrees]);

  const showCatalog = !categoriesQuery.isLoading && !categoriesQuery.isError && groups.length > 0;
  const activeGroup = groups.find(group => group.id === visibleGroup) ?? groups[0];
  const selectedName = selectedCategory?.name
    ?? (selectedCategoryId === applicationCategory ? application?.categories?.[0]?.name : undefined);

  const jumpToGroup = (id: string) => {
    const offset = groupOffsets.current.get(id);
    if (offset === undefined) return;
    syncRailOnScroll.current = false;
    setVisibleGroup(id);
    serviceList.current?.scrollTo({ y: offset, animated: true });
  };

  const changeSearch = (value: string) => {
    if (!keyword && value.trim()) positionedSavedGroup.current = true;
    if (keyword === value.trim().toLocaleLowerCase()) {
      setSearch(value);
      return;
    }
    setVisibleGroup(null);
    syncRailOnScroll.current = true;
    serviceList.current?.scrollTo({ y: 0, animated: false });
    setSearch(value);
  };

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
      <View style={styles.search}>
        <SearchBar
          placeholder="Search services"
          value={search}
          onChangeText={changeSearch}
          showVoiceControls={false}
          emphasized={false}
        />
      </View>
      <View style={styles.catalog}>
        {showCatalog && !keyword && groups.length > 1 ? (
          <View style={[styles.rail, { backgroundColor: theme.colors.surfaceMuted }]}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.railContent}>
              {groups.map(group => {
                const active = group.id === activeGroup?.id;
                return (
                  <PressableScale
                    key={group.id}
                    accessibilityLabel={`Jump to ${group.name}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => jumpToGroup(group.id)}
                    style={[styles.railItem, {
                      backgroundColor: active ? theme.colors.primarySoft : 'transparent',
                      borderStartColor: active ? theme.colors.primary : 'transparent',
                    }]}
                  >
                    <AppIcon name={group.icon} size={23} color={active ? theme.colors.primaryMuted : group.accent ?? theme.colors.textSecondary} />
                    <Text style={[styles.railLabel, { color: active ? theme.colors.primaryMuted : theme.colors.textPrimary }]}>
                      {group.name}
                    </Text>
                  </PressableScale>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        <ScrollView
          ref={serviceList}
          testID="primary-service-list"
          style={styles.flex}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          scrollEventThrottle={32}
          onScrollBeginDrag={() => { syncRailOnScroll.current = true; }}
          onScroll={event => {
            if (keyword || !syncRailOnScroll.current) return;
            const top = event.nativeEvent.contentOffset.y + 16;
            let groupId = null;
            for (const group of groups) {
              if ((groupOffsets.current.get(group.id) ?? Infinity) <= top) groupId = group.id;
            }
            setVisibleGroup(groupId);
          }}
        >
          {categoriesQuery.isLoading ? (
            <Text style={{ color: theme.colors.textSecondary }}>Loading services…</Text>
          ) : categoriesQuery.isError ? (
            <View style={styles.message}>
              <Text style={{ color: theme.colors.textSecondary }}>Could not load services.</Text>
              <Button title="Try again" variant="ghost" onPress={() => void categoriesQuery.refetch()} />
            </View>
          ) : !groups.length ? (
            <Text style={{ color: theme.colors.textSecondary }}>
              {keyword ? 'No services match your search.' : 'No services are available.'}
            </Text>
          ) : groups.map(group => (
            <View
              key={group.id}
              onLayout={({ nativeEvent }) => {
                if (keyword) return;
                const { y } = nativeEvent.layout;
                groupOffsets.current.set(group.id, y);
                if (!positionedSavedGroup.current && applicationTree === group.id && !selectedCategoryExcluded) {
                  positionedSavedGroup.current = true;
                  syncRailOnScroll.current = false;
                  setVisibleGroup(group.id);
                  serviceList.current?.scrollTo({ y, animated: false });
                }
              }}
            >
              <Text accessibilityRole="header" style={[styles.groupTitle, { color: theme.colors.textPrimary }]}>
                {group.name}
              </Text>
              {group.services.map(service => {
                const active = selectedCategoryId === service.id;
                const parent = service.parentId ? names.get(service.parentId) : undefined;
                const accent = group.accent ?? theme.colors.primary;
                return (
                  <View key={service.id} style={[styles.row, { borderBottomColor: theme.colors.borderSoft }]}>
                    <PressableScale
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => {
                        setSelectedCategoryId(service.id);
                        Keyboard.dismiss();
                      }}
                      style={[styles.item, { backgroundColor: active ? theme.colors.primarySoft : 'transparent' }]}
                    >
                      <View style={[styles.categoryIcon, { backgroundColor: softFill(accent, 0.12) }]}>
                        <AppIcon name={service.icon || group.icon} size={23} color={accent} />
                      </View>
                      <View style={styles.categoryCopy}>
                        <Text style={[styles.categoryName, { color: theme.colors.textPrimary }]}>{service.name}</Text>
                        {parent ? <Text style={[styles.context, { color: theme.colors.textSecondary }]}>{parent}</Text> : null}
                      </View>
                      <View style={[styles.radio, {
                        borderColor: active ? theme.colors.primary : theme.colors.textTertiary,
                        backgroundColor: active ? theme.colors.primary : 'transparent',
                      }]}>
                        {active ? <AppIcon name="check" size={14} strokeWidth={3} color={theme.colors.textInverse} /> : null}
                      </View>
                    </PressableScale>
                  </View>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </View>
      <View style={[styles.footer, { borderTopColor: theme.colors.borderSoft, backgroundColor: theme.colors.background }]}>
        <View style={styles.selection}>
          <AppIcon
            name={selectedCategory?.icon || (selectedName ? 'check-circle' : 'clipboard-list')}
            size={22}
            color={selectedName ? theme.colors.primaryMuted : theme.colors.textSecondary}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.selectionNote, { color: selectedName ? theme.colors.textPrimary : theme.colors.textSecondary }]}
          >
            {selectedName ?? 'Select one service to continue'}
          </Text>
        </View>
        <Button
          title="Continue"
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
  search: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
  },
  catalog: { flex: 1, flexDirection: 'row' },
  rail: { width: '24%', minWidth: 80, maxWidth: 132 },
  railContent: { paddingVertical: 8, paddingEnd: 6, gap: 4 },
  railItem: {
    alignItems: 'center',
    justifyContent: 'center',
    borderStartWidth: 3,
    borderRadius: 14,
    gap: 6,
    minHeight: 70,
    paddingHorizontal: 5,
    paddingVertical: 10,
  },
  railLabel: { flexShrink: 1, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  list: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 16, gap: 18 },
  message: { gap: 12 },
  groupTitle: {
    fontSize: 21,
    fontWeight: '800',
    paddingHorizontal: 6,
    marginBottom: 6,
  },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 2 },
  item: {
    alignItems: 'center',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 7,
    paddingVertical: 8,
  },
  categoryIcon: {
    alignItems: 'center',
    borderRadius: 12,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  categoryCopy: { flex: 1, gap: 2 },
  categoryName: { fontSize: 16, fontWeight: '700' },
  context: { fontSize: 12 },
  radio: {
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1.5,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  selection: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  selectionNote: { flex: 1, fontSize: 15, fontWeight: '700' },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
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
