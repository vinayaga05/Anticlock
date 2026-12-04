import React, {
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  chatRichPayloadSchema,
  type ChatKnockItem,
  type ChatRichPayload,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { GroupButton, GroupError } from './components/GroupChatUI';
import {
  addRecentChatReaction,
  chatCatalog,
  inspectKnockItem,
  knockItemLabel,
  parseKnockShareLink,
  pickChatContact,
  recentChatReactions,
  type PickedChatContact,
} from './chatRichModel';

type Mode = 'contact' | 'reactions' | 'poll' | 'knock';
type OnSelect = (payload: ChatRichPayload) => void;
const pickers: { mode: Mode; title: string; icon: IconName }[] = [
  { mode: 'contact', title: 'Contact', icon: 'profile' },
  { mode: 'reactions', title: 'GIFs & stickers', icon: 'sparkles' },
  { mode: 'poll', title: 'Poll', icon: 'clipboard-list' },
  { mode: 'knock', title: 'Knock content', icon: 'share' },
];

export function useRichAttachments({
  viewer,
  onSelect,
}: {
  viewer?: GroupProfileRef | null;
  onSelect: OnSelect;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const selected = pickers.find(item => item.mode === mode);
  const done: OnSelect = payload => {
    onSelect(payload);
    setMode(null);
  };
  return {
    actions: pickers.map(({ mode: target, title, icon }) => ({
      title,
      icon,
      onPress: () => setMode(target),
    })),
    picker: selected ? (
      <PickerShell title={selected.title} onClose={() => setMode(null)}>
        {mode === 'contact' ? <ContactPicker onSelect={done} /> : null}
        {mode === 'reactions' ? <ReactionPicker onSelect={done} /> : null}
        {mode === 'poll' ? <PollPicker onSelect={done} /> : null}
        {mode === 'knock' ? (
          <KnockItemPicker viewer={viewer} onSelect={done} />
        ) : null}
      </PickerShell>
    ) : null,
  };
}

function PickerShell({
  title,
  onClose,
  children,
}: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.modal, { backgroundColor: theme.colors.overlay }]}
      >
        <Pressable
          accessibilityLabel="Dismiss attachment picker"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          accessibilityViewIsModal
          edges={['left', 'right', 'bottom']}
          style={styles.sheet}
        >
          <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} squareBottom />
          <View style={styles.header}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                styles.grow,
                { color: theme.colors.textPrimary },
              ]}
            >
              {title}
            </Text>
            <IconButton
              name="x"
              accessibilityLabel="Close attachment picker"
              onPress={onClose}
              variant="plain"
              color={theme.colors.textSecondary}
            />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
          >
            {children}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ContactPicker({ onSelect }: { onSelect: OnSelect }) {
  const theme = useTheme();
  const busyRef = useRef(false);
  const [contact, setContact] = useState<PickedChatContact | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choose = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const selection = await pickChatContact();
      if (!selection) return;
      setContact(selection);
      setChosen([]);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not open Contacts.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const proceed = () => {
    if (!contact) return;
    const result = chatRichPayloadSchema.safeParse({
      kind: 'contact',
      displayName: contact.displayName,
      phones: contact.phones.filter((_, i) => chosen.includes(`phone-${i}`)),
      emails: contact.emails.filter((_, i) => chosen.includes(`email-${i}`)),
    });
    if (result.success) onSelect(result.data);
    else
      setError(result.error.issues[0]?.message ?? 'Choose a field to share.');
  };

  const fields = [
    ...(contact?.phones.map((value, i) => ({
      key: `phone-${i}`,
      value,
      title: 'Phone',
    })) ?? []),
    ...(contact?.emails.map((value, i) => ({
      key: `email-${i}`,
      value,
      title: 'Email',
    })) ?? []),
  ];
  return (
    <>
      {contact ? (
        <>
          <Text
            style={[
              theme.typography.section,
              { color: theme.colors.textPrimary },
            ]}
          >
            {contact.displayName}
          </Text>
          {fields.length ? (
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textSecondary },
              ]}
            >
              Choose which fields to share.
            </Text>
          ) : (
            <GroupError message="This contact has no phone numbers or email addresses to share." />
          )}
          {fields.map(field => {
            const included = chosen.includes(field.key);
            return (
              <PressableScale
                key={field.key}
                accessibilityState={{ selected: included }}
                accessibilityLabel={`${field.title} ${field.value}`}
                onPress={() =>
                  setChosen(items =>
                    included
                      ? items.filter(item => item !== field.key)
                      : [...items, field.key],
                  )
                }
                style={[
                  styles.field,
                  {
                    backgroundColor: theme.colors.surfaceMuted,
                    borderRadius: theme.radius.md,
                  },
                ]}
              >
                <View style={styles.grow}>
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {field.title}
                  </Text>
                  <Text
                    style={[
                      theme.typography.body,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {field.value}
                  </Text>
                </View>
                <AppIcon
                  name={included ? 'check-circle' : 'add'}
                  size={20}
                  color={theme.colors.primary}
                />
              </PressableScale>
            );
          })}
        </>
      ) : null}
      {error ? <GroupError message={error} /> : null}
      <GroupButton
        title={contact ? 'Change contact' : 'Choose a contact'}
        icon="profile"
        busy={busy}
        onPress={() => void choose()}
      />
      {contact ? (
        <GroupButton
          title="Add to message"
          variant="primary"
          disabled={!chosen.length || busy}
          onPress={proceed}
        />
      ) : null}
    </>
  );
}

function PollPicker({ onSelect }: { onSelect: OnSelect }) {
  const theme = useTheme();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [error, setError] = useState('');

  const proceed = () => {
    const result = chatRichPayloadSchema.safeParse({
      kind: 'poll',
      question,
      options,
      multiple,
    });
    if (result.success) onSelect(result.data);
    else
      setError(
        result.error.issues.at(-1)?.message ||
          'Enter a question and at least two answers.',
      );
  };
  return (
    <>
      <Field
        label="Question"
        value={question}
        setValue={setQuestion}
        maximum={200}
      />
      {options.map((option, i) => (
        <View key={i} style={styles.optionRow}>
          <View style={styles.grow}>
            <Field
              label={`Option ${i + 1}`}
              value={option}
              maximum={80}
              setValue={text =>
                setOptions(values =>
                  values.map((value, j) => (i === j ? text : value)),
                )
              }
            />
          </View>
          {options.length > 2 ? (
            <IconButton
              name="x"
              accessibilityLabel={`Remove option ${i + 1}`}
              onPress={() =>
                setOptions(values => values.filter((_, j) => i !== j))
              }
              variant="plain"
              color={theme.colors.textSecondary}
            />
          ) : null}
        </View>
      ))}
      {options.length < 10 ? (
        <GroupButton
          title="Add option"
          icon="add"
          onPress={() => setOptions(values => [...values, ''])}
        />
      ) : null}
      <View style={styles.optionRow}>
        <Text
          style={[
            theme.typography.body,
            styles.grow,
            { color: theme.colors.textPrimary },
          ]}
        >
          Allow multiple answers
        </Text>
        <Switch
          accessibilityLabel="Allow multiple answers"
          value={multiple}
          onValueChange={setMultiple}
        />
      </View>
      {error ? <GroupError message={error} /> : null}
      <GroupButton
        title="Add poll"
        variant="primary"
        disabled={!question.trim() || options.some(option => !option.trim())}
        onPress={proceed}
      />
    </>
  );
}

function ReactionPicker({ onSelect }: { onSelect: OnSelect }) {
  const theme = useTheme();
  const [tab, setTab] = useState<'gif' | 'sticker' | 'recent'>('gif');
  const [search, setSearch] = useState('');
  const [selected, select] = useState<string | null>(null);
  const recent = recentChatReactions();
  const list =
    tab === 'recent'
      ? recent.flatMap(id => chatCatalog.filter(item => item.id === id))
      : chatCatalog.filter(item => item.kind === tab);
  const items = list.filter(item =>
    `${item.title} ${item.search}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const preview = items.find(item => item.id === selected);

  return (
    <>
      <View style={styles.optionRow}>
        {(
          [
            ['gif', 'GIFs'],
            ['sticker', 'Stickers'],
            ['recent', 'Recent'],
          ] as const
        ).map(([value, label]) => (
          <PressableScale
            key={value}
            accessibilityState={{ selected: value === tab }}
            onPress={() => {
              setTab(value);
              select(null);
            }}
            style={[
              styles.tab,
              {
                borderColor:
                  value === tab ? theme.colors.primary : theme.colors.border,
                borderRadius: theme.radius.md,
              },
            ]}
          >
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {label}
            </Text>
          </PressableScale>
        ))}
      </View>
      <Field
        label="Search reactions"
        value={search}
        setValue={setSearch}
        maximum={60}
      />
      {preview?.source ? (
        <Image
          source={preview.source}
          accessibilityLabel={preview.title}
          accessibilityRole="image"
          style={styles.gif}
        />
      ) : null}
      <View style={styles.catalog}>
        {items.map(item => (
          <PressableScale
            key={item.id}
            accessibilityState={{ selected: selected === item.id }}
            onPress={() => select(item.id)}
            accessibilityLabel={`${item.title} ${
              item.kind === 'gif' ? 'GIF' : 'sticker'
            }`}
            style={[
              styles.reaction,
              {
                borderColor:
                  selected === item.id ? theme.colors.primary : 'transparent',
                backgroundColor: item.background,
                borderRadius: theme.radius.lg,
              },
            ]}
          >
            <Text
              style={[
                theme.typography.label,
                { color: item.foreground, textAlign: 'center' },
              ]}
            >
              {item.title}
            </Text>
          </PressableScale>
        ))}
      </View>
      {!items.length ? (
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
        >
          No reactions here yet.
        </Text>
      ) : null}
      <GroupButton
        title="Add to message"
        variant="primary"
        disabled={!preview}
        onPress={() => {
          if (!preview) return;
          const payload = chatRichPayloadSchema.parse({
            kind: preview.kind,
            id: preview.id,
          });
          addRecentChatReaction(preview.id);
          onSelect(payload);
        }}
      />
    </>
  );
}

function KnockItemPicker({
  viewer,
  onSelect,
}: {
  viewer?: GroupProfileRef | null;
  onSelect: OnSelect;
}) {
  const theme = useTheme();
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<{
    item: ChatKnockItem;
    title: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const inspect = async () => {
    if (!viewer || pending.current) return;
    setError('');
    const item = parseKnockShareLink(url);
    if (!item) {
      setError(
        'Enter a link to a Knock Clip, Flash post, product, or profile.',
      );
      return;
    }
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    try {
      const title = await inspectKnockItem(item, viewer, request.signal);
      if (!request.signal.aborted) setPreview({ item, title });
    } catch {
      if (!request.signal.aborted)
        setError('This item is unavailable for this profile.');
    } finally {
      if (!request.signal.aborted) setBusy(false);
      if (pending.current === request) pending.current = null;
    }
  };
  const change = (value: string) => {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setError('');
    setPreview(undefined);
    setUrl(value);
  };
  return (
    <>
      <Field
        label="Knock link"
        value={url}
        setValue={change}
        maximum={500}
        url
      />
      {preview ? (
        <View
          style={[
            styles.field,
            {
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppIcon name="share" size={20} color={theme.colors.primary} />
          <View style={styles.grow}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {knockItemLabel[preview.item.kind]}
            </Text>
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {preview.title}
            </Text>
          </View>
        </View>
      ) : null}
      {error ? <GroupError message={error} /> : null}
      <GroupButton
        title={preview ? 'Add to message' : 'Preview link'}
        variant="primary"
        busy={busy}
        disabled={!viewer || !url.trim()}
        onPress={() => {
          if (preview) onSelect({ kind: 'knock', item: preview.item });
          else void inspect();
        }}
      />
    </>
  );
}

function Field({
  label,
  value,
  setValue,
  maximum,
  url,
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  maximum: number;
  url?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.labelRow}>
      <Text
        style={[theme.typography.caption, { color: theme.colors.textPrimary }]}
      >
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={setValue}
        maxLength={maximum}
        autoCapitalize={url ? 'none' : 'sentences'}
        autoCorrect={!url}
        keyboardType={url ? 'url' : 'default'}
        style={[
          theme.typography.body,
          styles.input,
          {
            color: theme.colors.textPrimary,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.md,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  modal: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '88%',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  content: { gap: 12, paddingHorizontal: 18, paddingBottom: 16 },
  grow: { flex: 1, minWidth: 0 },
  field: {
    minHeight: 48,
    padding: 12,
    gap: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  labelRow: { gap: 4 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tab: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },
  gif: {
    width: '100%',
    maxWidth: 220,
    alignSelf: 'center',
    height: 154,
    borderRadius: 16,
    resizeMode: 'contain',
  },
  catalog: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reaction: {
    minHeight: 68,
    borderWidth: 2,
    padding: 10,
    minWidth: '45%',
    flexGrow: 1,
    justifyContent: 'center',
  },
});
