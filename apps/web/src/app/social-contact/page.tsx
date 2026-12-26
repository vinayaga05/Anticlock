import type { Metadata } from 'next';
import { SocialContact } from './SocialContact';
import '../studio/studio.css';
import './contact.css';

export const metadata: Metadata = {
  title: 'Contact permission | Knock',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function SocialContactPage() {
  return <SocialContact />;
}
