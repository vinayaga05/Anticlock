import React, { useState } from 'react';
import { Image, type ImageProps } from 'react-native';

/** Server artwork can fail offline; keep the service identifiable without a local photo. */
export function CatalogImage({ fallback, onError, ...props }: ImageProps & { fallback: React.ReactNode }) {
  const sourceKey = JSON.stringify(props.source);
  const [failedSource, setFailedSource] = useState<string>();
  if (!props.source || failedSource === sourceKey) return <>{fallback}</>;
  return <Image {...props} onError={event => { setFailedSource(sourceKey); onError?.(event); }} />;
}
