import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import { Button } from '@/shared/components/Button';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useCreateProviderApplicationMutation } from '@/shared/api/providerHooks';
import { apiRequest } from '@/shared/api/client';
import type { ProviderApplicationSummary } from '@anticlock/contracts';

/** Creates a server-owned Business draft; replaces itself so Back never revisits setup. */
export function ProviderApplicationStartScreen() {
  const navigation = useNavigation<any>();
  const route =
    useRoute<RouteProp<RootStackParamList, 'ProviderApplicationStart'>>();
  const { applicationId, source, businessType, resumeExisting } =
    route.params ?? {};
  const { colors } = useTheme();
  const { mutateAsync } = useCreateProviderApplicationMutation();
  const request = useRef<Promise<
    Pick<ProviderApplicationSummary, 'id' | 'businessType' | 'status'> & {
      categoryIds?: string[];
    }
  > | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!applicationId && !businessType && !source) {
      navigation.replace('ProviderApplicationIntro');
      return;
    }
    if (!request.current)
      request.current = applicationId
        ? apiRequest<{ application: ProviderApplicationSummary }>(
            `/v1/provider/applications/${applicationId}`,
          ).then(result => result.application)
        : (async () => {
            if (businessType) {
              const capabilities = await apiRequest<{ version: number; businessTypes: string[] }>('/v1/provider/registration-capabilities');
              if (capabilities.version !== 1 || !capabilities.businessTypes?.includes(businessType)) {
                throw new Error('This registration option is not available on the server yet. Your existing applications are unchanged.');
              }
            }
            const application = await mutateAsync({
              ...(source ? { source } : {}),
              ...(businessType ? { businessType, resumeExisting } : {}),
            });
            if (businessType && application.businessType !== businessType) throw new Error('The saved business type does not match your selection. Open My businesses to continue.');
            return application;
          })();
    request.current
      .then(application => {
        if (active)
          navigation.replace(
            application.businessType === 'ECOMMERCE_SELLER'
              ? 'ShopApplicationDraft'
              : !['draft', 'changes_requested'].includes(application.status)
              ? 'ProviderApplicationStatus'
              : application.categoryIds?.length
              ? 'ProviderApplicationForm'
              : 'ProviderApplicationServices',
            { applicationId: application.id },
          );
      })
      .catch(problem => {
        if (active) {
          request.current = null;
          setError(
            problem instanceof Error ? problem.message : 'Please try again.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [
    applicationId,
    businessType,
    resumeExisting,
    mutateAsync,
    navigation,
    retry,
    source,
  ]);
  return (
    <ScreenContainer tabAware={false}>
      <View style={{ padding: 24, gap: 16 }}>
        <Text style={{ color: colors.textPrimary }}>
          {error ?? 'Opening your business application…'}
        </Text>
        {error ? (
          <Button
            title="Retry"
            onPress={() => {
              setError(null);
              setRetry(value => value + 1);
            }}
          />
        ) : null}
      </View>
    </ScreenContainer>
  );
}
