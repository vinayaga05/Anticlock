import { redirect } from 'next/navigation';
import { providerUrl } from '../../../providers/providerReview';

export default async function ProviderApplicationRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const [{ id }, { status, q }] = await Promise.all([params, searchParams]);
  redirect(providerUrl({ id, status, query: q }));
}
