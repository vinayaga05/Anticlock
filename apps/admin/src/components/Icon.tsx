import type { ReactNode } from 'react';

const shapes = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  user: <><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/></>,
  shield: <><path d="m12 2 8 3v6c0 5-3.6 8.7-8 11-4.4-2.3-8-6-8-11V5z"/><path d="m8.5 11.8 2.4 2.4 4.5-4.7"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 5v2"/></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/><circle cx="9" cy="7" r="4"/></>,
  layers: <><path d="m12 2 10 5-10 5L2 7zm-10 10 10 5 10-5M2 17l10 5 10-5"/></>,
  film: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18m10-18v18M3 8h4m-4 8h4m10-8h4m-4 8h4"/></>,
  'shopping-bag': <><path d="M6 7h12l2 14H4zM9 9V6a3 3 0 1 1 6 0v3"/></>,
  settings: <><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></>,
  'panel-left': <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16"/>,
  'chevron-down': <path d="m6 9 6 6 6-6"/>,
  'chevron-right': <path d="m9 6 6 6-6 6"/>,
  'arrow-right': <path d="M4 12h15m-6-6 6 6-6 6"/>,
  'arrow-left': <path d="M20 12H5m6-6-6 6 6 6"/>,
  'arrow-up': <path d="M12 20V4m-6 6 6-6 6 6"/>,
  'arrow-down': <path d="M12 4v16m-6-6 6 6 6-6"/>,
  'arrow-up-right': <path d="M7 17 17 7M7 7h10v10"/>,
  'log-out': <path d="M9 4H4v16h5m0-8h12m-4-4 4 4-4 4"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  phone: <path d="M7.5 3.5H5a2 2 0 0 0-2 2A15.5 15.5 0 0 0 18.5 21a2 2 0 0 0 2-2v-2.5l-5-2-1.5 2a11 11 0 0 1-6.5-6.5l2-1.5z"/>,
  search: <><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></>,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  maximize: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  edit: <><path d="m14 5 5 5M4 20l4-1 12-12a2 2 0 0 0-3-3L5 16z"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  flag: <path d="M5 21V4m0 1c7-5 7 5 14 0v10c-7 5-7-5-14 0"/>,
  'map-pin': <><path d="M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/></>,
  check: <path d="m5 12 4 4 10-10"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  refresh: <path d="M20 8a8 8 0 0 0-14-2L3 9m0-5v5h5m-4 7a8 8 0 0 0 14 2l3-3m0 5v-5h-5"/>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/></>,
  inbox: <path d="m3 14 3-8h12l3 8v5H3zm0 0h6l1 2h4l1-2h6"/>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></>,
  store: <><path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10a2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0M10 20v-5h4v5"/></>,
  filter: <path d="M4 5h16l-6 7v6l-4 2v-8Z"/>,
  box: <><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10M7.5 5l9 4"/></>,
  'bar-chart': <path d="M4 19V5m0 14h16m-12-4v-3m4 3V8m4 7V5"/>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></>,
  heart: <path d="M20.5 5.5a4.5 4.5 0 0 0-6.4 0L12 7.6 9.9 5.5a4.5 4.5 0 0 0-6.4 6.4L12 20.4l8.5-8.5a4.5 4.5 0 0 0 0-6.4Z"/>,
  'credit-card': <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-14 5h4"/></>,
  clipboard: <><path d="M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M8 12h8m-8 4h6"/><rect x="9" y="3" width="6" height="4" rx="1"/></>,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4"/>,
  gift: <><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12m0-12H8a2.5 2.5 0 1 1 2.5-2.5L12 8Zm0 0h4a2.5 2.5 0 1 0-2.5-2.5L12 8Z"/></>,
  'graduation-cap': <><path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v5c3 3 9 3 12 0v-5m4-2v7"/></>,
  ticket: <path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6Zm11 0v2m0 3v2m0 3v2"/>,
  sparkles: <path d="m12 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Zm6 12v6m-3-3h6M5 3v4M3 5h4"/>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;
export type IconTone = 'blue' | 'teal' | 'violet' | 'amber' | 'rose' | 'slate';

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="icon"
    >
      {shapes[name]}
    </svg>
  );
}
