import { useCallback, useEffect, useState } from 'react';
import { Check, Link2, Plus, RefreshCw, Unplug } from 'lucide-react';
import {
  studioLabels,
  type StudioAccountChoice,
  type StudioAccounts,
  type StudioBusiness,
  type StudioConnection,
  type StudioOAuthProvider,
} from '@anticlock/contracts/social-studio';
import { errorText, studioRequest } from './client';
import { PlatformIcon } from './Platform';

import { StudioStatus } from './StudioStatus';

const errors: Record<string, string> = {
  oauth_cancelled: 'Authorization canceled. No accounts were added.',
  oauth_permission: 'Required access was declined or expired. Check the permissions and reconnect.',
  no_accounts: 'No eligible accounts matched. Check the account, business portfolio and permissions.',
  facebook_portfolio_access: 'Meta returned no Pages. If the Page belongs to a business portfolio, ask the Meta app admin to add business_management to the Facebook login configuration. Make sure you have a role in that portfolio and select the Page when connecting again.',
  facebook_pages_missing: 'Meta returned no Pages. Sign in with the Facebook account that manages the Page, choose its business portfolio if applicable, and select the Page when connecting again.',
  facebook_pages_ineligible: 'The Pages Meta shared lack the Page token, access tasks or per-Page permissions Knock needs. Check your access in Meta Business settings and grant access to the intended Page when connecting again.',
  instagram_accounts_missing: 'Meta shared no eligible Instagram professional accounts. Select the Instagram account and its business portfolio in the consent dialog. For a Meta app in development, the account must accept its tester invitation.',
  reconnect_account_mismatch: 'Select the original Page, Instagram account or channel to reconnect it. Use Connect to add a different account.',
  provider_unavailable: 'The provider did not return a usable response. Try connecting again. If it persists, ask the app admin to check the login configuration and redirect URL.',
  flow_expired: 'This connection request expired or was already used. Connect again.',
  manage_forbidden: 'Only business owners and admins can connect accounts.',
};
function permissions(choice: StudioAccountChoice) {
  return [
    ...choice.scopes.map((s) => s.replace('https://www.googleapis.com/auth/', '')),
    ...choice.tasks,
  ].join(', ');
}

export function AccountStatus({
  business,
  dirty,
  result,
  busy,
  setBusy,
}: {
  business: StudioBusiness;
  dirty: boolean;
  result: string | null;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const path = 'businesses/' + business.id + '/accounts';
  const [data, setData] = useState<StudioAccounts>();
  const [error, setError] = useState(
    result && result !== 'select'
      ? errors[result] ?? 'Authorization failed. Start again or check the provider configuration.'
      : '',
  );
  const [notice, setNotice] = useState('');
  const [selected, select] = useState<string[]>([]);
  const [removing, remove] = useState<StudioConnection>();
  const [revoke, setRevoke] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await studioRequest<StudioAccounts>(path));
    } catch (e) {
      setData(undefined);
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void refresh();
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setBusy(false);
        void refresh();
      }
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [refresh, setBusy]);
  const pending = data?.pending;

  async function run(operation: () => Promise<string>) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const message = await operation();
      setNotice(message);
      select([]);
      remove(undefined);
      setRevoke(false);
    } catch (e) {
      setError(errorText(e));
      remove(undefined);
      setRevoke(false);
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  async function connect(provider: StudioOAuthProvider, reconnectId?: string) {
    if (dirty || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { url } = await studioRequest<{ url: string }>(path + '/authorize', 'POST', {
        provider,
        reconnectId,
      });
      const destination = new URL(url);
      const origin = provider === 'youtube' ? 'https://accounts.google.com' : 'https://www.facebook.com';
      if (destination.origin !== origin) throw new Error();
      sessionStorage.setItem('studio-return-business', business.id);
      window.location.assign(url);
    } catch (e) {
      setBusy(false);
      setError(errorText(e));
    }
  }

  function commit(externalIds: string[]) {
    if (!pending) return;
    void run(async () => {
      await studioRequest(path + '/select', 'POST', { flowId: pending.flowId, externalIds });
      return externalIds.length
        ? 'Account access saved for ' + business.name + '.'
        : 'Selection discarded. No accounts were added.';
    });
  }
  const locked = busy || loading || !!pending || !!removing;
  return (
    <section className="connection-panel" aria-busy={loading || busy}>
      {data && !data.canManage && <p>Ask the owner or an admin to manage connections.</p>}
      {dirty && <p role="status">Save your draft before leaving Studio to authorize an account.</p>}
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? 'Checking account access…' : loading ? 'Loading connections…' : notice}</p>
      {!data && !loading && (
        <button
          className="secondary"
          onClick={() => {
            setError('');
            void refresh();
          }}
        >
          Retry
        </button>
      )}
      {pending && (
        <fieldset disabled={busy} className="connection-review">
          <legend>
            {pending.reconnect ? 'Confirm reconnection' : 'Choose accounts'} ·{' '}
            {studioLabels[pending.provider]}
          </legend>
          <p>
            Confirm by{' '}
            {new Date(pending.expiresAt).toLocaleTimeString()}.
          </p>
          {pending.choices.map((item) => {
            const connected =
              !pending.reconnect &&
              data?.accounts.some((a) => a.provider === pending.provider && a.externalId === item.externalId);
            const checked = selected.includes(item.externalId);
            return (
              <label className="connection-choice" key={item.externalId}>
                <input
                  type="checkbox"
                  disabled={connected || (!checked && selected.length >= 50)}
                  checked={checked}
                  onChange={() =>
                    select(
                      checked
                        ? selected.filter((id) => id !== item.externalId)
                        : [...selected, item.externalId],
                    )
                  }
                />
                <span>
                  {item.name} {connected && '· Already connected'}
                  <small>ID {item.externalId}</small>
                </span>
              </label>
            );
          })}
          <div className="connection-actions">
            <button className="primary" disabled={!selected.length} onClick={() => commit(selected)}>
              <Check size={16} />
              {pending.reconnect ? 'Reconnect' : 'Connect selected'}
            </button>
            <button className="quiet" onClick={() => commit([])}>
              Cancel
            </button>
          </div>
        </fieldset>
      )}
      <div className="provider-grid">
        {data?.providers.map((setup) => {
          const platform = setup.provider;
          const accounts = data.accounts.filter((account) => account.provider === platform);
          return (
            <section className="paper provider-row" key={platform}>
              <div className="provider-heading">
                <PlatformIcon platform={platform} />
                <h3>{studioLabels[platform]}</h3>
                {setup?.enabled && data.canManage ? (
                  <button
                    className="secondary"
                    disabled={locked || dirty}
                    onClick={() => void connect(setup.provider)}
                  >
                    {accounts.length ? <Plus size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
                    {accounts.length ? 'Add account' : 'Connect'}
                  </button>
                ) : (
                  <span className="label">
                    {!setup.enabled ? 'Setup required' : 'View only'}
                  </span>
                )}
              </div>
              {accounts.map((account) => (
                <div className="linked-account" key={account.id}>
                  <div className="linked-name">
                    <strong>{account.name}</strong>
                    <StudioStatus
                      label={account.status === 'connected' ? 'Connected' : account.status === 'paused' ? 'Paused' : 'Reconnect needed'}
                      tone={account.status === 'connected' ? 'success' : 'warning'}
                    />
                  </div>
                  {account.status === 'connected' && (
                    <small>{account.publishIssue ?? account.publishFormats.join(' · ')}</small>
                  )}
                  {data.canManage && account.status !== 'connected' && (
                    <button
                      className="quiet"
                      disabled={locked || dirty || !setup.enabled}
                      onClick={() => void connect(account.provider, account.id)}
                    >
                      <Link2 size={14} aria-hidden="true" /> Reconnect
                    </button>
                  )}
                  <details className="studio-disclosure">
                    <summary>Account details</summary>
                    <small>ID {account.externalId} · Checked {new Date(account.checkedAt).toLocaleString()}</small>
                    <p>{permissions(account)}</p>
                    {data.canManage &&
                      (removing?.id === account.id ? (
                        <div className="connection-review">
                          <strong>
                            Disconnect {account.name} from {business.name}?
                          </strong>
                          <p>
                            This removes the credentials from Knock. You can also remove the integration in{' '}
                            {platform === 'instagram'
                              ? 'Meta Business settings'
                              : platform === 'facebook'
                              ? 'Facebook Business Integrations'
                              : 'your Google Account'}
                            .
                          </p>
                          {account.canRevoke && (
                            <label className="connection-choice">
                              <input
                                type="checkbox"
                                checked={revoke}
                                onChange={(e) => setRevoke(e.target.checked)}
                              />
                              Also revoke access for this{' '}
                              {platform === 'youtube'
                                ? 'Google project across all its clients'
                                : 'Facebook app across its Pages'}
                              . This can affect other services.
                            </label>
                          )}
                          <div className="connection-actions">
                            <button
                              className="secondary danger"
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  const result = await studioRequest<{ revocation: string }>(
                                    path + '/' + account.id + '/disconnect',
                                    'POST',
                                    { revokeGrant: account.canRevoke && revoke },
                                  );
                                  if (result.revocation === 'manual')
                                    return 'Disconnected locally. Provider revocation could not be verified. Remove access in the provider settings.';
                                  return result.revocation === 'revoked'
                                    ? 'Disconnected and revoked provider access.'
                                    : 'Disconnected from Knock. Provider consent may still be active.';
                                })
                              }
                            >
                              Confirm disconnect
                            </button>
                            <button
                              className="quiet"
                              disabled={busy}
                              onClick={() => {
                                remove(undefined);
                                setRevoke(false);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="connection-actions">
                          <button
                            className="quiet"
                            disabled={locked || !setup?.enabled}
                            onClick={() =>
                              void run(async () => {
                                await studioRequest(path + '/' + account.id + '/check', 'POST');
                                return 'Access verified for ' + account.name + '.';
                              })
                            }
                          >
                            <RefreshCw size={14} />
                            Check access
                          </button>
                          <button
                            className="quiet"
                            disabled={locked || dirty || !setup?.enabled}
                            onClick={() => void connect(account.provider, account.id)}
                          >
                            <Link2 size={14} aria-hidden="true" /> Reconnect
                          </button>
                          <button className="quiet danger" disabled={locked} onClick={() => remove(account)}>
                            <Unplug size={14} aria-hidden="true" /> Disconnect
                          </button>
                        </div>
                      ))}
                  </details>
                </div>
              ))}
              {!accounts.length && <p className="provider-empty">No accounts connected</p>}
              {platform === 'instagram' && setup.enabled && (
                <details className="studio-disclosure">
                  <summary>Instagram permissions</summary>
                  <p>Meta may request messaging access. Knock does not read or send direct messages.</p>
                </details>
              )}
              {platform === 'youtube' && (setup.enabled || accounts.length > 0) && (
                <details className="studio-disclosure">
                  <summary>YouTube privacy &amp; terms</summary>
                  <p>
                    Knock uses YouTube API Services to verify and store your channel name and ID. Your Google
                    account ID helps prevent accidental revocation of shared access. Disconnect to delete the
                    connection or remove access in your Google Account.
                  </p>
                  <ul>
                    <li><a href="https://security.google.com/settings/security/permissions" rel="noreferrer" target="_blank">Manage Google access</a></li>
                    <li><a href="https://www.youtube.com/t/terms" rel="noreferrer" target="_blank">YouTube Terms</a></li>
                    <li><a href="https://policies.google.com/privacy" rel="noreferrer" target="_blank">Google Privacy Policy</a></li>
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
