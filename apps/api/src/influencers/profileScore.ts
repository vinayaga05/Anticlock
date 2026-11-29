type Dispute = { outcome: 'seller_caused' | 'influencer_at_fault' | 'resolved' | null };

export function collaborationOutcome(input: {
  status: string;
  endsAt: Date;
  pausedAt: Date | null;
  publishedAt: Date | null;
  removedAt: Date | null;
  clipWasRemoved: boolean;
  dispute: Dispute | null;
}, now: Date) {
  if (input.status !== 'approved') return null;
  if (input.dispute && !input.dispute.outcome) return 'disputed';
  if (input.dispute?.outcome === 'seller_caused') return 'seller_caused';
  if (input.dispute?.outcome === 'influencer_at_fault') return 'missed';
  if (input.pausedAt && input.pausedAt < input.endsAt) return 'seller_caused';
  if (now < input.endsAt) return null;
  if (!input.publishedAt || input.publishedAt >= input.endsAt || input.removedAt && input.removedAt < input.endsAt) return 'missed';
  if (!input.removedAt && input.clipWasRemoved) return 'missed';
  return 'completed';
}

export function profileScore(rows: { sellerId: string; outcome: ReturnType<typeof collaborationOutcome> }[]) {
  const scored = rows.filter(row => row.outcome === 'completed' || row.outcome === 'missed');
  const sellerCount = new Set(scored.map(row => row.sellerId)).size;
  const completed = scored.filter(row => row.outcome === 'completed').length;
  const sampleSize = scored.length;
  const ready = sampleSize >= 3 && sellerCount >= 2;
  return { status: ready ? 'scored' as const : 'new' as const, percent: ready ? Math.round(completed / sampleSize * 100) : null, sampleSize, sellerCount, completed, missed: sampleSize - completed };
}
