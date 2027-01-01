'use client';

import Link from 'next/link';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { Icon } from '@/components/Icon';
import { useAuth } from '@/lib/auth';
import { CatalogManager } from './CatalogManager';

export default function ShopCatalogPage() {
  const { hasPermission } = useAuth();

  return (
    <AdminShell>
      <div className="page-header">
        <PageTitle icon="layers" tone="amber" title="Shop catalog" />
        <Link className="btn secondary" href="/shop/products">
          <Icon name="arrow-left" /> Product review
        </Link>
      </div>
      {hasPermission('catalog.read') ? (
        <CatalogManager canWrite={hasPermission('catalog.write')} />
      ) : (
        <p className="notice error" role="alert">
          You don’t have access to the Shop catalog.
        </p>
      )}
    </AdminShell>
  );
}
