import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { RootStackParamList } from '@/shared/navigation/types';
import {
  DynamicFormRenderer,
  type FormValueUpdate,
} from '@/features/provider-onboarding/components/DynamicFormRenderer';
import { ProviderServicePreview } from '@/features/provider-onboarding/components/ProviderServicePreview';
import {
  buildApplicationPayload,
  computeCompletion,
  hydrateFormValues,
  influencerBusinessForm,
  isEmptyValue,
  statusLabel,
  validateFormValues,
  visibleProviderForm,
} from '@/features/provider-onboarding/utils/formValues';
import {
  deleteProviderDocument,
  useAutosaveProviderApplicationMutation,
  useProviderApplicationQuery,
  useResolvedFormSchemaQuery,
} from '@/shared/api/providerHooks';
import { ApiError } from '@/shared/api/client';

const AUTOSAVE_DELAY_MS = 1200;
const EDITABLE_STATUSES = new Set(['draft', 'changes_requested']);

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'stale';

function saveErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message.trim() : '';
  return message && message !== 'Unexpected error'
    ? message
    : 'We couldn’t save this business. Check the highlighted fields and try again.';
}

export function ProviderApplicationFormScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const route =
    useRoute<RouteProp<RootStackParamList, 'ProviderApplicationForm'>>();
  const { applicationId, focusField } = route.params;
  const applicationQuery = useProviderApplicationQuery(applicationId);
  const app = applicationQuery.data;
  const workflow = app?.workflow;
  const schemaQuery = useResolvedFormSchemaQuery(
    workflow ? undefined : app?.providerKind,
    app?.categoryIds ?? [],
  );
  const baseSchema = workflow?.schema ?? schemaQuery.data;
  const isReferralAuthor = app?.isReferralAuthor === true;
  const schema = useMemo(() => baseSchema && isReferralAuthor ? influencerBusinessForm(baseSchema) : baseSchema,
    [baseSchema, isReferralAuthor]);
  const autosave = useAutosaveProviderApplicationMutation(applicationId);
  const saveDraft = autosave.mutateAsync;
  const editable = app ? EDITABLE_STATUSES.has(app.status) : false;
  const formKey = app ? `${app.id}:${workflow?.revision ?? app.categoryIds.join(',')}` : null;

  const [values, setValues] = useState<Record<string, unknown>>({});
  const [uploadedDocs, setUploadedDocs] = useState<Set<string>>(new Set());
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const hydrated = formKey !== null && formKey === hydratedKey;
  const [touched, setTouched] = useState<Set<string>>(
    () => new Set(focusField ? [focusField] : []),
  );
  const [showAllErrors, setShowAllErrors] = useState(Boolean(focusField));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [reloading, setReloading] = useState(false);
  const dirty = useRef(false);
  const stale = useRef(false);
  const activeFormKey = useRef(formKey);
  activeFormKey.current = formKey;
  const latestValues = useRef(values);
  latestValues.current = values;
  // Last server copy (autosave writes it into the query cache).
  const savedApp = useRef(app);
  savedApp.current = app;
  const inFlight = useRef<Promise<void> | null>(null);
  const lastAadhaarSent = useRef<string | undefined>(undefined);
  const needsReload = saveState === 'stale' ||
    (hydratedKey !== null && !hydrated && (dirty.current || Boolean(inFlight.current)));

  // A refetched draft can refresh the server copy without replacing local edits.
  useEffect(() => {
    if (hydrated || needsReload || !app || !schema) return;
    setValues(hydrateFormValues(app, schema));
    setUploadedDocs(new Set(app.documents.map(d => d.fieldKey)));
    setTouched(new Set(focusField ? [focusField] : []));
    setShowAllErrors(Boolean(focusField));
    setSaveState('idle');
    setSaveError(null);
    lastAadhaarSent.current = undefined;
    setHydratedKey(formKey);
  }, [app, focusField, formKey, hydrated, needsReload, schema]);

  const mediaPreviews = useMemo(
    () =>
      Object.fromEntries((app?.mediaPreviews ?? []).map(m => [m.mediaId, m.url])),
    [app?.mediaPreviews],
  );

  const saveNow = useCallback(async (): Promise<void> => {
    if (!editable || !schema || !hydrated || stale.current) return;
    if (inFlight.current) {
      await inFlight.current;
    }
    if (!dirty.current || stale.current || activeFormKey.current !== formKey) return;
    dirty.current = false;
    const payload = buildApplicationPayload(
      latestValues.current,
      schema,
      savedApp.current,
    );
    const aadhaarNumber =
      payload.aadhaarNumber && payload.aadhaarNumber !== lastAadhaarSent.current
        ? payload.aadhaarNumber
        : undefined;
    setSaveState('saving');
    const run = saveDraft({
      commonPayload: payload.commonPayload,
      dynamicPayload: payload.dynamicPayload,
      ...(aadhaarNumber ? { aadhaarNumber } : {}),
      ...(workflow ? { workflowRevision: workflow.revision } : {}),
    })
      .then(() => {
        if (aadhaarNumber) lastAadhaarSent.current = aadhaarNumber;
        setSaveError(null);
        setSaveState(dirty.current ? 'pending' : 'saved');
      })
      .catch(err => {
        dirty.current = true;
        if (err instanceof ApiError && err.code === 'stale_service_workflow') {
          stale.current = true;
          setSaveState('stale');
          throw err;
        }
        setSaveError(saveErrorMessage(err));
        setSaveState('error');
        throw err;
      })
      .finally(() => {
        inFlight.current = null;
      });
    inFlight.current = run.catch(() => undefined);
    return run;
  }, [editable, formKey, hydrated, saveDraft, schema, workflow]);

  const flushDraft = async () => {
    do {
      await saveNow();
    } while (dirty.current && !stale.current && activeFormKey.current === formKey);
  };

  // Debounced autosave after every change.
  useEffect(() => {
    if (!hydrated || !dirty.current || !editable || stale.current) return;
    setSaveState('pending');
    const timer = setTimeout(() => {
      void saveNow().catch(() => undefined);
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [values, hydrated, editable, saveNow]);

  // Flush unsaved edits when leaving the screen.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', () => {
        if (dirty.current) void saveNow().catch(() => undefined);
      }),
    [navigation, saveNow],
  );

  const onChange = useCallback((key: string, update: FormValueUpdate) => {
    dirty.current = true;
    setValues(prev => ({
      ...prev,
      ...(key === 'location.address' && prev['location.map'] ? { 'location.map': { ...(prev['location.map'] as object), pinConfirmed: false } } : {}),
      [key]:
        typeof update === 'function'
          ? (update as (previous: unknown) => unknown)(prev[key])
          : update,
    }));
  }, []);

  const onFieldBlur = useCallback((key: string) => {
    setTouched(prev => (prev.has(key) ? prev : new Set([...prev, key])));
  }, []);

  useEffect(() => {
    if (!focusField) return;
    setTouched(prev => prev.has(focusField) ? prev : new Set([...prev, focusField]));
  }, [focusField]);

  const completion = useMemo(
    () =>
      schema
        ? computeCompletion(schema, values, {
            documentKeys: uploadedDocs,
            aadhaarSaved: Boolean(app?.aadhaarMasked),
            pilot: Boolean(workflow),
          })
        : { required: 0, done: 0, errors: {} as Record<string, string> },
    [app?.aadhaarMasked, schema, uploadedDocs, values, workflow],
  );

  const visibleErrors = useMemo(() => {
    if (showAllErrors) return completion.errors;
    return Object.fromEntries(
      Object.entries(completion.errors).filter(([key]) => touched.has(key)),
    );
  }, [completion.errors, showAllErrors, touched]);

  const onContinue = async () => {
    try {
      await flushDraft();
    } catch (err) {
      if (!stale.current) Alert.alert('Could not save', saveErrorMessage(err));
      return;
    }
    if (stale.current || activeFormKey.current !== formKey) return;
    setShowAllErrors(true);
    if (schema) {
      const currentValues = latestValues.current;
      const errors = validateFormValues(schema, currentValues, {
        documentKeys: uploadedDocs,
        aadhaarSaved: Boolean(app?.aadhaarMasked),
        pilot: Boolean(workflow),
      });
      // Check any partial inputs that the draft serializer could not persist.
      const invalidInput = workflow
        ? visibleProviderForm(schema, currentValues, true).fields.find(field =>
          (field.type === 'number' || field.type === 'currency' || field.type === 'aadhaar') &&
          !isEmptyValue(currentValues[field.key]) && errors[field.key])
        : null;
      if (invalidInput || (!workflow && !isReferralAuthor && Object.keys(errors).length > 0)) {
        Alert.alert('Check the application details', invalidInput ? errors[invalidInput.key] : Object.values(errors)[0]);
        return;
      }
    }
    navigation.navigate('ProviderApplicationReview', { applicationId });
  };

  const changeService = async () => {
    try {
      await flushDraft();
    } catch (err) {
      if (!stale.current) Alert.alert('Could not save', saveErrorMessage(err));
      return;
    }
    if (stale.current || activeFormKey.current !== formKey) return;
    navigation.popTo('ProviderApplicationServices', { applicationId });
  };

  const reloadForm = async () => {
    setReloading(true);
    const refreshed = await applicationQuery.refetch();
    setReloading(false);
    if (refreshed.isError) {
      Alert.alert('Could not load the latest form', saveErrorMessage(refreshed.error));
      return;
    }
    dirty.current = false;
    stale.current = false;
    setHydratedKey(null);
    setSaveState('idle');
  };

  if (needsReload) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text accessibilityRole="header" style={[styles.stateTitle, { color: theme.colors.textPrimary }]}>
            Your service form changed
          </Text>
          <Text style={{ color: theme.colors.textSecondary, textAlign: 'center' }}>
            Load the latest form to continue. Unsaved edits on this screen will be cleared.
          </Text>
          <Button title="Load latest form" onPress={() => void reloadForm()} loading={reloading} />
        </View>
      </ScreenContainer>
    );
  }

  if (
    applicationQuery.isLoading ||
    (app && schemaQuery.isLoading) ||
    (app && schema && !hydrated)
  ) {
    return (
      <ScreenContainer tabAware={false}>
        <Text style={{ color: theme.colors.textSecondary, padding: 20 }}>
          Loading application form…
        </Text>
      </ScreenContainer>
    );
  }

  if (applicationQuery.isError || !app) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text
            style={[styles.stateTitle, { color: theme.colors.textPrimary }]}
          >
            We couldn’t open this business
          </Text>
          <Text
            style={{ color: theme.colors.textSecondary, textAlign: 'center' }}
          >
            {applicationQuery.error instanceof Error
              ? applicationQuery.error.message
              : 'Please check your connection and try again.'}
          </Text>
          <Button
            title="Try again"
            onPress={() => void applicationQuery.refetch()}
          />
        </View>
      </ScreenContainer>
    );
  }

  if (app.categoryIds.length === 0) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text
            style={[styles.stateTitle, { color: theme.colors.textPrimary }]}
          >
            Choose your services first
          </Text>
          <Text
            style={{ color: theme.colors.textSecondary, textAlign: 'center' }}
          >
            Your application form is tailored to the services you offer.
          </Text>
          <Button
            title="Choose services"
            onPress={() =>
              navigation.replace('ProviderApplicationServices', {
                applicationId: app.id,
              })
            }
          />
        </View>
      </ScreenContainer>
    );
  }

  if (!editable) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text style={[styles.stateTitle, { color: theme.colors.textPrimary }]}>
            {statusLabel(app.status)}
          </Text>
          <Text style={{ color: theme.colors.textSecondary, textAlign: 'center' }}>
            This application can’t be edited while it is {statusLabel(app.status).toLowerCase()}.
          </Text>
          <Button
            title="View status"
            onPress={() =>
              navigation.replace('ProviderApplicationStatus', { applicationId: app.id })
            }
          />
        </View>
      </ScreenContainer>
    );
  }

  if ((!workflow && schemaQuery.isError) || !schema || schema.fields.length === 0) {
    return (
      <ScreenContainer tabAware={false}>
        <View style={styles.state}>
          <Text
            style={[styles.stateTitle, { color: theme.colors.textPrimary }]}
          >
            Application form is unavailable
          </Text>
          <Text
            style={{ color: theme.colors.textSecondary, textAlign: 'center' }}
          >
            {schemaQuery.error instanceof Error
              ? schemaQuery.error.message
              : 'No form has been configured for these services yet.'}
          </Text>
          <Button
            title="Try again"
            onPress={() => void schemaQuery.refetch()}
          />
          <Button
            title="Change services"
            variant="secondary"
            onPress={() =>
              navigation.replace('ProviderApplicationServices', {
                applicationId: app.id,
              })
            }
          />
        </View>
      </ScreenContainer>
    );
  }

  const saveLabel =
    saveState === 'saving'
      ? 'Saving draft…'
      : saveState === 'pending'
        ? 'Unsaved changes'
        : saveState === 'error'
          ? saveError ?? 'Couldn’t save. Review the required fields and try again.'
          : saveState === 'saved'
            ? 'Draft saved'
            : 'Drafts save automatically';
  const categoryName = app.categories?.[0]?.name ?? app.categoryIds[0] ?? '';

  return (
    <View style={styles.root}>
      {app.status === 'changes_requested' && app.infoRequestMessage ? (
        <View style={[styles.banner, { backgroundColor: `${theme.colors.warning}1F` }]}>
          <AppIcon name="alert" size={16} color={theme.colors.warning} />
          <Text style={[styles.bannerText, { color: theme.colors.textPrimary }]}>
            Reviewer: {app.infoRequestMessage}
          </Text>
        </View>
      ) : null}
      <DynamicFormRenderer
        key={formKey}
        schema={schema}
        values={values}
        onChange={onChange}
        aadhaarMasked={app.aadhaarMasked}
        uploadedDocs={uploadedDocs}
        applicationId={app.id}
        onDocumentUploaded={fieldKey => {
          setUploadedDocs(prev => new Set([...prev, fieldKey]));
          void applicationQuery.refetch();
        }}
        onDocumentRemoved={async fieldKey => {
          await deleteProviderDocument(app.id, fieldKey);
          setUploadedDocs(prev => {
            const next = new Set(prev);
            next.delete(fieldKey);
            return next;
          });
        }}
        errors={visibleErrors}
        mediaPreviews={mediaPreviews}
        focusField={focusField}
        onFieldBlur={onFieldBlur}
        progress={workflow ? completion : undefined}
        intro={workflow ? (
          <View style={styles.formIntro}>
            <Text accessibilityRole="header" style={[theme.typography.title, { color: theme.colors.textPrimary }]}>
              {categoryName}
            </Text>
            <Button title="Change service" variant="ghost" onPress={() => void changeService()} />
          </View>
        ) : undefined}
      />
      <View
        style={[
          styles.footer,
          {
            backgroundColor: theme.colors.background,
            borderTopColor: theme.colors.borderSoft,
            paddingBottom: Math.max(12, insets.bottom),
          },
        ]}
      >
        <View style={styles.savedNote}>
          <AppIcon
            name={saveState === 'error' ? 'alert' : saveState === 'saved' ? 'check-circle' : 'lock'}
            size={15}
            color={saveState === 'error' ? theme.colors.error : theme.colors.primaryMuted}
          />
          <Text
            testID="autosave-status"
            accessibilityLiveRegion="polite"
            style={[
              styles.savedText,
              { color: saveState === 'error' ? theme.colors.error : theme.colors.textSecondary },
            ]}
          >
            {saveLabel}{workflow ? '' : ` · ${completion.done}/${completion.required} required done`}
          </Text>
          {saveState === 'error' ? (
            <Button
              title="Retry"
              variant="ghost"
              onPress={() => void saveNow().catch(() => undefined)}
            />
          ) : null}
        </View>
        <View style={workflow ? styles.footerActions : undefined}>
          {workflow ? (
            <Button
              style={styles.footerAction}
              title="Customer preview"
              variant="secondary"
              onPress={() => setShowPreview(true)}
            />
          ) : null}
          <Button
            style={workflow ? styles.footerAction : undefined}
          title={isReferralAuthor ? 'Review business details' : 'Review application'}
            onPress={onContinue}
            loading={saveState === 'saving'}
          />
        </View>
      </View>
      {showPreview && workflow ? (
        <ProviderServicePreview
          workflow={workflow}
          values={values}
          categoryName={categoryName}
          onClose={() => setShowPreview(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  footer: {
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footerAction: { flexGrow: 1, minWidth: 144 },
  formIntro: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  savedNote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  savedText: {
    fontSize: 12,
    fontWeight: '600',
  },
  banner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
  },
  bannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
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
