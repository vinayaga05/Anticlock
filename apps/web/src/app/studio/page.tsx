import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Studio } from './Studio';
import './studio.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Social Studio | Knock',
  robots: { index: false, follow: false },
};

export default function StudioPage() {
  if (!process.env.SOCIAL_STUDIO_API_URL) notFound();
  return (
    <main className="studio">
      <Studio />
    </main>
  );
}
