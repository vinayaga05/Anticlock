import React, { useRef, useState } from 'react';
import { Keyboard, Modal, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { reversePlace } from '@/features/provider-onboarding/utils/placeSearch';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { IconButton } from '@/shared/components/IconButton';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { SearchBar } from '@/shared/components/SearchBar';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import type { ProfileRef } from '@/shared/api/profileFollows';
import {
  shopAreaLabel,
  useShopLocalities,
  useShopSearch,
  type ShopArea,
} from '../shopDiscovery';

const DISTRICTS = [
  'Ariyalur', 'Chengalpattu', 'Chennai', 'Coimbatore', 'Cuddalore',
  'Dharmapuri', 'Dindigul', 'Erode', 'Kallakurichi', 'Kancheepuram',
  'Kanniyakumari', 'Karur', 'Krishnagiri', 'Madurai', 'Mayiladuthurai',
  'Nagapattinam', 'Namakkal', 'Perambalur', 'Pudukkottai', 'Ramanathapuram',
  'Ranipet', 'Salem', 'Sivaganga', 'Tenkasi', 'Thanjavur', 'Theni',
  'The Nilgiris', 'Thoothukudi', 'Tiruchirappalli', 'Tirunelveli',
  'Tirupathur', 'Tiruppur', 'Tiruvallur', 'Tiruvannamalai', 'Tiruvarur',
  'Vellore', 'Viluppuram', 'Virudhunagar', 'Pondicherry',
];

export function ShopLocationPicker({
  current,
  viewer,
  onSelect,
  onClose,
}: {
  current: ShopArea;
  viewer?: ProfileRef;
  onSelect: (area: ShopArea) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [term, setTerm] = useState('');
  const [usingGps, setUsingGps] = useState(false);
  const [notice, setNotice] = useState('');
  const operation = useRef(0);
  const localitiesQuery = useShopLocalities(useShopSearch(term), viewer, true);
  const localities = localitiesQuery.data?.localities ?? [];
  const districts = DISTRICTS.filter(name =>
    name.toLowerCase().includes(term.trim().toLowerCase()),
  );
  const select = (area: ShopArea) => {
    ++operation.current;
    Keyboard.dismiss();
    onSelect(area);
  };
  const close = () => {
    ++operation.current;
    onClose();
  };
  const useLocation = async () => {
    const request = ++operation.current;
    Keyboard.dismiss();
    setNotice('');
    setUsingGps(true);
    try {
      const point = await readCurrentPosition();
      if (operation.current !== request) return;
      const place = await reversePlace(point).catch(() => null);
      if (operation.current === request)
        select({ ...point, city: place?.city, area: place?.area });
    } catch {
      if (operation.current === request)
        setNotice(
          'Current location is unavailable. You can choose a town or locality below.',
        );
    } finally {
      if (operation.current === request) setUsingGps(false);
    }
  };
  const row = (label: string, onPress: () => void, key = label) => (
    <PressableScale
      key={key}
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.row, { borderBottomColor: theme.colors.borderSoft }]}
    >
      <AppIcon name="map-pin" size={19} color={theme.colors.primary} />
      <Text
        style={[
          theme.typography.body,
          styles.fill,
          { color: theme.colors.textPrimary },
        ]}
      >
        {label}
      </Text>
      <AppIcon
        name="chevron-right"
        size={17}
        color={theme.colors.textSecondary}
      />
    </PressableScale>
  );

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
    >
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.screen, { backgroundColor: theme.colors.background }]}
      >
        <KeyboardAwareScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <View style={styles.heading}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                styles.fill,
                { color: theme.colors.textPrimary },
              ]}
            >
              Shop location
            </Text>
            <IconButton
              name="close"
              variant="plain"
              accessibilityLabel="Close location picker"
              onPress={close}
            />
          </View>
          <Button
            title="Use my location"
            icon="location"
            onPress={() => void useLocation()}
            loading={usingGps}
          />
          {notice ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.error },
              ]}
            >
              {notice}
            </Text>
          ) : null}
          <SearchBar
            placeholder="Search a town or locality"
            value={term}
            onChangeText={text => setTerm(text.slice(0, 100))}
            showVoiceControls={false}
            emphasized={false}
          />
          {current.latitude == null && (current.city || current.area)
            ? row('Browse all areas', () => select({}))
            : null}
          {current.latitude != null
            ? row('Stop using my location', () => select({}))
            : null}
          {districts.map(name => row(name, () => select({ city: name, district: name }), `district:${name}`))}
          {localities.filter(item => !districts.some(name =>
            !item.area && name.toLowerCase() === item.city?.toLowerCase(),
          )).map(item =>
            row(
              shopAreaLabel({ city: item.city, area: item.area ?? undefined }),
              () =>
                select({
                  city: item.city ?? undefined,
                  area: item.area ?? undefined,
                }),
              `${item.city}:${item.area}`,
            ),
          )}
          {term.trim() &&
          !districts.some(name => name.toLowerCase() === term.trim().toLowerCase()) &&
          !localities.some(item =>
            [item.area, item.city].some(
              value => value?.toLowerCase() === term.trim().toLowerCase(),
            ),
          )
            ? row(`Use “${term.trim()}”`, () => select({ area: term.trim() }))
            : null}
          {localitiesQuery.isError ? (
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              Location suggestions are unavailable. You can enter a town or
              locality manually.
            </Text>
          ) : null}
        </KeyboardAwareScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12 },
  heading: { flexDirection: 'row', alignItems: 'center' },
  fill: { flex: 1 },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 48,
    paddingVertical: 10,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
