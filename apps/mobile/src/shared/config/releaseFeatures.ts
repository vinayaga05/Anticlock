// The full service catalog is available on both Android and iOS.
export const healthFeaturesEnabled = true;

export {
  isPlayHealthCategory as isHealthCategory,
  isPlayHealthRecord as isHealthRecord,
} from '@anticlock/contracts/play-edition';

export function releaseRecords<T>(rows: T[]): T[] {
  return rows;
}

export function releaseResponse(value: unknown): unknown {
  return value;
}

// Retain these compatibility helpers for existing callers without hiding services.
export function isHealthRoute(_name: string, _params?: object): boolean {
  return false;
}

export function isHealthRequest(_path: string, _body?: unknown): boolean {
  return false;
}
