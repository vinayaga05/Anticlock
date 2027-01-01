import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { softFill } from '@/shared/theme/colors';

const scopes = [
  { id: 'all', label: 'All' },
  { id: 'doctors', label: 'Doctors' },
  { id: 'hospitals', label: 'Hospitals' },
] as const;

export type HealthcareScope = (typeof scopes)[number]['id'];
export type HealthcareSort = 'near' | 'rating' | 'price';
export type HealthcareFilter = 'sort' | 'specialty' | 'rating' | 'offers' | 'price';

const quickFilters: {
  id: HealthcareFilter;
  label: string;
  icon: IconName;
  dropdown?: boolean;
}[] = [
  { id: 'sort', label: 'Sort by', icon: 'arrow-down-up', dropdown: true },
  { id: 'specialty', label: 'Specialty', icon: 'stethoscope', dropdown: true },
  { id: 'rating', label: 'Top rated', icon: 'star' },
  { id: 'offers', label: 'Offers', icon: 'tag' },
  { id: 'price', label: 'Price', icon: 'indian-rupee' },
];

export const healthcareSortOptions = [
  { id: 'near', label: 'Nearest' },
  { id: 'rating', label: 'Top rated' },
  { id: 'price', label: 'Lowest price' },
];

export function HealthcareListingControls({
  query, onQueryChange, locationLabel, onLocationPress, map, onMapChange,
  scope, onScopeChange, sort, specialty, showSpecialty, offersOnly, expanded, onFilterPress,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  locationLabel: string;
  onLocationPress: () => void;
  map: boolean;
  onMapChange: (map: boolean) => void;
  scope: HealthcareScope;
  onScopeChange: (scope: HealthcareScope) => void;
  sort: HealthcareSort;
  specialty: string;
  showSpecialty: boolean;
  offersOnly: boolean;
  expanded: 'sort' | 'specialty' | null;
  onFilterPress: (filter: HealthcareFilter) => void;
}) {
  const { colors, typography } = useTheme();
  const border = colors.borderStrong;
  const action = colors.primary;
  const selected = softFill(action, 0.12);
  return (
    <View style={styles.controls}>
      <SearchBar
        placeholder="Search doctors or hospitals"
        value={query}
        onChangeText={onQueryChange}
        compact={false}
        emphasized={false}
        barStyle={{ backgroundColor: softFill(action, 0.055), borderColor: border, borderRadius: 14 }}
      />
      <View style={styles.locationRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Change location, ${locationLabel}`}
          testID="healthcare-location"
          onPress={onLocationPress}
          style={[styles.location, { backgroundColor: colors.surface, borderColor: border }]}
        >
          <AppIcon name="location" color={action} size={18} />
          <Text numberOfLines={2} style={[typography.bodySmall, styles.locationText, { color: colors.textPrimary }]}>
            {locationLabel}
          </Text>
          <AppIcon name="chevron-down" color={colors.textSecondary} size={14} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={map ? 'Show list' : 'Show map'}
          onPress={() => onMapChange(!map)}
          style={[styles.map, { backgroundColor: selected }]}
        >
          <AppIcon name={map ? 'clipboard-list' : 'map'} color={action} size={18} />
          <Text style={[typography.bodySmall, styles.label, { color: action }]}>{map ? 'List' : 'Map'}</Text>
        </Pressable>
      </View>
      <View style={[styles.segments, { borderColor: border, backgroundColor: colors.surface }]}>
        {scopes.map(item => (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: scope === item.id }}
            testID={`healthcare-scope-${item.id}`}
            onPress={() => onScopeChange(item.id)}
            style={[styles.segment, scope === item.id && { backgroundColor: selected }]}
          >
            <Text style={[typography.bodySmall, styles.label, { color: scope === item.id ? action : colors.textPrimary }]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled" testID="healthcare-quick-filters"
        contentContainerStyle={styles.filters}>
        {quickFilters.map(item => {
          if (item.id === 'specialty' && !showSpecialty) return null;
          const active = item.id === 'specialty' ? Boolean(specialty)
            : item.id === 'offers' ? offersOnly : item.id === sort;
          const color = active ? action : colors.textPrimary;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={item.dropdown ? {
                expanded: expanded === item.id,
                ...(item.id === 'specialty' ? { selected: active } : {}),
              } : { selected: active }}
              testID={`healthcare-filter-${item.id}`}
              onPress={() => onFilterPress(item.id)}
              style={[styles.filter, { borderColor: active ? action : border,
                backgroundColor: active ? selected : colors.surface }]}
            >
              <AppIcon name={item.icon} color={color} size={16} />
              <Text style={[typography.caption, styles.label, { color }]}>{item.label}</Text>
              {item.dropdown || active ? (
                <AppIcon name={item.dropdown ? 'chevron-down' : 'check'} color={color} size={14} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: { gap: 10 },
  locationRow: { flexDirection: 'row', gap: 8 },
  location: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth,
  },
  locationText: { flexShrink: 1, fontWeight: '600' },
  map: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 12 },
  label: { fontWeight: '600' },
  segments: { flexDirection: 'row', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  segment: { flex: 1, minHeight: 44, padding: 4, justifyContent: 'center', alignItems: 'center' },
  filters: { alignItems: 'center', gap: 8, paddingVertical: 1 },
  filter: {
    minHeight: 44, paddingHorizontal: 10, gap: 5, flexDirection: 'row',
    alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 11,
  },
});
