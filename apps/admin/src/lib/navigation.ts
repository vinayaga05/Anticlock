import type { Permission } from '@anticlock/contracts';
import type { IconName, IconTone } from '@/components/Icon';

export type NavItem = {
  href: string;
  label: string;
  permission?: Permission;
  anyOf?: Permission[];
  match?: string[];
};

export type NavGroup = {
  id: string;
  label: string;
  icon: IconName;
  tone: IconTone;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'people', label: 'People & Providers', icon: 'users', tone: 'teal', items: [
      { href: '/providers', label: 'Providers', permission: 'provider.read' },
      { href: '/business-review', label: 'Business Review', permission: 'provider.read' },
      { href: '/doctors', label: 'Doctors', permission: 'provider.read' },
      { href: '/service-directory', label: 'Service directory', permission: 'provider.read' },
      { href: '/directory-management', label: 'Directory management', anyOf: ['provider.read', 'catalog.read'] },
      { href: '/provider-discovery', label: 'Provider Discovery', permission: 'provider.read' },
      { href: '/app-users', label: 'App users', permission: 'users.read' },
    ],
  },
  {
    id: 'services', label: 'Services', icon: 'layers', tone: 'violet', items: [
      { href: '/catalog/categories', label: 'Service categories', permission: 'catalog.read' },
      { href: '/provider/form-schemas', label: 'Listing fields', permission: 'catalog.read' },
      { href: '/cms', label: 'Service banners', permission: 'cms.read' },
      { href: '/bookings', label: 'Service bookings', permission: 'catalog.read' },
      { href: '/referrals', label: 'Referrals & rewards', permission: 'orders.manage' },
      { href: '/trips', label: 'Trips', permission: 'catalog.read', match: ['/trips'] },
      { href: '/trips/bookings', label: 'Trip bookings', permission: 'catalog.read' },
      { href: '/courses', label: 'Courses', permission: 'catalog.read', match: ['/courses'] },
      { href: '/courses/enrollments', label: 'Course enrollments', permission: 'catalog.read' },
    ],
  },
  {
    id: 'content', label: 'Content & Community', icon: 'film', tone: 'rose', items: [
      { href: '/reels', label: 'Clips', permission: 'cms.read' },
      { href: '/live', label: 'Knock Live', permission: 'moderation.act' },
      { href: '/moderation', label: 'Moderation', permission: 'moderation.act' },
      { href: '/communities', label: 'Communities', permission: 'catalog.read' },
      { href: '/explore/events', label: 'Event review', permission: 'catalog.read' },
      { href: '/challenges', label: 'Challenge review', permission: 'catalog.read' },
      { href: '/media', label: 'Media library', permission: 'media.read' },
    ],
  },
  {
    id: 'shop', label: 'Shop & Promotions', icon: 'shopping-bag', tone: 'amber', items: [
      { href: '/shop/products', label: 'Products', permission: 'catalog.read' },
      { href: '/shop/catalog', label: 'Shop catalog', permission: 'catalog.read' },
      { href: '/shop/directory', label: 'Shop directory', permission: 'catalog.read' },
      { href: '/shop/local', label: 'Local Shop', permission: 'catalog.read' },
      { href: '/shop/orders', label: 'Orders', permission: 'orders.manage' },
      { href: '/payments', label: 'Payments', permission: 'orders.manage' },
      { href: '/influencers', label: 'Influencers', anyOf: ['catalog.read', 'orders.manage', 'influencers.identity_review'] },
      { href: '/business-referral-earnings', label: 'Business referral earnings', permission: 'orders.manage' },
    ],
  },
  {
    id: 'settings', label: 'Settings', icon: 'settings', tone: 'slate', items: [
      { href: '/users', label: 'Admin roles', permission: 'users.read' },
      { href: '/audit', label: 'Audit log', permission: 'audit.read' },
      { href: '/interests', label: 'App interests', permission: 'catalog.read' },
      { href: '/notifications', label: 'Test notifications', permission: 'catalog.read' },
    ],
  },
];

export function canSeeNav(item: NavItem, permissions: Permission[]) {
  if (item.permission) return permissions.includes(item.permission);
  if (item.anyOf) return item.anyOf.some(permission => permissions.includes(permission));
  return true;
}

export function isNavActive(item: NavItem, path: string) {
  if (item.match) return item.match.includes(path);
  return path === item.href || path.startsWith(item.href + '/');
}
