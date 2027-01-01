import React, { useRef, useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { CHAT_POLL_MAX_OPTIONS, CHAT_POLL_OPTION_MAX_LENGTH, chatRichPayloadSchema, type ChatPoll } from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { GroupButton, GroupError } from './GroupChatUI';

export function ChatPollPicker({
  onSelect,
}: {
  onSelect: (poll: ChatPoll) => void;
}) {
  const theme = useTheme();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const nextId = useRef(2);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState([
    { id: 0, value: '' },
    { id: 1, value: '' },
  ]);
  const [multiple, setMultiple] = useState(false);
  const [error, setError] = useState('');
  const fieldStyle = [
    theme.typography.body,
    styles.input,
    {
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: theme.radius.md,
      color: theme.colors.textPrimary,
    },
  ];
  const sectionStyle = [
    theme.typography.bodyBold,
    { color: theme.colors.textPrimary },
  ];

  const proceed = () => {
    const result = chatRichPayloadSchema.safeParse({
      kind: 'poll',
      question,
      options: options.map(option => option.value),
      multiple,
    });
    if (result.success && result.data.kind === 'poll') onSelect(result.data);
    else if (!result.success)
      setError(
        result.error.issues.at(-1)?.message ??
          'Enter a question and at least two answers.',
      );
  };
  return (
    <>
      <View style={styles.section}>
        <Text style={sectionStyle}>Question</Text>
        <TextInput
          accessibilityLabel="Question"
          placeholder="Ask a question"
          placeholderTextColor={theme.colors.textSecondary}
          value={question}
          maxLength={200}
          multiline
          onChangeText={text => {
            setQuestion(text);
            setError('');
          }}
          style={[fieldStyle, styles.question]}
        />
      </View>
      <View style={styles.section}>
        <Text style={sectionStyle}>Options</Text>
        {options.map(({ id, value }, index) => (
          <View key={id} style={styles.optionRow}>
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[
                theme.typography.bodySmall,
                styles.optionNumber,
                { backgroundColor: theme.colors.primarySoft, color: accent },
              ]}
            >
              {index + 1}
            </Text>
            <TextInput
              accessibilityLabel={`Option ${index + 1}`}
              placeholder={`Option ${index + 1}`}
              placeholderTextColor={theme.colors.textSecondary}
              value={value}
              maxLength={CHAT_POLL_OPTION_MAX_LENGTH}
              onChangeText={text => {
                setOptions(values =>
                  values.map(item =>
                    item.id === id ? { id, value: text } : item,
                  ),
                );
                setError('');
              }}
              style={fieldStyle}
            />
            {options.length > 2 ? (
              <IconButton
                name="x"
                accessibilityLabel={`Remove option ${index + 1}`}
                onPress={() => {
                  setOptions(values => values.filter(item => item.id !== id));
                  setError('');
                }}
                variant="plain"
                color={theme.colors.textSecondary}
              />
            ) : null}
          </View>
        ))}
        {options.length < CHAT_POLL_MAX_OPTIONS ? (
          <PressableScale
            style={styles.addOption}
            onPress={() => {
              const id = nextId.current++;
              setOptions(values => [...values, { id, value: '' }]);
            }}
          >
            <AppIcon name="circle-plus" size={19} color={accent} />
            <Text style={[theme.typography.bodyBold, { color: accent }]}>
              Add option
            </Text>
          </PressableScale>
        ) : null}
      </View>
      <View
        style={[styles.settings, { borderColor: theme.colors.borderStrong }]}
      >
        <Text style={[sectionStyle, styles.grow]}>Allow multiple answers</Text>
        <Switch
          accessibilityLabel="Allow multiple answers"
          value={multiple}
          onValueChange={setMultiple}
          trackColor={{ true: theme.colors.primary }}
        />
      </View>
      {error ? <GroupError message={error} /> : null}
      <GroupButton
        title="Add poll"
        variant="primary"
        disabled={
          !question.trim() || options.some(option => !option.value.trim())
        }
        onPress={proceed}
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: 7 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionNumber: {
    width: 27,
    lineHeight: 27,
    textAlign: 'center',
    borderRadius: 7,
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    minHeight: 46,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  question: { minHeight: 60, textAlignVertical: 'top' },
  addOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 44,
    alignSelf: 'flex-start',
  },
  settings: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  grow: { flex: 1 },
});
