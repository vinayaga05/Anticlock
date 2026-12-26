'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { errorText, studioRequest, StudioError } from '../studio/client';

type Invitation = { businessName: string; verifyYouTube: boolean; openKnockUrl: string };
type Consent = { id: string; businessName: string; expiresAt: string };
const inviteKey = 'knock-contact-invite';
const resultKey = 'knock-contact-result';
const verificationMessages: Record<string, string> = {
  verification_failed: 'YouTube verification didn’t finish. Try again.',
  verification_canceled: 'YouTube verification was canceled.',
  channel_mismatch: 'Select the YouTube channel that posted the comment.',
};

function contactRequest<T>(action: string, body?: Record<string, unknown>) {
  return studioRequest<T>('social-contact/' + action, body ? 'POST' : 'GET', body);
}

function ContactLogin({ onSignIn }: { onSignIn: () => Promise<void> }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const deviceId = localStorage.getItem('studio-device') || crypto.randomUUID();
      localStorage.setItem('studio-device', deviceId);
      const phoneDetails = { phone: '+91' + phone, deviceId };
      if (!challenge) {
        const result = await studioRequest<{ requestId: string }>('otp/send', 'POST', phoneDetails);
        setChallenge(result.requestId);
      } else {
        await studioRequest('otp/verify', 'POST', { ...phoneDetails, requestId: challenge, code });
        await onSignIn();
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="contact-form" onSubmit={submit}>
      <h2>{challenge ? 'Check your phone' : 'Sign in to Knock'}</h2>
      {challenge ? (
        <label>
          Verification code
          <input
            key="code"
            required
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
          />
        </label>
      ) : (
        <label>
          Mobile number
          <span className="phone">
            <span>+91</span>
            <input
              key="phone"
              required
              type="tel"
              autoComplete="tel-national"
              inputMode="numeric"
              pattern="[6-9][0-9]{9}"
              maxLength={10}
              value={phone}
              onChange={(event) => setPhone(event.target.value.replace(/\D/g, ''))}
            />
          </span>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="contact-actions">
        <button className="primary" disabled={busy}>
          {challenge ? 'Verify code' : 'Send code'}
        </button>
        {challenge && (
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => {
              setChallenge('');
              setCode('');
              setError('');
            }}
          >
            Change number
          </button>
        )}
      </div>
    </form>
  );
}

export function SocialContact() {
  const [token, setToken] = useState<string>();
  const [invitation, setInvitation] = useState<Invitation>();
  const [signedIn, setSignedIn] = useState<boolean>();
  const [verified, setVerified] = useState(false);
  const [optedIn, setOptedIn] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);
  const [consents, setConsents] = useState<Consent[]>([]);

  const loadAccount = useCallback(async (invite?: string) => {
    try {
      const response = await contactRequest<{ items: Consent[] }>('consents');
      setSignedIn(true);
      setConsents(response.items);
      if (invite) {
        const proof = await contactRequest<{ verified: boolean }>('proof', { token: invite });
        setVerified(proof.verified);
      }
    } catch (failure) {
      if (failure instanceof StudioError && failure.status === 401) {
        setSignedIn(false);
        setConsents([]);
        setVerified(false);
      } else {
        setError(errorText(failure));
      }
    }
  }, []);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const entry = hash.get('invite');
    if (entry && /^[A-Za-z0-9_-]{43}$/.test(entry)) sessionStorage.setItem(inviteKey, entry);
    if (hash.has('invite')) window.history.replaceState(null, '', '/social-contact');
    const invite = sessionStorage.getItem(inviteKey) || undefined;
    const result = sessionStorage.getItem(resultKey);
    sessionStorage.removeItem(resultKey);
    if (result && verificationMessages[result]) setError(verificationMessages[result]);
    setToken(invite);
    if (invite) {
      void contactRequest<Invitation>('preview', { token: invite })
        .then(setInvitation)
        .catch((failure) => {
          sessionStorage.removeItem(inviteKey);
          setToken(undefined);
          setError(errorText(failure));
        });
    }
    void loadAccount(invite);
  }, [loadAccount]);

  async function verify() {
    if (!token) return;
    setWorking(true);
    setError('');
    try {
      const result = await contactRequest<{ authorizeUrl: string }>('authorize', { token });
      const destination = new URL(result.authorizeUrl);
      if (
        destination.origin !== 'https://accounts.google.com' ||
        destination.pathname !== '/o/oauth2/v2/auth'
      )
        throw new Error('Unexpected verification destination');
      window.location.assign(destination.toString());
    } catch (failure) {
      setError(errorText(failure));
      setWorking(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!token || !optedIn || !verified || working) return;
    setWorking(true);
    setError('');
    try {
      await contactRequest('consent', { token, optedIn: true });
      setStatus('Contact permission saved.');
      sessionStorage.removeItem(inviteKey);
      setToken(undefined);
      setVerified(false);
      setOptedIn(false);
      await loadAccount();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setWorking(false);
    }
  }

  async function revoke(consentId: string) {
    setWorking(true);
    setError('');
    try {
      await contactRequest('revoke', { consentId });
      setStatus('Contact permission removed.');
      await loadAccount();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="studio">
      <section className="paper contact-shell" aria-label="Knock contact permissions">
        <div className="contact-title">
          <ShieldCheck aria-hidden size={25} />
          <h1>Knock contact permissions</h1>
        </div>
        {invitation && (
          <section className="contact-invitation" aria-label="Contact invitation">
            <h2>{invitation.businessName}</h2>
            <p>Open this business in the Knock app to start a conversation.</p>
            <a href={invitation.openKnockUrl} className="contact-open">
              Open in Knock <ArrowUpRight aria-hidden size={16} />
            </a>
            {invitation.verifyYouTube && token && (
              <p>
                To let this business contact you about your YouTube comments, sign in to Knock and verify the
                channel you used.
              </p>
            )}
          </section>
        )}
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        {signedIn === false && <ContactLogin onSignIn={() => loadAccount(token)} />}
        {signedIn === true &&
          invitation?.verifyYouTube &&
          token &&
          (verified ? (
            <form className="contact-form" onSubmit={confirm}>
              <h2>YouTube channel verified</h2>
              <label className="contact-check">
                <input
                  type="checkbox"
                  checked={optedIn}
                  onChange={(event) => setOptedIn(event.target.checked)}
                />
                <span>
                  Allow {invitation.businessName} to send me private Knock messages about my comments on its
                  YouTube channel.
                </span>
              </label>
              <p>This permission expires after 29 days. You can remove it here at any time.</p>
              <button className="primary" disabled={!optedIn || working}>
                Allow private contact
              </button>
            </form>
          ) : (
            <button className="primary contact-verify" disabled={working} onClick={() => void verify()}>
              Verify my YouTube channel
            </button>
          ))}
        {signedIn === true && (
          <section className="contact-form" aria-label="Manage contact permissions">
            <h2>Your active permissions</h2>
            {!consents.length && <p>You have no active private contact permissions.</p>}
            {consents.length > 0 && (
              <ul className="contact-consents">
                {consents.map((consent) => (
                  <li key={consent.id}>
                    <div>
                      <strong>{consent.businessName}</strong>
                      <small>Expires {new Date(consent.expiresAt).toLocaleDateString()}</small>
                    </div>
                    <button
                      className="secondary"
                      type="button"
                      disabled={working}
                      onClick={() => void revoke(consent.id)}
                      aria-label={'Remove contact permission for ' + consent.businessName}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p>
              <a
                className="contact-open"
                href="https://myaccount.google.com/connections"
                target="_blank"
                rel="noopener noreferrer"
              >
                Manage Google access <ArrowUpRight aria-hidden size={14} />
              </a>
            </p>
          </section>
        )}
      </section>
    </main>
  );
}
