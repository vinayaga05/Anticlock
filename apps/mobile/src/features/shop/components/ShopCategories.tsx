import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { SearchBar } from '@/shared/components/SearchBar';
import { useShopCategories } from '../shopDiscovery';
import {
  categoryArt,
  categoryLabel,
  popularCategories,
  useShopColors,
} from '../shopPresentation';

interface CategoryProps {
  onFilter: (filter: string) => void;
}

export function PopularCategories({ onFilter }: CategoryProps) {
  const colors = useShopColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.rail}
    >
      {popularCategories.map(category => (
        <PressableScale
          key={category}
          accessibilityLabel={category}
          onPress={() => onFilter(category)}
          style={styles.tile}
        >
          <View
            style={[
              styles.ring,
              { borderColor: colors.accent, backgroundColor: colors.surface },
            ]}
          >
            <Image
              accessible={false}
              style={styles.art}
              source={categoryArt(category)}
            />
          </View>
          <Text style={[styles.tileLabel, { color: colors.text }]}>
            {category === 'Mobile phones' ? 'Mobiles' : category}
          </Text>
        </PressableScale>
      ))}
    </ScrollView>
  );
}

export function ShopCategoryPicker({
  filter,
  onFilter,
  close,
}: CategoryProps & {
  filter: string;
  close: () => void;
}) {
  const colors = useShopColors();
  const categories = useShopCategories();
  const [term, setTerm] = useState('');
  const available = categories.data ?? popularCategories;
  const shortcuts = popularCategories
    .filter(category => available.includes(category))
    .slice(0, 8);
  const choices = [
    '',
    'online',
    ...shortcuts,
    ...available.filter(id => !shortcuts.includes(id)),
  ].filter(item =>
    categoryLabel(item).toLowerCase().includes(term.trim().toLowerCase()),
  );
  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      animationType="slide"
      onRequestClose={close}
    >
      <SafeAreaView
        style={[styles.picker, { backgroundColor: colors.surface }]}
      >
        <View style={styles.row}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            Shop categories
          </Text>
          <IconButton
            name="close"
            accessibilityLabel="Close categories"
            variant="plain"
            onPress={close}
          />
        </View>
        <SearchBar
          placeholder="Search categories"
          emphasized={false}
          showVoiceControls={false}
          iconColor={colors.secondary}
          value={term}
          onChangeText={setTerm}
        />
        {categories.isLoading && (
          <ActivityIndicator
            accessibilityLabel="Loading categories"
            color={colors.accent}
          />
        )}
        {categories.isError && (
          <PressableScale
            onPress={() => categories.refetch()}
            style={styles.row}
          >
            <Text style={{ color: colors.link }}>
              Showing popular categories. Retry all categories
            </Text>
          </PressableScale>
        )}
        <FlatList
          data={choices}
          keyboardShouldPersistTaps="handled"
          keyExtractor={id => id || 'all-shops'}
          ListEmptyComponent={
            categories.isLoading ? null : (
              <Text style={{ color: colors.secondary }}>
                No matching categories
              </Text>
            )
          }
          renderItem={({ item }) => (
            <PressableScale
              accessibilityLabel={categoryLabel(item)}
              accessibilityState={{ selected: item === filter }}
              onPress={() => onFilter(item)}
              style={[
                styles.row,
                styles.option,
                { borderBottomColor: colors.line },
              ]}
            >
              {(!item || item === 'online' || shortcuts.includes(item)) && (
                <Image
                  accessible={false}
                  source={categoryArt(item)}
                  style={styles.thumb}
                />
              )}
              <Text style={[styles.optionLabel, { color: colors.text }]}>
                {categoryLabel(item)}
              </Text>
              {item === filter ? (
                <AppIcon name="check" color={colors.accent} />
              ) : (
                <AppIcon
                  name="chevron-right"
                  size={17}
                  color={colors.secondary}
                />
              )}
            </PressableScale>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  rail: { paddingHorizontal: 12, gap: 5 },
  tile: { width: 74, alignItems: 'center', gap: 6 },
  ring: { padding: 2, borderWidth: 2, borderRadius: 36 },
  art: { width: 58, height: 58, borderRadius: 29 },
  tileLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.25,
  },
  picker: { flex: 1, gap: 12, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  title: { flex: 1, fontWeight: '800', fontSize: 22 },
  option: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10 },
  thumb: { height: 40, width: 40, borderRadius: 12 },
  optionLabel: { flex: 1, fontSize: 16, fontWeight: '500' },
});
