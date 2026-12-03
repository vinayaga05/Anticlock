import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { GroupButton, GroupPage } from './GroupChatUI';

export function ConversationPreferenceEdit({
  field, value, lists, onSave, onBack,
}: {
  field: 'alias' | 'list';
  value?: string;
  lists: string[];
  onSave: (value: string) => void;
  onBack: () => void;
}) {
  const theme = useTheme();
  const [text, setText] = useState(value ?? '');
  const alias = field === 'alias';
  const label = alias ? 'Chat nickname' : 'List name';
  const save = (valueToSave: string) => {
    const trimmed = valueToSave.trim();
    const existing = alias ? undefined : lists.find(name => name.toLowerCase() === trimmed.toLowerCase());
    onSave(existing ?? trimmed);
  };

  return (
    <GroupPage title={alias ? 'Edit chat nickname' : 'Add to list'} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {alias ? 'Only you see this nickname on this device.' : 'Choose a list or enter a name to create one. Your lists appear in the Knock inbox on this device.'}
        </Text>
        {!alias && lists.map(list => (
          <GroupButton key={list} icon="clipboard-list" title={list} onPress={() => save(list)} />
        ))}
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          value={text}
          onChangeText={setText}
          maxLength={alias ? 60 : 24}
          autoCapitalize="sentences"
          returnKeyType="done"
          onSubmitEditing={() => save(text)}
          style={[styles.input, {
            color: theme.colors.textPrimary,
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          }]}
        />
        <GroupButton title="Save" variant="primary" disabled={!text.trim()} onPress={() => save(text)} />
        {value ? (
          <GroupButton title={alias ? 'Use profile name' : 'Remove from list'} onPress={() => save('')} />
        ) : null}
      </ScrollView>
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14 },
  input: { borderWidth: 1, borderRadius: 14, fontSize: 16, minHeight: 48, paddingHorizontal: 14 },
});
