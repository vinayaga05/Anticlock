import { Facebook, Instagram, Youtube, Ghost } from 'lucide-react';
import { type StudioPlatform } from '@anticlock/contracts/social-studio';

const icons = { facebook: Facebook, instagram: Instagram, youtube: Youtube, snapchat: Ghost };
export function PlatformIcon({ platform }: { platform: StudioPlatform }) {
  const Icon = platform === 'x' ? null : icons[platform];
  return (
    <span aria-hidden="true" className={'network ' + platform}>
      {Icon ? (
        <Icon size={17} strokeWidth={2.25} />
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <path d="M18.9 2H22l-7.9 9 9.3 11h-6.6l-5.4-7.2L5.1 22H2l8-9.2L1 2h6.7l4.9 6.5L18.9 2ZM17.6 20h1.8L6.65 3.9H4.8L17.6 20Z" />
        </svg>
      )}
    </span>
  );
}
