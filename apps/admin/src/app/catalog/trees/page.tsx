import { redirect } from 'next/navigation';

export default function TreesPage() {
  redirect('/catalog/categories?view=groups');
}
