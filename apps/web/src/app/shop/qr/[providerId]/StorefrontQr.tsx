'use client';

import { QRCodeSVG } from 'qrcode.react';

export function StorefrontQr({ url }: { url: string }) {
  return <QRCodeSVG value={url} title="Scan to open this Knock storefront" size={256} marginSize={4} level="M" />;
}
