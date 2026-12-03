'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServiceCategory } from '@anticlock/contracts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api';
import {
  formatLocalDate,
  formatPaise,
  localDateInputValue,
  parseRupees,
} from '@/lib/adminFormats';
import styles from './referrals.module.css';

const campaignsPath = '/admin/referrals/campaigns';
export const campaignQueryKey = ['admin', 'referrals', 'campaigns'];

export type CampaignTerms = {
  referrerRewardPaise: number;
  newUserRewardPaise: number;
  minimumPaidPaise: number;
  qualificationDays: number;
  refundHoldHours: number;
  creditExpiryDays: number;
  eligibleCategoryIds: string[];
};

type CampaignSettings = CampaignTerms & {
  name: string;
  paused: boolean;
  startsAt: string;
  endsAt: string | null;
  budgetPaise: number;
  perUserCap: number;
};

type Campaign = CampaignSettings & {
  id: string;
  reservedPaise: number;
  issuedPaise: number;
};

export function getCampaigns() {
  return apiFetch<{ enabled: boolean; campaigns: Campaign[] }>(campaignsPath);
}

type CampaignMutation = { id?: string; settings: Partial<CampaignSettings> };

export function CampaignPanel() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: campaignQueryKey, queryFn: getCampaigns });
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [feedback, setFeedback] = useState('');
  const pause = useMutation({
    mutationFn: changeCampaign,
    onSuccess: async ({ campaign }) => {
      setFeedback(campaign.paused ? 'Campaign paused.' : 'Campaign resumed.');
      await client.invalidateQueries({ queryKey: campaignQueryKey });
    },
  });

  if (query.isPending) return <p role="status">Loading referral campaigns…</p>;
  if (query.isError)
    return (
      <p className="error" role="alert">
        {query.error.message}
      </p>
    );
  const { campaigns, enabled } = query.data;

  return (
    <>
      {!enabled && (
        <p className="notice">
          Referrals are disabled for customers in this environment. Campaigns
          can still be prepared here.
        </p>
      )}
      <section className="card" aria-labelledby="campaigns-title">
        <div className={styles.heading}>
          <div>
            <h2 id="campaigns-title">Referral campaigns</h2>
            <p className="muted">
              Pausing a campaign stops new claims. Accepted claims keep their
              recorded terms.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            disabled={Boolean(editing)}
            onClick={() => {
              setFeedback('');
              setEditing('new');
            }}
          >
            New campaign
          </button>
        </div>
        {campaigns.length === 0 ? (
          <p className="muted">No campaigns yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Reward amounts</th>
                  <th>Budget</th>
                  <th>Dates</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr key={campaign.id}>
                    <td>
                      <strong>{campaign.name}</strong>
                      <div className="muted">
                        {campaignState(campaign, enabled)}
                      </div>
                    </td>
                    <td>
                      {formatPaise(campaign.referrerRewardPaise)} to referrer
                      <br />
                      {formatPaise(campaign.newUserRewardPaise)} to new user
                    </td>
                    <td>
                      {formatPaise(campaign.budgetPaise)} total
                      <br />
                      <span className="muted">
                        {formatPaise(campaign.reservedPaise)} reserved
                        <br />
                        {formatPaise(campaign.issuedPaise)} issued
                      </span>
                    </td>
                    <td>
                      {formatLocalDate(campaign.startsAt)}
                      <br />
                      {campaign.endsAt
                        ? formatLocalDate(campaign.endsAt)
                        : 'No end date'}
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className="btn secondary"
                          aria-label={`Edit ${campaign.name}`}
                          disabled={Boolean(editing) || pause.isPending}
                          onClick={() => {
                            setFeedback('');
                            setEditing(campaign);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={pause.isPending || Boolean(editing)}
                          aria-label={`${
                            campaign.paused ? 'Resume' : 'Pause'
                          } ${campaign.name}`}
                          onClick={() => {
                            setFeedback('');
                            pause.mutate({
                              id: campaign.id,
                              settings: { paused: !campaign.paused },
                            });
                          }}
                        >
                          {campaign.paused ? 'Resume' : 'Pause'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {feedback && (
          <p className="notice success" role="status">
            {feedback}
          </p>
        )}
        {pause.isError && (
          <p className="error" role="alert">
            {pause.error.message}
          </p>
        )}
      </section>
      {editing && (
        <CampaignForm
          key={editing === 'new' ? editing : editing.id}
          campaign={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setFeedback(
              editing === 'new'
                ? 'Campaign created and paused.'
                : 'Campaign settings saved.',
            );
          }}
        />
      )}
    </>
  );
}

function campaignState(campaign: Campaign, enabled: boolean) {
  if (campaign.paused) return 'Paused';
  const now = Date.now();
  if (Date.parse(campaign.startsAt) > now) return 'Scheduled';
  if (campaign.endsAt && Date.parse(campaign.endsAt) <= now) return 'Ended';
  if (!enabled) return 'Rollout disabled';
  return campaign.reservedPaise +
    campaign.issuedPaise +
    campaign.referrerRewardPaise +
    campaign.newUserRewardPaise >
    campaign.budgetPaise
    ? 'Budget limit reached'
    : 'Accepting claims';
}

function changeCampaign({ id, settings }: CampaignMutation) {
  return apiFetch<{ campaign: Campaign }>(
    id ? `${campaignsPath}/${encodeURIComponent(id)}` : campaignsPath,
    {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(settings),
    },
  );
}

function CampaignForm({
  campaign,
  onCancel,
  onSaved,
}: {
  campaign: Campaign | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const nameField = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState('');
  const categories = useQuery({
    queryKey: ['catalog', 'published', 'service-categories'],
    queryFn: () =>
      apiFetch<{ data: ServiceCategory[] }>('/v1/catalog/categories'),
  });
  const mutation = useMutation({
    mutationFn: changeCampaign,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: campaignQueryKey });
      onSaved();
    },
  });
  const selectedCategories = campaign?.eligibleCategoryIds ?? [];
  const options = [...(categories.data?.data ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const unpublished = selectedCategories.filter(
    (id) => !options.some((option) => option.id === id),
  );

  useEffect(() => {
    nameField.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!categories.isSuccess) return;
    const form = new FormData(event.currentTarget);
    const get = (field: string) => String(form.get(field) ?? '').trim();
    const referrerRewardPaise = parseRupees(get('referrerReward'));
    const newUserRewardPaise = parseRupees(get('newUserReward'));
    const minimumPaidPaise = parseRupees(get('minimumPaid'));
    const budgetPaise = parseRupees(get('budget'));
    const startsAt = new Date(get('startsAt'));
    const endsAt = get('endsAt') ? new Date(get('endsAt')) : null;
    const eligibleCategoryIds = form.getAll('eligibleCategoryIds').map(String);

    setFeedback('');
    mutation.reset();
    if (
      referrerRewardPaise == null ||
      newUserRewardPaise == null ||
      minimumPaidPaise == null ||
      budgetPaise == null
    ) {
      setFeedback('Enter each rupee amount with up to two decimal places.');
      return;
    }
    if (
      !Number.isFinite(startsAt.getTime()) ||
      (endsAt && (!Number.isFinite(endsAt.getTime()) || endsAt <= startsAt))
    ) {
      setFeedback(
        'Enter a valid start time and an end time after it, if the campaign ends.',
      );
      return;
    }
    if (!eligibleCategoryIds.length) {
      setFeedback('Select at least one eligible service category.');
      return;
    }

    mutation.mutate({
      id: campaign?.id,
      settings: {
        name: get('name'),
        referrerRewardPaise,
        newUserRewardPaise,
        minimumPaidPaise,
        budgetPaise,
        perUserCap: Number(get('perUserCap')),
        qualificationDays: Number(get('qualificationDays')),
        refundHoldHours: Number(get('refundHoldHours')),
        creditExpiryDays: Number(get('creditExpiryDays')),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt?.toISOString() ?? null,
        eligibleCategoryIds,
        ...(campaign ? {} : { paused: true }),
      },
    });
  }

  return (
    <section className="card" aria-labelledby="campaign-editor-title">
      <h2 id="campaign-editor-title">
        {campaign ? `Edit ${campaign.name}` : 'New referral campaign'}
      </h2>
      {!campaign && <p className="muted">New campaigns start paused.</p>}
      <form onSubmit={submit}>
        <fieldset disabled={mutation.isPending}>
          <legend>Campaign settings</legend>
          <div className={styles.fields}>
            <label className={`field ${styles.wide}`}>
              Campaign name
              <input
                ref={nameField}
                name="name"
                defaultValue={campaign?.name}
                maxLength={120}
                required
              />
            </label>
            <label className="field">
              Referrer reward (₹)
              <input
                name="referrerReward"
                type="number"
                min="0.01"
                max="1000000"
                step="0.01"
                defaultValue={
                  campaign ? campaign.referrerRewardPaise / 100 : 50
                }
                required
              />
            </label>
            <label className="field">
              New user reward (₹)
              <input
                name="newUserReward"
                type="number"
                min="0.01"
                max="1000000"
                step="0.01"
                defaultValue={campaign ? campaign.newUserRewardPaise / 100 : 25}
                required
              />
            </label>
            <label className="field">
              Minimum cash paid (₹)
              <input
                name="minimumPaid"
                type="number"
                min="0.01"
                max="10000000"
                step="0.01"
                defaultValue={
                  campaign ? campaign.minimumPaidPaise / 100 : undefined
                }
                required
              />
            </label>
            <label className="field">
              Total budget (₹)
              <input
                name="budget"
                type="number"
                min="0"
                max="21474836.47"
                step="0.01"
                defaultValue={campaign ? campaign.budgetPaise / 100 : undefined}
                required
              />
            </label>
            <label className="field">
              Claims per referrer
              <input
                name="perUserCap"
                type="number"
                min="1"
                max="10000"
                step="1"
                defaultValue={campaign?.perUserCap}
                required
              />
            </label>
            <label className="field">
              Days to complete booking
              <input
                name="qualificationDays"
                type="number"
                min="1"
                max="365"
                step="1"
                defaultValue={campaign?.qualificationDays ?? 30}
                required
              />
            </label>
            <label className="field">
              Refund hold (hours)
              <input
                name="refundHoldHours"
                type="number"
                min="0"
                max="8760"
                step="1"
                defaultValue={campaign?.refundHoldHours}
                required
              />
            </label>
            <label className="field">
              Credit expiry (days)
              <input
                name="creditExpiryDays"
                type="number"
                min="1"
                max="3650"
                step="1"
                defaultValue={campaign?.creditExpiryDays ?? 90}
                required
              />
            </label>
            <label className="field">
              Starts in your local time
              <input
                name="startsAt"
                type="datetime-local"
                step="1"
                defaultValue={localDateInputValue(
                  campaign ? new Date(campaign.startsAt) : new Date(),
                )}
                required
              />
            </label>
            <label className="field">
              Ends in your local time (optional)
              <input
                name="endsAt"
                type="datetime-local"
                step="1"
                defaultValue={
                  campaign?.endsAt
                    ? localDateInputValue(new Date(campaign.endsAt))
                    : ''
                }
              />
            </label>
          </div>
        </fieldset>
        <fieldset disabled={mutation.isPending}>
          <legend>Eligible service categories</legend>
          <p className="muted">
            Select the categories where a customer’s first eligible paid booking
            can earn both rewards.
          </p>
          {categories.isPending && (
            <p role="status">Loading service categories…</p>
          )}
          {categories.isError && (
            <p className="error" role="alert">
              Couldn’t load the service categories.{' '}
              <button
                className="btn secondary"
                type="button"
                onClick={() => void categories.refetch()}
              >
                Retry
              </button>
            </p>
          )}
          {categories.isSuccess && (
            <div className={styles.categories}>
              {[
                ...options,
                ...unpublished.map((id) => ({
                  id,
                  name: `${id} (unpublished)`,
                })),
              ].map(({ id, name }) => (
                <label key={id} className={styles.check}>
                  <input
                    type="checkbox"
                    name="eligibleCategoryIds"
                    value={id}
                    defaultChecked={selectedCategories.includes(id)}
                  />
                  {name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {(feedback || mutation.isError) && (
          <p className="error" role="alert">
            {feedback || mutation.error?.message}
          </p>
        )}
        <div className={styles.actions}>
          <button
            className="btn"
            type="submit"
            disabled={mutation.isPending || !categories.isSuccess}
          >
            {mutation.isPending ? 'Saving…' : 'Save campaign'}
          </button>
          <button
            className="btn secondary"
            type="button"
            disabled={mutation.isPending}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
