import Link from 'next/link';
import { notFound } from 'next/navigation';
import { StorefrontQr } from './StorefrontQr';

export const metadata = { title: 'Knock storefront QR', robots: { index: false, follow: false } };

export default async function StorefrontQrPage({ params }: { params: Promise<{ providerId: string }> }) {
  const { providerId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(providerId)) notFound();
  const path = `/shop/store/${providerId.toLowerCase()}`;
  const url = `https://site.anticlock.online${path}`;
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      <h1 className="text-3xl font-semibold">Knock storefront QR</h1>
      <div className="rounded-2xl bg-white p-4">
        <StorefrontQr url={url} />
      </div>
      <p>Scan the QR code to open this shop in Knock.</p>
      <Link href={path} className="font-semibold underline">Open storefront</Link>
    </main>
  );
}
