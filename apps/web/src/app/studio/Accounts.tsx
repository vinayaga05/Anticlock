import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, Check, RefreshCw } from 'lucide-react';
import {
  studioLabels,
  studioPlatforms,
  type StudioAccountChoice,
  type StudioAccounts,
  type StudioBusiness,
  type StudioConnection,
  type StudioOAuthProvider,
} from '@anticlock/contracts/social-studio';
import { errorText, studioRequest } from './client';
import { PlatformIcon } from './Platform';

const descriptions = {
  facebook: 'Choose Pages you manage and verify your Page permissions.',
  instagram: 'Choose professional accounts from a Meta business portfolio. Facebook Page access is separate.',
  youtube: 'Choose your channel and allow offline access so Knock can recheck the connection.',
  x: 'Available for draft previews only.',
  snapchat: 'Public Profile access is required for publishing.',
};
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
    <section className="paper connection-panel" aria-busy={loading || busy}>
      <h2>{business.name}</h2>
      <p>Verify access to a Page, professional account or channel before selecting it in Composer.</p>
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
            Only selected accounts will be linked to {business.name}. Confirm before{' '}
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
                  <small>{permissions(item)}</small>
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
      {data &&
        studioPlatforms.map((platform) => {
          const setup = data.providers.find((item) => item.provider === platform);
          const accounts = data.accounts.filter((account) => account.provider === platform);
          const optionalScopes =
            setup?.requestedScopes.filter((s) => s.endsWith('upload') || s.endsWith('force-ssl')) ?? [];
          return (
            <section className="provider-row" key={platform}>
              <div className="provider-heading">
                <PlatformIcon platform={platform} />
                <div>
                  <h3>{studioLabels[platform]}</h3>
                  <p>{descriptions[platform]}</p>
                  {setup?.enabled && platform === 'instagram' && (
                    <small>
                      Meta’s setup may require messaging permission. Knock does not read or send direct
                      messages.
                    </small>
                  )}
                  {platform === 'youtube' && (setup?.enabled || accounts.length > 0) && (
                    <small>
                      Knock uses YouTube API Services to store and verify the selected channel ID and name.
                      Your Google account ID helps prevent accidental revocation of shared access. Disconnect
                      to delete this connection or{' '}
                      <a
                        href="https://security.google.com/settings/security/permissions"
                        rel="noreferrer"
                        target="_blank"
                      >
                        remove Google access
                      </a>
                      . See the{' '}
                      <a href="https://www.youtube.com/t/terms" rel="noreferrer" target="_blank">
                        YouTube Terms
                      </a>{' '}
                      and{' '}
                      <a href="https://policies.google.com/privacy" rel="noreferrer" target="_blank">
                        Google Privacy Policy
                      </a>
                      .
                    </small>
                  )}
                  {optionalScopes.length > 0 && (
                    <small>
                      Additional consent requested for{' '}
                      {optionalScopes
                        .map((s) => (s.endsWith('upload') ? 'uploads' : 'channel and comment management'))
                        .join(' and ')}
                      .
                    </small>
                  )}
                </div>
                {setup?.enabled && data.canManage ? (
                  <button
                    className="secondary"
                    disabled={locked || dirty}
                    onClick={() => void connect(setup.provider)}
                  >
                    {accounts.length ? 'Add account' : 'Connect'} <ArrowUpRight size={16} />
                  </button>
                ) : (
                  <span className="label">
                    {!setup ? 'Preview only' : !setup.enabled ? 'Setup required' : 'View only'}
                  </span>
                )}
              </div>
              {accounts.map((account) => (
                <div className="linked-account" key={account.id}>
                  <div className="linked-name">
                    <strong>{account.name}</strong>
                    <span className="label">
                      {account.status === 'connected'
                        ? 'Connected'
                        : account.status === 'paused'
                        ? 'Paused'
                        : 'Needs reconnect'}
                    </span>
                  </div>
                  <small>
                    ID {account.externalId} · Checked {new Date(account.checkedAt).toLocaleString()}
                  </small>
                  <small>
                    {account.status !== 'connected'
                      ? 'Restore access to use this account in Composer.'
                      : account.publishIssue ?? 'Formats · ' + account.publishFormats.join(', ')}
                  </small>
                  <details>
                    <summary>Granted permissions</summary>
                    <p>{permissions(account)}</p>
                  </details>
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
                          Reconnect
                        </button>
                        <button className="quiet danger" disabled={locked} onClick={() => remove(account)}>
                          Disconnect
                        </button>
                      </div>
                    ))}
                </div>
              ))}
            </section>
          );
        })}
    </section>
  );
}
