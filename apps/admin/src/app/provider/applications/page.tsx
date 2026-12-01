import { redirect } from 'next/navigation';
import { providerUrl } from '../../providers/providerReview';

export default async function ProviderApplicationsRedirect({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const { status, q } = await searchParams;
  redirect(providerUrl({ status, query: q }));
}
