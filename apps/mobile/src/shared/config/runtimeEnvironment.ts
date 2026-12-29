import { NativeModules, Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import {
  developmentApiOrigin,
  environmentStorageId,
  PRODUCTION_API_ORIGIN,
  resolveAppEnvironment,
  stagingApiOrigin,
} from './appEnvironment';

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL?: string };
}

const scriptURL = __DEV__
  ? (NativeModules.SourceCode?.scriptURL as string | undefined) ??
    TurboModuleRegistry?.get<SourceCodeModule>('SourceCode')?.getConstants().scriptURL
  : undefined;
const stagingBuild = NativeModules.KnockBuildInfo?.staging === true;
export const APP_ENVIRONMENT = stagingBuild ? 'staging' : resolveAppEnvironment(__DEV__, scriptURL);
export const DEVELOPMENT_API_ORIGIN = developmentApiOrigin(
  Platform.OS,
  scriptURL,
);
export const API_ORIGIN =
  APP_ENVIRONMENT === 'staging'
    ? stagingApiOrigin(NativeModules.KnockBuildInfo.stagingApiOrigin)
    : APP_ENVIRONMENT === 'production'
      ? PRODUCTION_API_ORIGIN
      : DEVELOPMENT_API_ORIGIN;
export function scopedStorageId(base: string): string {
  return environmentStorageId(base, APP_ENVIRONMENT);
}
