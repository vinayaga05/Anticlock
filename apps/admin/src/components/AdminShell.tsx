'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useAuth } from '@/lib/auth';
import { NAV_GROUPS, canSeeNav, isNavActive } from '@/lib/navigation';

const sidebarStorageKey = 'anticlock.admin.sidebar';
const groupsStorageKey = 'anticlock.admin.navigation';

type Breadcrumb = { label: string; href?: string };

export function AdminShell({ children, breadcrumbs }: { children: ReactNode; breadcrumbs?: Breadcrumb[] }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  useEffect(() => {
    setCollapsed(localStorage.getItem(sidebarStorageKey) === 'collapsed');
    try {
      const stored = localStorage.getItem(groupsStorageKey);
      if (stored) setOpenGroups(JSON.parse(stored) ?? {});
    } catch {
      localStorage.removeItem(groupsStorageKey);
    }
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    closeRef.current?.focus();
    const desktop = window.matchMedia('(min-width: 821px)');
    function handleResize() {
      if (desktop.matches) setMobileOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        requestAnimationFrame(() => toggleRef.current?.focus());
      }
      if (event.key === 'Tab') {
        const controls = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])
          .filter(control => control.getClientRects().length);
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first && last) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last && first) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    desktop.addEventListener('change', handleResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      desktop.removeEventListener('change', handleResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  if (loading || !user) {
    return <div className="workspace-loading" role="status"><Icon name="refresh" />Loading workspace…</div>;
  }

  const groups = NAV_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item => canSeeNav(item, user.permissions)),
  })).filter(group => group.items.length > 0);
  const activeGroup = groups.find(group => group.items.some(item => isNavActive(item, pathname)));
  const activeItem = activeGroup?.items.find(item => isNavActive(item, pathname));
  const pageCrumbs: Breadcrumb[] = breadcrumbs ?? (activeItem ? [{ label: activeItem.label }] : []);
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();

  function updateCollapsed(value: boolean) {
    setCollapsed(value);
    localStorage.setItem(sidebarStorageKey, value ? 'collapsed' : 'expanded');
  }

  function toggleGroup(id: string, expanded: boolean) {
    const next = { ...openGroups, [id]: expanded };
    setOpenGroups(next);
    localStorage.setItem(groupsStorageKey, JSON.stringify(next));
  }

  function closeMobile() {
    setMobileOpen(false);
    requestAnimationFrame(() => toggleRef.current?.focus());
  }

  return (
    <div className={`shell${collapsed ? ' sidebar-collapsed' : ''}${mobileOpen ? ' sidebar-mobile-open' : ''}`}>
      <a className="skip-link" href="#admin-main" tabIndex={mobileOpen ? -1 : undefined}>Skip to content</a>
      {mobileOpen && <button className="sidebar-scrim" type="button" tabIndex={-1} aria-label="Close navigation" onClick={closeMobile} />}
      <aside ref={sidebarRef} className="sidebar" id="admin-sidebar" role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen || undefined} aria-label={mobileOpen ? 'Admin navigation' : undefined}>
        <div className="brand">
          <Link className="brand-link" href="/" aria-label="Knock Admin dashboard" onClick={() => setMobileOpen(false)}>
            <Image src="/brand/logo.png" alt="" className="brand-logo" width={36} height={36} />
            <span className="brand-label">Knock<span>Admin</span></span>
          </Link>
          <button ref={closeRef} type="button" className="icon-button sidebar-mobile-close" aria-label="Close navigation" onClick={closeMobile}>
            <Icon name="close" />
          </button>
        </div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          <Link href="/" className={`nav-link nav-root${pathname === '/' ? ' active' : ''}`} aria-label="Dashboard" title="Dashboard"
            aria-current={pathname === '/' ? 'page' : undefined} onClick={() => setMobileOpen(false)}>
            <span className="nav-icon" data-tone="blue"><Icon name="dashboard" size={16} /></span><span className="nav-label">Dashboard</span>
          </Link>
          {groups.map(group => {
            const active = activeGroup?.id === group.id;
            const open = openGroups[group.id] ?? active;
            const expanded = open && (!collapsed || mobileOpen);
            return (
              <div className="nav-group" key={group.id}>
                <button
                  type="button"
                  className={`nav-link nav-root nav-trigger${active ? ' group-active' : ''}`}
                  title={group.label}
                  aria-label={group.label}
                  aria-expanded={expanded}
                  aria-controls={`nav-${group.id}`}
                  onClick={() => {
                    if (collapsed && !mobileOpen) updateCollapsed(false);
                    toggleGroup(group.id, !expanded);
                  }}
                >
                  <span className="nav-icon" data-tone={group.tone}><Icon name={group.icon} size={16} /></span>
                  <span className="nav-label">{group.label}</span>
                  <span className="nav-chevron"><Icon name="chevron-right" size={14} /></span>
                </button>
                <div className="nav-children" id={`nav-${group.id}`} hidden={!expanded}>
                  {group.items.map(item => {
                    const selected = isNavActive(item, pathname);
                    return (
                      <Link key={item.href} href={item.href} className={`nav-link${selected ? ' active' : ''}`}
                        aria-current={selected ? 'page' : undefined} onClick={() => setMobileOpen(false)}>
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="nav-link nav-root nav-trigger" onClick={() => void logout()} title="Sign out" aria-label="Sign out">
            <span className="nav-icon" data-tone="slate"><Icon name="log-out" size={16} /></span><span className="nav-label">Sign out</span>
          </button>
        </div>
      </aside>
      <div className="workspace" inert={mobileOpen}>
        <header className="topbar">
          <div className="topbar-start">
            <button type="button" className="icon-button sidebar-desktop-toggle" onClick={() => updateCollapsed(!collapsed)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} aria-controls="admin-sidebar">
              <Icon name="panel-left" />
            </button>
            <button ref={toggleRef} type="button" className="icon-button sidebar-mobile-toggle" onClick={() => setMobileOpen(!mobileOpen)}
              aria-label="Open navigation" aria-expanded={mobileOpen} aria-controls="admin-sidebar">
              <Icon name="menu" />
            </button>
            {pageCrumbs.length ? (
              <nav className="topbar-breadcrumbs" aria-label="Breadcrumb">
                <ol>
                  <li className="topbar-breadcrumb-section">{activeGroup?.label ?? 'Workspace'}</li>
                  {pageCrumbs.map(item => (
                    <li key={item.href ?? item.label}>
                      <span className="topbar-crumb-separator" aria-hidden="true"><Icon name="chevron-right" size={13} /></span>
                      {item.href
                        ? <Link href={item.href}>{item.label}</Link>
                        : <span aria-current="page" title={item.label}>{item.label}</span>}
                    </li>
                  ))}
                </ol>
              </nav>
            ) : <span className="topbar-section">{pathname === '/' ? 'Dashboard' : 'Workspace'}</span>}
          </div>
          <div className="topbar-profile" title={user.email}>
            <span className="profile-avatar" aria-hidden="true">{initials}</span>
            <span>{user.name}</span>
          </div>
        </header>
        <main id="admin-main" className="main" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
