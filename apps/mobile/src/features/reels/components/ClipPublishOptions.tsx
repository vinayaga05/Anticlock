import React, { useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { ClipSettings } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import type { ProfileSearchItem } from '@/shared/api/profileSearch';
import type { ProfileRef } from '@/shared/api/profileFollows';
import type { PostVisibility } from '@/shared/data/flash/types';
import { normalizeHashtags } from '../screens/clipComposerUtils';
import { ClipComposerPanel, ClipSuggestionGroup } from './ClipComposerPanel';
import { ClipHashtagsEditor } from './ClipHashtagsEditor';
import { ClipLocationPicker, type ClipLocation } from './ClipLocationPicker';
import { ClipPeoplePicker } from './ClipPeoplePicker';

export type { ClipLocation } from './ClipLocationPicker';

export const CLIP_AUDIENCES = [
  { id: 'public', label: 'Public', icon: 'globe', detail: 'Anyone on Knock' },
  { id: 'followers', label: 'Followers', icon: 'users', detail: 'People who follow your profile' },
  { id: 'only_me', label: 'Only me', icon: 'lock', detail: 'Visible only to you' },
] as const satisfies readonly { id: PostVisibility; label: string; icon: IconName; detail: string }[];

const TITLES = {
  hashtags: 'Hashtags',
  people: 'Tag people',
  location: 'Add location',
  audience: 'Audience',
  extras: 'Clip options',
  link: 'Add link',
  prompt: 'Discussion prompt',
  poll: 'Add a poll',
  more: 'More options',
};

export type ClipOption = keyof typeof TITLES;
type Extra = 'link' | 'prompt' | 'poll' | 'more';

const POLL_STARTERS = [
  { question: 'Which would you pick?', options: ['First one', 'Second one'] },
  { question: 'Should I make a part two?', options: ['Yes', 'Maybe later'] },
];
const PROMPT_STARTERS = ['What would you do here?', 'What stood out to you?', 'What should I try next?'];

export function ClipComposerButton(props: React.ComponentProps<typeof Button>) {
  const theme = useTheme();
  const foreground =
    props.variant === 'secondary' && theme.mode === 'dark'
      ? theme.colors.textPrimary
      : props.variant === 'primary' || !props.variant
      ? palette.white
      : undefined;
  return <Button {...props} foregroundColor={props.foregroundColor ?? foreground} />;
}

const rowTints: Partial<Record<IconName, readonly [string, string]>> = {
  'chart-columns': ['#fae1ef', '#4a2d41'],
  'message-circle': ['#ffead8', '#493325'],
  globe: ['#dcebff', '#273b54'],
  users: ['#e9dffc', '#3b2f50'],
  settings: ['#e6ebf2', '#303b46'],
  lock: ['#e6ebf2', '#303b46'],
  image: ['#dcf3e7', '#224236'],
  video: ['#dcf3e7', '#224236'],
};

export function ClipOptionRow({
  icon, label, value, description, onPress, disabled, selected,
}: {
  icon: IconName;
  label: string;
  value?: string;
  description?: string;
  onPress(): void;
  disabled?: boolean;
  selected?: boolean;
}) {
  const { colors, mode } = useTheme();
  const fill = rowTints[icon]?.[mode === 'dark' ? 1 : 0] ?? colors.primarySoft;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityState={{ selected, disabled }}
      style={[styles.row, { backgroundColor: selected ? fill : colors.surfaceMuted }]}>
      <View style={[styles.optionIcon, { backgroundColor: fill }]}>
        <AppIcon name={icon} size={17} color={colors.textPrimary} />
      </View>
      <View style={styles.fill}>
        <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{label}</Text>
        {description ? <Text style={[styles.detail, { color: colors.textSecondary }]}>{description}</Text> : null}
      </View>
      {value ? <Text numberOfLines={2} style={[styles.rowValue, { color: colors.textSecondary }]}>{value}</Text> : null}
      {selected !== undefined ? (
        selected ? <AppIcon name="check" size={18} color={colors.textPrimary} /> : null
      ) : (
        <AppIcon name="chevron-right" size={16} color={colors.textSecondary} />
      )}
    </PressableScale>
  );
}

type Props = {
  option: ClipOption;
  onClose(): void;
  viewer: ProfileRef | null;
  selectedIds: string[];
  taggedNames: Record<string, string>;
  onTag(person: Pick<ProfileSearchItem, 'id' | 'displayName'>): void;
  caption: string;
  hashtags: string;
  onHashtags(value: string): void;
  location: ClipLocation | null;
  onLocation(value: ClipLocation | null): void;
  audience: PostVisibility;
  onAudience(value: PostVisibility): void;
  settings: ClipSettings;
  onSettings(value: ClipSettings): void;
};

function initialText(option: ClipOption, props: Props) {
  switch (option) {
    case 'hashtags': return props.hashtags;
    case 'link': return props.settings.linkUrl ?? '';
    case 'prompt': return props.settings.prompt ?? '';
    case 'poll': return props.settings.poll?.question ?? '';
    default: return '';
  }
}

export function ClipPublishOptions(props: Props) {
  const { settings, onSettings, onClose } = props;
  const { colors, typography, mode } = useTheme();
  const [extra, setExtra] = useState<Extra | null>(null);
  const option = extra ?? props.option;
  const [text, setText] = useState(() => initialText(props.option, props));
  const [choices, setChoices] = useState(settings.poll?.options ?? ['', '']);
  const [error, setError] = useState('');

  const changeText = (value: string) => {
    setText(value);
    setError('');
  };

  const openExtra = (value: Extra) => {
    setExtra(value);
    changeText(initialText(value, props));
    setChoices(settings.poll?.options ?? ['', '']);
  };

  const goBack = () => {
    setExtra(null);
    setError('');
  };

  if (option === 'location') {
    return <ClipLocationPicker
      viewer={props.viewer}
      location={props.location}
      onLocation={props.onLocation}
      onClose={onClose}
    />;
  }

  const field = (
    label: string,
    value: string,
    onChangeText: (value: string) => void,
    maxLength: number,
    placeholder = label,
  ) => (
    <TextInput
      accessibilityLabel={label}
      value={value}
      onChangeText={onChangeText}
      maxLength={maxLength}
      placeholder={placeholder}
      placeholderTextColor={colors.textSecondary}
      autoCapitalize={option === 'link' ? 'none' : 'sentences'}
      autoCorrect={option !== 'link'}
      keyboardType={option === 'link' ? 'url' : 'default'}
      style={[typography.body, styles.field, {
        color: colors.textPrimary,
        backgroundColor: colors.surfaceMuted,
        borderColor: colors.border,
      }]}
    />
  );

  const done = () => {
    const value = text.trim();
    if (option === 'hashtags') {
      try {
        props.onHashtags(normalizeHashtags(value).map(tag => `#${tag}`).join(' '));
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Check your hashtags.');
        return;
      }
    } else if (option === 'link') {
      if (value) {
        try {
          const url = new URL(value);
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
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
      if (!value && !options.length) {
        onSettings({ ...settings, poll: undefined });
      } else if (!value || options.length < 2 || new Set(options.map(choice => choice.toLowerCase())).size !== options.length) {
        setError('Add a question and at least two different answers.');
        return;
      } else {
        onSettings({ ...settings, poll: { question: value, options } });
      }
    }
    onClose();
  };

  const toggle = (
    key: 'aiLabel' | 'hideLikeCount' | 'hideShareCount' | 'commentsDisabled',
    label: string,
    description: string,
  ) => (
    <View style={[styles.switchRow, { backgroundColor: colors.surfaceMuted }]}>
      <View style={styles.fill}>
        <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{label}</Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={Boolean(settings[key])}
        onValueChange={value => onSettings({ ...settings, [key]: value })}
      />
    </View>
  );

  let body: React.ReactNode;
  switch (option) {
    case 'people':
      body = <ClipPeoplePicker viewer={props.viewer} selectedIds={props.selectedIds}
        taggedNames={props.taggedNames} onTag={props.onTag} />;
      break;
    case 'hashtags':
      body = <ClipHashtagsEditor value={text} onChangeText={changeText} caption={props.caption} />;
      break;
    case 'audience':
      body = CLIP_AUDIENCES.map(item => (
        <ClipOptionRow key={item.id} icon={item.icon} label={item.label} description={item.detail}
          selected={props.audience === item.id} onPress={() => {
            props.onAudience(item.id);
            onClose();
          }} />
      ));
      break;
    case 'extras':
      body = <>
        <ClipOptionRow icon="chart-columns" label="Poll" value={settings.poll?.question}
          description="Let viewers vote" onPress={() => openExtra('poll')} />
        <ClipOptionRow icon="message-circle" label="Prompt" value={settings.prompt}
          description="Start a conversation" onPress={() => openExtra('prompt')} />
        <ClipOptionRow icon="globe" label="Add link" value={settings.linkUrl}
          description="Share a website" onPress={() => openExtra('link')} />
        <ClipOptionRow icon="settings" label="More options"
          description="Comments, counts and labels" onPress={() => openExtra('more')} />
      </>;
      break;
    case 'more':
      body = <>
        {toggle('aiLabel', 'Label AI content', 'Show an AI label on this clip.')}
        {toggle('hideLikeCount', 'Hide like count', 'Only people who manage this clip can see the total.')}
        {toggle('hideShareCount', 'Hide share count', 'Only people who manage this clip can see the total.')}
        {toggle('commentsDisabled', 'Turn off commenting', 'Viewers can’t add new comments.')}
      </>;
      break;
    case 'poll':
      body = <>
        {field('Poll question', text, changeText, 180)}
        {choices.map((choice, index) => (
          <React.Fragment key={index}>
            {field(`Answer ${index + 1}`, choice, value => {
              setError('');
              setChoices(current => current.map((entry, i) => i === index ? value : entry));
            }, 80)}
          </React.Fragment>
        ))}
        {choices.length < 4 ? <PressableScale accessibilityLabel="Add answer" style={styles.inlineAction}
          onPress={() => setChoices(current => [...current, ''])}>
          <AppIcon name="plus" size={17} color={colors.textPrimary} />
          <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>Add answer</Text>
        </PressableScale> : null}
        {!text.trim() && choices.every(choice => !choice.trim()) ? (
          <ClipSuggestionGroup title="Poll starters" items={POLL_STARTERS} label={item => item.question}
            onChoose={item => {
              changeText(item.question);
              setChoices([...item.options]);
            }} />
        ) : null}
        {settings.poll ? <PressableScale accessibilityLabel="Remove poll" style={styles.inlineAction} onPress={() => {
          onSettings({ ...settings, poll: undefined });
          onClose();
        }}>
          <Text style={[styles.rowTitle, { color: colors.error }]}>Remove poll</Text>
        </PressableScale> : null}
      </>;
      break;
    case 'prompt':
      body = <>
        {field('Discussion prompt', text, changeText, 180, 'Ask viewers a question')}
        {!text.trim() ? <ClipSuggestionGroup title="Conversation starters" items={PROMPT_STARTERS}
          label={item => item} onChoose={changeText} /> : null}
      </>;
      break;
    case 'link':
      body = field('Add link', text, changeText, 2048, 'https://');
      break;
  }

  return (
    <ClipComposerPanel title={TITLES[option]} variant={option} onClose={onClose}
      onBack={extra ? goBack : undefined} done={option === 'audience' || option === 'extras' ? undefined : done}>
      {body}
      {error ? (
        <Text accessibilityRole="alert" style={[typography.bodySmall, { color: mode === 'dark' ? '#ffadbd' : colors.error }]}>
          {error}
        </Text>
      ) : null}
    </ClipComposerPanel>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 54, gap: 10, padding: 8, paddingRight: 12, borderRadius: 16 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  rowValue: { maxWidth: '33%', textAlign: 'right', fontSize: 12 },
  detail: { fontSize: 12, marginTop: 3 },
  optionIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  field: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 12 },
  inlineAction: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6 },
});
