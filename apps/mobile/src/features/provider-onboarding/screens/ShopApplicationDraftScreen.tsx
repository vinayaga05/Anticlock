import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  useNavigation,
  usePreventRemove,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BUSINESS_PLANS,
  ShopApplicationDraftSchema,
  type ShopApplicationDraft,
} from '@anticlock/contracts';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { ScrollView } from '@/shared/components/ScrollToTop';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import { useProviderApplicationQuery, useSubmitProviderApplicationMutation } from '@/shared/api/providerHooks';
import { useProductCategoriesQuery } from '@/shared/api/shopHooks';
import { apiRequest } from '@/shared/api/client';
import type { RootStackParamList } from '@/shared/navigation/types';
import type { ProviderApplicationDetail } from '../types';
import { MapLocationField } from '../components/MapLocationField';

const stages = ['identity', 'location', 'catalogue', 'review'] as const;
const titles = {
  identity: 'Shop identity',
  location: 'Location and fulfilment',
  catalogue: 'Set up your catalogue',
  review: 'Review your shop',
};

export function ShopApplicationDraftScreen() {
  const { params } =
    useRoute<RouteProp<RootStackParamList, 'ShopApplicationDraft'>>();
  const navigation = useNavigation<any>();
  const { colors, typography } = useTheme();
  const cache = useQueryClient();
  const query = useProviderApplicationQuery(params.applicationId);
  const categories = useProductCategoriesQuery();
  const submit = useSubmitProviderApplicationMutation(params.applicationId);
  const [draft, setDraft] = useState<ShopApplicationDraft>(() =>
    ShopApplicationDraftSchema.parse({}),
  );
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [productName, setProductName] = useState('');
  const loaded = useRef<string | null>(null);
  const allowExit = useRef(false);
  const hydrate = (application: ProviderApplicationDetail) => {
    setDraft(ShopApplicationDraftSchema.parse(application.shopDraft ?? {}));
    setRevision(application.revision ?? 0);
    setDirty(false);
    loaded.current = application.id;
  };
  useEffect(() => {
    if (query.data && loaded.current !== query.data.id) {
      allowExit.current = false;
      hydrate(query.data);
    }
  }, [query.data]);
  const save = useMutation({
    mutationFn: async (next: ShopApplicationDraft) => {
      const validated = ShopApplicationDraftSchema.parse(next);
      const result = await apiRequest<{
        application: ProviderApplicationDetail;
      }>(`/v1/provider/applications/${params.applicationId}/shop-draft`, {
        method: 'PUT',
        body: JSON.stringify({ expectedRevision: revision, draft: validated }),
      });
      return result.application;
    },
    onSuccess: application => {
      hydrate(application);
      setError('');
      cache.setQueryData(
        ['provider', 'application', params.applicationId, 'api'],
        application,
      );
      void cache.invalidateQueries({ queryKey: ['provider', 'applications'] });
    },
    onError: problem =>
      setError(
        problem instanceof Error
          ? problem.message
          : 'Could not save your shop draft.',
      ),
  });
  usePreventRemove(
    (dirty || save.isPending) && !allowExit.current,
    ({ data }) => {
      if (save.isPending) return;
      Alert.alert(
        'Save your shop draft?',
        'Save your changes before leaving so you can resume later.',
        [
          { text: 'Keep editing', style: 'cancel' },
          {
            text: 'Save and leave',
            onPress: () => {
              void save
                .mutateAsync(draft)
                .then(() => {
                  allowExit.current = true;
                  navigation.dispatch(data.action);
                })
                .catch(() => {});
            },
          },
        ],
      );
    },
  );
  const update = (next: ShopApplicationDraft) => {
    setDraft(next);
    setDirty(true);
    setError('');
  };
  const identity = (
    key: keyof ShopApplicationDraft['identity'],
    value: unknown,
  ) => update({ ...draft, identity: { ...draft.identity, [key]: value } });
  const location = (
    key: keyof ShopApplicationDraft['location'],
    value: unknown,
  ) => update({ ...draft, location: { ...draft.location, [key]: value } });
  const field = (
    label: string,
    value: string,
    change: (text: string) => void,
    multiline = false,
  ) => (
    <View style={styles.field} key={label}>
      <Text style={[typography.bodySmall, { color: colors.textPrimary }]}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        editable={!save.isPending}
        multiline={multiline}
        autoCapitalize={label === 'Email' ? 'none' : 'sentences'}
        keyboardType={
          label === 'Email'
            ? 'email-address'
            : label === 'Mobile number'
            ? 'phone-pad'
            : 'default'
        }
        style={[
          styles.input,
          {
            color: colors.textPrimary,
            borderColor: colors.borderSoft,
            backgroundColor: colors.surface,
          },
        ]}
      />
    </View>
  );
  if (query.isLoading)
    return (
      <ScreenContainer>
        <ActivityIndicator accessibilityLabel="Loading shop draft" />
      </ScreenContainer>
    );
  if (query.error || !query.data)
    return (
      <ScreenContainer>
        <Text style={{ color: colors.error }}>
          Could not open this application.
        </Text>
        <Button title="Retry" onPress={() => void query.refetch()} />
      </ScreenContainer>
    );
  if (query.data.businessType !== 'ECOMMERCE_SELLER')
    return (
      <ScreenContainer>
        <Text style={{ color: colors.textPrimary }}>
          Open this business through service registration.
        </Text>
      </ScreenContainer>
    );
  const editable = ['draft', 'changes_requested'].includes(query.data.status);
  const index = stages.indexOf(draft.stage);
  const application = query.data;
  const needsPlan = application.paymentStatus === 'required';
  return (
    <ScreenContainer padded={false} tabAware={false}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <Text style={[typography.caption, { color: colors.primary }]}>
          SHOP OWNER · DISCOVERABLE IN SHOPS AFTER APPROVAL
        </Text>
        <Text
          accessibilityRole="header"
          style={[typography.section, { color: colors.textPrimary }]}
        >
          {titles[draft.stage]}
        </Text>
        <Text
          accessibilityLiveRegion="polite"
          style={[typography.bodySmall, { color: colors.textSecondary }]}
        >
          {save.isPending
            ? 'Saving…'
            : dirty
            ? 'Unsaved changes'
            : 'Progress saved'}{' '}
          · Step {index + 1} of {stages.length}
        </Text>
        {!editable ? (
          <Text style={{ color: colors.textSecondary }}>
            This application is {query.data.status.replace(/_/g, ' ')} and
            cannot be edited.
          </Text>
        ) : (
          <View style={{ gap: 16 }} pointerEvents={save.isPending || submit.isPending ? 'none' : 'auto'}>
            {draft.stage === 'identity' ? (
              <>
                {field('Shop name', draft.identity.name, value =>
                  identity('name', value),
                )}
                {field(
                  'Owner / contact person',
                  draft.identity.contactPerson,
                  value => identity('contactPerson', value),
                )}
                {field('Mobile number', draft.identity.mobile, value =>
                  identity('mobile', value),
                )}
                {field('Email', draft.identity.email, value =>
                  identity('email', value),
                )}
                {field(
                  'About your shop',
                  draft.identity.description,
                  value => identity('description', value),
                  true,
                )}
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  Shop category
                </Text>
                {categories.isLoading ? (
                  <ActivityIndicator />
                ) : categories.error ? (
                  <Button
                    title="Retry categories"
                    onPress={() => void categories.refetch()}
                  />
                ) : (
                  <View style={styles.choices}>
                    {categories.data
                      ?.filter(item => item.status === 'published')
                      .map(item => (
                        <Button
                          key={item.id}
                          title={`${
                            draft.identity.categoryId === item.id ? '✓ ' : ''
                          }${item.name}`}
                          variant="secondary"
                          onPress={() => identity('categoryId', item.id)}
                        />
                      ))}
                  </View>
                )}
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  Customer contact preferences
                </Text>
                <View style={styles.choices}>
                  {(['chat', 'phone', 'whatsapp'] as const).map(method => (
                    <Button
                      key={method}
                      title={`${
                        draft.identity.contactMethods.includes(method)
                          ? '✓ '
                          : ''
                      }${
                        {
                          chat: 'In-app chat',
                          phone: 'Phone',
                          whatsapp: 'WhatsApp',
                        }[method]
                      }`}
                      variant="secondary"
                      onPress={() =>
                        identity(
                          'contactMethods',
                          draft.identity.contactMethods.includes(method)
                            ? draft.identity.contactMethods.filter(
                                value => value !== method,
                              )
                            : [...draft.identity.contactMethods, method],
                        )
                      }
                    />
                  ))}
                </View>
              </>
            ) : null}
            {draft.stage === 'location' ? (
              <>
                {field('Address', draft.location.address, value =>
                  update({
                    ...draft,
                    location: {
                      ...draft.location,
                      address: value,
                      pinConfirmed: false,
                    },
                  }),
                )}
                {field('City', draft.location.city, value =>
                  location('city', value),
                )}
                {field('Locality', draft.location.area, value =>
                  location('area', value),
                )}
                {field('Postal code', draft.location.pincode, value =>
                  location('pincode', value),
                )}
                <MapLocationField
                  value={draft.location}
                  addressQuery={[draft.location.address, draft.location.city]
                    .filter(Boolean)
                    .join(', ')}
                  addressParts={draft.location}
                  onChange={pin => {
                    if (!pin) {
                      location('pinConfirmed', false);
                      return;
                    }
                    update({
                      ...draft,
                      location: {
                        ...draft.location,
                        ...pin,
                        latitude: Number(pin.latitude),
                        longitude: Number(pin.longitude),
                        city: pin.city || draft.location.city,
                        area: pin.area || draft.location.area,
                        pincode: pin.pincode || draft.location.pincode,
                      },
                    });
                  }}
                />
                {field('Opens at (HH:MM)', draft.location.openingTime, value =>
                  location('openingTime', value),
                )}
                {field('Closes at (HH:MM)', draft.location.closingTime, value =>
                  location('closingTime', value),
                )}
                <Text style={{ color: colors.textPrimary }}>Working days</Text>
                <View style={styles.choices}>
                  {(
                    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
                  ).map(day => (
                    <Button
                      key={day}
                      variant="secondary"
                      title={`${
                        draft.location.workingDays.includes(day) ? '✓ ' : ''
                      }${day}`}
                      onPress={() =>
                        location(
                          'workingDays',
                          draft.location.workingDays.includes(day)
                            ? draft.location.workingDays.filter(
                                value => value !== day,
                              )
                            : [...draft.location.workingDays, day],
                        )
                      }
                    />
                  ))}
                </View>
                <Text style={{ color: colors.textPrimary }}>Fulfilment</Text>
                <View style={styles.choices}>
                  {(['pickup', 'local_delivery', 'shipping'] as const).map(
                    mode => (
                      <Button
                        key={mode}
                        variant="secondary"
                        title={`${
                          draft.location.fulfilment.includes(mode) ? '✓ ' : ''
                        }${mode.replace('_', ' ')}`}
                        onPress={() =>
                          location(
                            'fulfilment',
                            draft.location.fulfilment.includes(mode)
                              ? draft.location.fulfilment.filter(
                                  value => value !== mode,
                                )
                              : [...draft.location.fulfilment, mode],
                          )
                        }
                      />
                    ),
                  )}
                </View>
                {field(
                  'Return / exchange policy',
                  draft.location.returnPolicy,
                  value => location('returnPolicy', value),
                  true,
                )}
              </>
            ) : null}
            {draft.stage === 'catalogue' ? (
              <>
                <Text
                  style={[
                    typography.bodySmall,
                    { color: colors.textSecondary },
                  ]}
                >
                  Products stay inside your shop. They can help customers find
                  your shop after approval.
                </Text>
                {(['add_now', 'import_later', 'skip'] as const).map(setup => (
                  <Button
                    key={setup}
                    variant="secondary"
                    title={`${draft.catalogue.setup === setup ? '✓ ' : ''}${
                      {
                        add_now: 'Start a draft catalogue',
                        import_later: 'Import later',
                        skip: 'Skip for now',
                      }[setup]
                    }`}
                    onPress={() =>
                      update({
                        ...draft,
                        catalogue: { ...draft.catalogue, setup },
                      })
                    }
                  />
                ))}
                {draft.catalogue.setup === 'add_now' ? (
                  <>
                    {field('Product name', productName, setProductName)}
                    <Button
                      title="Add enquiry-only draft"
                      disabled={!productName.trim()}
                      onPress={() => {
                        const id =
                          'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(
                            /[xy]/g,
                            char => {
                              const value = Math.floor(Math.random() * 16);
                              return (
                                char === 'x' ? value : (value & 3) | 8
                              ).toString(16);
                            },
                          );
                        update({
                          ...draft,
                          catalogue: {
                            ...draft.catalogue,
                            products: [
                              ...draft.catalogue.products,
                              {
                                id,
                                name: productName.trim(),
                                inventory: 0,
                                enquiryOnly: true,
                              },
                            ],
                          },
                        });
                        setProductName('');
                      }}
                    />
                    {draft.catalogue.products.map(product => (
                      <View key={product.id} style={styles.field}>
                        <Text style={{ color: colors.textPrimary }}>
                          {product.name} · Draft
                        </Text>
                        <Button
                          title={`Remove ${product.name}`}
                          variant="ghost"
                          onPress={() =>
                            update({
                              ...draft,
                              catalogue: {
                                ...draft.catalogue,
                                products: draft.catalogue.products.filter(
                                  item => item.id !== product.id,
                                ),
                              },
                            })
                          }
                        />
                      </View>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}
            {draft.stage === 'review' ? (
              <>
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  {draft.identity.name || 'Shop name not entered'}
                </Text>
                <Text style={{ color: colors.textSecondary }}>
                  {[draft.location.address, draft.location.city]
                    .filter(Boolean)
                    .join(', ') || 'Location not entered'}
                </Text>
                <Text style={{ color: colors.textSecondary }}>
                  {draft.catalogue.products.length} draft products ·{' '}
                  {draft.catalogue.setup.replace(/_/g, ' ')}
                </Text>
                <Text style={{ color: colors.textSecondary }}>
                  Your shop will be visible after admin approval.
                </Text>
                {application.readiness?.missing.map(item => (
                  <Text key={item.key} style={{ color: colors.error }}>{item.message}</Text>
                ))}
                {application.businessPlanId && application.paymentStatus === 'verified' ? (
                  <Text style={{ color: colors.success }}>{BUSINESS_PLANS[application.businessPlanId].name} plan · Paid</Text>
                ) : null}
                <Button
                  title={needsPlan ? 'Choose a business plan' : 'Submit for review'}
                  disabled={!application.readiness?.complete || save.isPending || submit.isPending || dirty}
                  loading={submit.isPending}
                  onPress={() => {
                    if (needsPlan) {
                      navigation.navigate('BusinessPlans', { applicationId: application.id, businessName: application.businessName });
                      return;
                    }
                    submit.mutate(undefined, {
                      onSuccess: () => navigation.replace('ProviderApplicationStatus', { applicationId: application.id }),
                      onError: problem => setError(problem.message),
                    });
                  }}
                />
              </>
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" style={{ color: colors.error }}>
                {error}
              </Text>
            ) : null}
            <View style={styles.choices}>
              {index > 0 ? (
                <Button
                  title="Previous"
                  variant="secondary"
                  disabled={save.isPending}
                  onPress={() => {
                    void save
                      .mutateAsync({ ...draft, stage: stages[index - 1]! })
                      .catch(() => {});
                  }}
                />
              ) : null}
              {index < stages.length - 1 ? (
                <Button
                  title="Save and continue"
                  disabled={save.isPending}
                  onPress={() => {
                    void save
                      .mutateAsync({ ...draft, stage: stages[index + 1]! })
                      .catch(() => {});
                  }}
                />
              ) : null}
            </View>
            <Button
              title="Save draft"
              loading={save.isPending}
              disabled={save.isPending}
              onPress={() => {
                void save.mutateAsync(draft).catch(() => {});
              }}
            />
          </View>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}
const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  field: { gap: 6 },
  input: { minHeight: 48, padding: 12, borderRadius: 12, borderWidth: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
