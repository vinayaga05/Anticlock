import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { normalizeHashtags } from '../screens/clipComposerUtils';

const MAX_TAGS = 30;
const QUICK_TAGS = ['dailyclip', 'behindthescenes', 'weekend', 'dayinmylife', 'creative', 'howto'];
const CAPTION_TOPICS = [
  { match: /\b(walk|hike|trail|mountain|beach|sunset|outdoors)\b/i, tags: ['outdoors', 'explore'] },
  { match: /\b(travel|trip|vacation|holiday|adventure)\b/i, tags: ['travel', 'explore'] },
  { match: /\b(cook|recipe|food|dinner|lunch|breakfast|cake)\b/i, tags: ['food', 'recipes'] },
  { match: /\b(coffee|café|cafe|latte|espresso)\b/i, tags: ['coffeetime', 'cafes'] },
  { match: /\b(workout|gym|fitness|yoga|running)\b/i, tags: ['fitness', 'movement'] },
  { match: /\b(build|making|maker|craft|workbench|studio|process)\b/i, tags: ['behindthescenes', 'creative'] },
  { match: /\b(pet|dog|cat|puppy|kitten|pets)\b/i, tags: ['pets', 'petlife'] },
];

function captionTags(caption: string) {
  const explicit = [...caption.matchAll(/(?:^|[^\w#])#([a-z0-9][a-z0-9_]{0,49})(?!\w)/gi)]
    .map(match => match[1].toLowerCase());
  const topics = CAPTION_TOPICS.filter(topic => topic.match.test(caption)).flatMap(topic => topic.tags);
  return [...new Set([...explicit, ...topics])].slice(0, 4);
}

type Props = {
  value: string;
  onChangeText: (value: string) => void;
  caption: string;
};

export function ClipHashtagsEditor({ value, onChangeText, caption }: Props) {
  const { colors, mode } = useTheme();
  const [selected, setSelected] = useState(() => {
    // Keep editable draft tokens intact. The panel applies normal validation at Done.
    return [...new Set(value.trim().split(/[\s,]+/).map(tag => tag.replace(/^#/, '').toLowerCase()).filter(Boolean))];
  });
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const dark = mode === 'dark';
  const ink = dark ? '#ffdaa5' : '#783d0b';
  const filled = dark ? '#4d341f' : '#ffe3bc';
  const tint = dark ? '#302518' : '#fff3e4';
  const derived = captionTags(caption);
  const fragment = /^#?([a-z0-9_]+)$/i.exec(input.trim())?.[1].toLowerCase();
  const available = (tags: string[]) => tags.filter(tag => (
    !selected.includes(tag) && (!fragment || tag.startsWith(fragment))
  ));
  const fromCaption = available(derived);
  const quickPicks = available(QUICK_TAGS.filter(tag => !derived.includes(tag))).slice(0, 4);
  const isFull = selected.length >= MAX_TAGS;

  const update = (tags: string[], nextInput: string) => {
    setSelected(tags);
    setInput(nextInput);
    setError('');
    onChangeText([...tags.map(tag => `#${tag}`), nextInput.trim()].filter(Boolean).join(' '));
  };

  const addTypedTags = () => {
    if (!input.trim()) return;
    try {
      const next = [...new Set([...selected, ...normalizeHashtags(input)])];
      if (next.length > MAX_TAGS) {
        setError('A clip can have up to 30 hashtags.');
        return;
      }
      update(next, '');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Check your hashtags.');
    }
  };

  const chip = (tag: string, added: boolean) => (
    <PressableScale
      key={tag}
      accessibilityLabel={`${added ? 'Remove' : 'Add'} #${tag}`}
      style={[styles.chip, { backgroundColor: added ? filled : tint }]}
      onPress={() => {
        if (added) update(selected.filter(item => item !== tag), input);
        else if (!isFull) update([...selected, tag], fragment ? '' : input);
      }}>
      <AppIcon name={added ? 'close' : 'plus'} size={14} color={ink} strokeWidth={2.2} />
      <Text style={[styles.chipText, { color: ink }]} numberOfLines={1}>#{tag}</Text>
    </PressableScale>
  );

  return (
    <View style={styles.body}>
      <View style={[styles.entry, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
        <AppIcon name="hash" size={18} color={ink} />
        <TextInput
          accessibilityLabel="Hashtags"
          value={input}
          onChangeText={text => update(selected, text)}
          onSubmitEditing={addTypedTags}
          submitBehavior="submit"
          returnKeyType="done"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          editable={!isFull}
          maxLength={1559}
          placeholder={isFull ? '30 hashtags added' : 'Type a hashtag'}
          placeholderTextColor={colors.textSecondary}
          style={[styles.input, { color: colors.textPrimary }]}
        />
        {input.trim() && !isFull ? (
          <PressableScale accessibilityLabel="Add typed hashtags" onPress={addTypedTags} style={[styles.add, { backgroundColor: filled }]}>
            <AppIcon name="plus" size={20} color={ink} />
          </PressableScale>
        ) : null}
      </View>
      {error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text> : null}
      {selected.length ? <View style={styles.chips}>{selected.map(tag => chip(tag, true))}</View> : null}
      {!isFull && fromCaption.length ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>From your caption</Text>
          <View style={styles.chips}>{fromCaption.map(tag => chip(tag, false))}</View>
        </View>
      ) : null}
      {!isFull && quickPicks.length ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Quick picks</Text>
          <View style={styles.chips}>{quickPicks.map(tag => chip(tag, false))}</View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 13 },
  entry: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 13,
    paddingRight: 4,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, minWidth: 0, minHeight: 52, fontSize: 16, paddingVertical: 10 },
  add: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 13 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 13, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minHeight: 44,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 13,
  },
  chipText: { flexShrink: 1, fontSize: 14, fontWeight: '700' },
});
