import { Suspense } from 'react';
import { CatalogEditor } from '@/components/CatalogEditor';

export default function CategoriesPage() {
  return <Suspense fallback={<p className="placeholder" role="status">Loading service categories…</p>}>
    <CatalogEditor />
  </Suspense>;
}
