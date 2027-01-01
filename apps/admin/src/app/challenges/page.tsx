'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminShell } from '@/components/AdminShell';
import { PageHeader } from '@/components/PageHeader';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type Challenge = { id: string; title: string; description: string; category: string; location: string; rules: string; startDate: string; endDate: string; creatorName: string };
export default function ChallengeReviewPage() {
  const { user, hasPermission } = useAuth();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['admin', 'challenges'], enabled: Boolean(user && hasPermission('catalog.read')), queryFn: () => apiFetch<{ challenges: Challenge[] }>('/admin/challenges') });
  const approve = useMutation({ mutationFn: (id: string) => apiFetch(`/admin/challenges/${id}/approve`, { method: 'POST' }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['admin', 'challenges'] }); } });
  return <AdminShell><PageHeader icon="flag" tone="rose" title="Challenge review" />
    <div className="card">{query.isLoading ? <p>Loading challenges…</p> : null}{query.error ? <p role="alert" className="error">{(query.error as Error).message}</p> : null}
      {approve.error ? <p role="alert" className="error">{(approve.error as Error).message}</p> : null}
      {query.data?.challenges.length === 0 ? <p>No challenges awaiting approval.</p> : null}
      {query.data?.challenges.map(challenge => <article key={challenge.id} style={{ borderBottom: '1px solid #ddd', padding: '16px 0' }}>
        <h2>{challenge.title}</h2><p>{challenge.category} · {challenge.startDate} – {challenge.endDate} · {challenge.location || 'No location'}</p>
        <p>Submitted by {challenge.creatorName}</p><p>{challenge.description}</p><p>Rules: {challenge.rules}</p>
        {hasPermission('moderation.act') ? <button className="btn" disabled={approve.isPending} onClick={() => approve.mutate(challenge.id)}>Approve challenge</button> : null}
      </article>)}
    </div></AdminShell>;
}
