import {
  APP_ENVIRONMENT,
  API_ORIGIN,
  DEVELOPMENT_API_ORIGIN,
} from '@/shared/config/runtimeEnvironment';
export {
  APP_ENVIRONMENT,
  scopedStorageId,
} from '@/shared/config/runtimeEnvironment';

// Production is the default, including every release build. Development is
// explicitly selected by its own Metro server (8082), never a shared boolean.
export const USE_PRODUCTION_ENVIRONMENT = APP_ENVIRONMENT === 'production';
export const isProductionEnvironment = USE_PRODUCTION_ENVIRONMENT;
export const isDevEnvironment = !USE_PRODUCTION_ENVIRONMENT;
export const DEVELOPMENT_API_BASE_URL = DEVELOPMENT_API_ORIGIN;
export const DEVELOPMENT_LAN_API_BASE_URL = DEVELOPMENT_API_BASE_URL;
export const API_BASE_URL = API_ORIGIN;
export function getApiBaseUrl(): string {
  return API_BASE_URL;
}
export const isApiEnabled = true;
