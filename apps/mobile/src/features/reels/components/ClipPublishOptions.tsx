import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ClipSettings } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import {
  useProfileSearch,
  type ProfileSearchItem,
} from '@/shared/api/profileSearch';
import type { ProfileRef } from '@/shared/api/profileFollows';
import type { PostVisibility } from '@/shared/data/flash/types';
import {
  searchPlaces,
  type BusinessPlace,
} from '@/features/provider-onboarding/utils/placeSearch';
import { normalizeHashtags } from '../screens/clipComposerUtils';

export const CLIP_AUDIENCES: { id: PostVisibility; label: string }[] = [
  { id: 'public', label: 'Public' },
  { id: 'followers', label: 'Followers' },
  { id: 'only_me', label: 'Only me' },
];

export type ClipLocation = {
  name: string;
  latitude?: number;
  longitude?: number;
};
export type ClipOption =
  | 'hashtags'
  | 'people'
  | 'location'
  | 'audience'
  | 'link'
  | 'prompt'
  | 'poll'
  | 'more';

const TITLES: Record<ClipOption, string> = {
  hashtags: 'Hashtags',
  people: 'Tag people',
  location: 'Add location',
  audience: 'Audience',
  link: 'Add link',
  prompt: 'Discussion prompt',
  poll: 'Add a poll',
  more: 'More options',
};

export function ClipComposerButton(props: React.ComponentProps<typeof Button>) {
  const theme = useTheme();
  const foreground =
    props.variant === 'secondary' && theme.mode === 'dark'
      ? theme.colors.textPrimary
      : props.variant === 'primary' || !props.variant
      ? palette.white
      : undefined;
  return <Button {...props} foregroundColor={foreground} />;
}

export function ClipOptionRow({
  icon,
  label,
  value,
  onPress,
  disabled,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress(): void;
  disabled?: boolean;
}) {
  const { colors, typography, mode } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      style={styles.row}
    >
      <View
        style={[styles.optionIcon, { backgroundColor: colors.primarySoft }]}
      >
        <AppIcon
          name={icon}
          size={19}
          color={mode === 'dark' ? colors.textPrimary : colors.primary}
        />
      </View>
      <Text
        style={[
          typography.bodyBold,
          styles.fill,
          { color: colors.textPrimary },
        ]}
      >
        {label}
      </Text>
      {value ? (
        <Text
          numberOfLines={2}
          style={[
            typography.caption,
            styles.rowValue,
            { color: colors.textSecondary },
          ]}
        >
          {value}
        </Text>
      ) : null}
      <AppIcon name="chevron-right" size={18} color={colors.textSecondary} />
    </PressableScale>
  );
}

export function ClipComposerPanel({
  title,
  onClose,
  footer,
  children,
}: React.PropsWithChildren<{
  title: string;
  onClose(): void;
  footer?: React.ReactNode;
}>) {
  const { colors, typography } = useTheme();
  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.fill, { backgroundColor: colors.background }]}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.fill}
        >
          <View style={[styles.panelBar, { borderColor: colors.border }]}>
            <Button
              icon="back"
              variant="icon"
              accessibilityLabel="Back to clip"
              onPress={onClose}
            />
            <Text
              accessibilityRole="header"
              style={[
                typography.section,
                styles.fill,
                { color: colors.textPrimary },
              ]}
            >
              {title}
            </Text>
          </View>
          <KeyboardAwareScrollView contentContainerStyle={styles.panelBody}>
            {children}
          </KeyboardAwareScrollView>
          {footer ? (
            <View style={[styles.panelFooter, { borderColor: colors.border }]}>
              {footer}
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

type Props = {
  option: ClipOption;
  onClose(): void;
  viewer: ProfileRef | null;
  selectedIds: string[];
  taggedNames: Record<string, string>;
  onTag(person: Pick<ProfileSearchItem, 'id' | 'displayName'>): void;
  hashtags: string;
  onHashtags(value: string): void;
  location: ClipLocation | null;
  onLocation(value: ClipLocation | null): void;
  audience: PostVisibility;
  onAudience(value: PostVisibility): void;
  settings: ClipSettings;
  onSettings(value: ClipSettings): void;
};

export function ClipPublishOptions(props: Props) {
  const { option, settings, onSettings, onClose } = props;
  const { colors, typography, mode } = useTheme();
  const accent = mode === 'dark' ? colors.textPrimary : colors.primary;
  const [text, setText] = useState(() => {
    const values: Partial<Record<ClipOption, string>> = {
      hashtags: props.hashtags,
      location: props.location?.name,
      link: settings.linkUrl,
      prompt: settings.prompt,
      poll: settings.poll?.question,
    };
    return values[option] ?? '';
  });
  const [choices, setChoices] = useState<string[]>(
    settings.poll?.options ?? ['', ''],
  );
  const [error, setError] = useState('');
  const [places, setPlaces] = useState<BusinessPlace[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [searchedPlaces, setSearchedPlaces] = useState(false);
  const placeSearchId = useRef(0);
  useEffect(
    () => () => {
      placeSearchId.current += 1;
    },
    [],
  );
  const profiles = useProfileSearch(text, props.viewer, option === 'people');
  const personalProfiles = (profiles.data?.items ?? []).filter(
    profile => profile.type === 'personal',
  );

  const changeText = (value: string) => {
    setText(value);
    setError('');
    placeSearchId.current += 1;
    setPlaces([]);
    setSearchedPlaces(false);
    setSearchingPlaces(false);
  };

  const findPlaces = async () => {
    const requestId = ++placeSearchId.current;
    setSearchingPlaces(true);
    setError('');
    try {
      const matches = await searchPlaces(text);
      if (requestId !== placeSearchId.current) return;
      setPlaces(matches.filter(place => place.address.trim()));
      setSearchedPlaces(true);
    } catch {
      if (requestId === placeSearchId.current)
        setError(
          'Location search is unavailable. You can still use the name you entered.',
        );
    } finally {
      if (requestId === placeSearchId.current) setSearchingPlaces(false);
    }
  };

  const field = (
    label: string,
    value: string,
    onChangeText: (value: string) => void,
    maxLength: number,
    placeholder?: string,
  ) => (
    <TextInput
      accessibilityLabel={label}
      value={value}
      onChangeText={onChangeText}
      maxLength={maxLength}
      placeholder={placeholder ?? label}
      placeholderTextColor={colors.textSecondary}
      autoCapitalize={
        option === 'link' || option === 'hashtags' ? 'none' : 'sentences'
      }
      keyboardType={option === 'link' ? 'url' : 'default'}
      style={[
        typography.body,
        styles.field,
        {
          color: colors.textPrimary,
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    />
  );

  const done = () => {
    const value = text.trim();
    if (option === 'hashtags') {
      try {
        props.onHashtags(
          normalizeHashtags(value)
            .map(tag => `#${tag}`)
            .join(' '),
        );
      } catch (failure) {
        setError(
          failure instanceof Error
            ? failure.message
            : 'Check the hashtags and try again.',
        );
        return;
      }
    } else if (option === 'location') {
      const current = props.location;
      props.onLocation(
        value ? (current?.name === value ? current : { name: value }) : null,
      );
    } else if (option === 'link') {
      if (value) {
        try {
          const url = new URL(value);
          if (url.protocol !== 'https:' || url.username || url.password)
            throw new Error();
        } catch {
          setError('Enter a valid HTTPS link.');
          return;
        }
      }
      onSettings({ ...settings, linkUrl: value || undefined });
    } else if (option === 'prompt') {
      onSettings({ ...settings, prompt: value || undefined });
    } else if (option === 'poll') {
      const options = choices.map(choice => choice.trim()).filter(Boolean);
      if (value || options.length) {
        if (
          !value ||
          options.length < 2 ||
          new Set(options.map(choice => choice.toLowerCase())).size !==
            options.length
        ) {
          setError('Add a question and at least two different answers.');
          return;
        }
        onSettings({ ...settings, poll: { question: value, options } });
      } else {
        onSettings({ ...settings, poll: undefined });
      }
    }
    onClose();
  };

  const toggle = (
    key: 'aiLabel' | 'hideLikeCount' | 'hideShareCount' | 'commentsDisabled',
    label: string,
    description: string,
  ) => (
    <View style={[styles.switchRow, { borderColor: colors.border }]}>
      <View style={styles.fill}>
        <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
          {label}
        </Text>
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
          {description}
        </Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={Boolean(settings[key])}
        onValueChange={value => onSettings({ ...settings, [key]: value })}
      />
    </View>
  );

  const hint = (message: string) => (
    <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
      {message}
    </Text>
  );
  const centeredActivity = <ActivityIndicator color={accent} />;
  let body: React.ReactNode;
  if (option === 'people') {
    body = (
      <>
        {field(
          'Search people',
          text,
          changeText,
          80,
          'Search by name or username',
        )}
        {props.selectedIds.length ? (
          <View style={styles.chips}>
            {props.selectedIds.map((id, index) => (
              <PressableScale
                key={id}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${
                  props.taggedNames[id] ?? `tag ${index + 1}`
                }`}
                style={[styles.chip, { backgroundColor: colors.primarySoft }]}
                onPress={() =>
                  props.onTag({ id, displayName: props.taggedNames[id] ?? '' })
                }
              >
                <Text style={[typography.caption, { color: accent }]}>
                  {props.taggedNames[id] ?? `Tag ${index + 1}`}
                </Text>
                <AppIcon name="close" size={14} color={accent} />
              </PressableScale>
            ))}
          </View>
        ) : null}
        {profiles.isLoading ? (
          centeredActivity
        ) : profiles.isError ? (
          <ClipComposerButton
            title="Retry search"
            variant="secondary"
            onPress={() => {
              void profiles.refetch();
            }}
          />
        ) : text.trim() && !personalProfiles.length ? (
          hint('No people found.')
        ) : null}
        {personalProfiles.map(person => {
          const checked = props.selectedIds.includes(person.id);
          return (
            <PressableScale
              key={person.id}
              accessibilityRole="checkbox"
              accessibilityLabel={person.displayName}
              accessibilityState={{
                checked,
                disabled: !checked && props.selectedIds.length >= 20,
              }}
              disabled={!checked && props.selectedIds.length >= 20}
              style={styles.row}
              onPress={() => props.onTag(person)}
            >
              <ProfileAvatar
                name={person.displayName}
                uri={person.avatarUrl}
                size={38}
              />
              <View style={styles.fill}>
                <Text
                  style={[typography.bodyBold, { color: colors.textPrimary }]}
                >
                  {person.displayName}
                </Text>
                {person.handle ? hint(`@${person.handle}`) : null}
              </View>
              {checked ? (
                <AppIcon name="check" size={21} color={accent} />
              ) : null}
            </PressableScale>
          );
        })}
      </>
    );
  } else if (option === 'location') {
    body = (
      <>
        {field('Location name', text, changeText, 160)}
        <ClipComposerButton
          title="Find places"
          variant="secondary"
          disabled={text.trim().length < 3}
          loading={searchingPlaces}
          onPress={() => {
            void findPlaces();
          }}
        />
        {places.map(place => (
          <ClipOptionRow
            key={`${place.latitude}:${place.longitude}`}
            icon="map-pin"
            label={place.address}
            onPress={() => {
              props.onLocation({
                name: place.address.slice(0, 160),
                latitude: place.latitude,
                longitude: place.longitude,
              });
              onClose();
            }}
          />
        ))}
        {searchedPlaces && places.length === 0
          ? hint('No matching places. You can use the name you entered.')
          : null}
        {props.location ? (
          <ClipComposerButton
            title="Remove location"
            variant="secondary"
            onPress={() => {
              props.onLocation(null);
              onClose();
            }}
          />
        ) : null}
      </>
    );
  } else if (option === 'audience') {
    body = CLIP_AUDIENCES.map(audience => (
      <PressableScale
        key={audience.id}
        accessibilityRole="radio"
        accessibilityState={{ checked: props.audience === audience.id }}
        accessibilityLabel={audience.label}
        style={styles.row}
        onPress={() => {
          props.onAudience(audience.id);
          onClose();
        }}
      >
        <Text
          style={[
            typography.bodyBold,
            styles.fill,
            { color: colors.textPrimary },
          ]}
        >
          {audience.label}
        </Text>
        {props.audience === audience.id ? (
          <AppIcon name="check" size={21} color={accent} />
        ) : null}
      </PressableScale>
    ));
  } else if (option === 'more') {
    body = (
      <>
        <View style={[styles.switchRow, { borderColor: colors.border }]}>
          <View style={styles.fill}>
            <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
              Original quality
            </Text>
            {hint('Clips upload at original quality by default.')}
          </View>
          <AppIcon name="circle-check" size={22} color={accent} />
        </View>
        {toggle(
          'aiLabel',
          'Label AI content',
          'Viewers will see an AI label on this Clip.',
        )}
        {toggle(
          'hideLikeCount',
          'Hide like count',
          'Only people who manage this Clip can see the total.',
        )}
        {toggle(
          'hideShareCount',
          'Hide share count',
          'Only people who manage this Clip can see the total.',
        )}
        {toggle(
          'commentsDisabled',
          'Turn off commenting',
          'Viewers can’t add new comments.',
        )}
      </>
    );
  } else if (option === 'poll') {
    body = (
      <>
        {field('Poll question', text, changeText, 180)}
        {choices.map((choice, index) => (
          <React.Fragment key={index}>
            {field(
              `Answer ${index + 1}`,
              choice,
              value => {
                setError('');
                setChoices(current =>
                  current.map((entry, i) => (i === index ? value : entry)),
                );
              },
              80,
            )}
          </React.Fragment>
        ))}
        {choices.length < 4 ? (
          <ClipComposerButton
            title="Add answer"
            variant="secondary"
            onPress={() => setChoices(current => [...current, ''])}
          />
        ) : null}
        {settings.poll ? (
          <ClipComposerButton
            title="Remove poll"
            variant="secondary"
            onPress={() => {
              onSettings({ ...settings, poll: undefined });
              onClose();
            }}
          />
        ) : null}
      </>
    );
  } else {
    const placeholder =
      option === 'hashtags'
        ? '#example'
        : option === 'link'
        ? 'https://example.com'
        : 'Ask viewers a question';
    body = field(
      TITLES[option],
      text,
      changeText,
      option === 'link' ? 2048 : option === 'prompt' ? 180 : 1530,
      placeholder,
    );
  }

  return (
    <ClipComposerPanel
      title={TITLES[option]}
      onClose={onClose}
      footer={
        option !== 'audience' ? (
          <ClipComposerButton
            title={
              option === 'location' && text.trim()
                ? 'Use this location'
                : 'Done'
            }
            onPress={done}
          />
        ) : undefined
      }
    >
      {body}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[typography.bodySmall, { color: colors.error }]}
        >
          {error}
        </Text>
      ) : null}
    </ClipComposerPanel>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    gap: 10,
    paddingVertical: 7,
  },
  rowValue: { maxWidth: '35%', textAlign: 'right' },
  optionIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  panelBody: {
    padding: 20,
    gap: 12,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  panelFooter: {
    padding: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  field: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    minHeight: 44,
    borderRadius: 14,
  },
});
