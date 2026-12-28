'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  FilePenLine,
  Inbox,
  LogOut,
  PanelsTopLeft,
  Plus,
  Monitor,
  UsersRound,
  FolderOpen,
} from 'lucide-react';
import {
  studioLabels,
  studioPlatforms,
  type StudioBusiness,
  type StudioDraft,
  type StudioDraftSummary,
} from '@anticlock/contracts/social-studio';
import { errorText, studioRequest, StudioError } from './client';
import { PlatformIcon } from './Platform';
import { AccountStatus } from './Accounts';
import { Composer } from './Composer';
import { Publications } from './Publications';
import { SocialInbox } from './SocialInbox';
import { BrowserAgent } from './BrowserAgent';

function Brand() {
  return (
    <a className="brand" href="/" aria-label="Knock home">
      <Image src="/brand/logo-square.png" width={36} height={36} alt="" priority unoptimized />
      Knock <span>Social Studio</span>
    </a>
  );
}

function Login({ signedIn }: { signedIn: () => void }) {
  const passwordLogin = process.env.NEXT_PUBLIC_SOCIAL_STUDIO_PASSWORD_LOGIN === 'true';
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (passwordLogin) {
        await studioRequest('studio-password/login', 'POST', { username, password });
        signedIn();
        return;
      }
      const deviceId = localStorage.getItem('studio-device') || crypto.randomUUID();
      localStorage.setItem('studio-device', deviceId);
      const data = { phone: '+91' + phone, deviceId };
      if (!challenge) {
        const result = await studioRequest<{ requestId: string }>('otp/send', 'POST', data);
        setChallenge(result.requestId);
      } else {
        await studioRequest('otp/verify', 'POST', { ...data, requestId: challenge, code });
        signedIn();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="welcome">
      <div className="login">
        <Brand />
        <form onSubmit={submit}>
          <span className="eyebrow">Business workspace</span>
          <h1>{passwordLogin ? 'Sign in to Studio' : challenge ? 'Check your phone' : 'Sign in to Studio'}</h1>
          <p>
            {passwordLogin
              ? 'Use the staging Studio credentials.'
              : challenge
              ? 'Enter the six-digit code sent to +91 ' + phone + '.'
              : 'Use the mobile number linked to your Knock business profile.'}
          </p>
          {passwordLogin ? (
            <>
              <label>
                Username
                <input autoFocus required autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
              </label>
              <label>
                Password
                <input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
            </>
          ) : challenge ? (
            <label>
              Verification code
              <input
                autoFocus
                key="otp"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </label>
          ) : (
            <label>
              Mobile number
              <span className="phone">
                <span>+91</span>
                <input
                  required
                  type="tel"
                  autoComplete="tel-national"
                  inputMode="numeric"
                  pattern="[6-9][0-9]{9}"
                  maxLength={10}
                  placeholder="10-digit number"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                />
              </span>
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? 'Please wait…' : passwordLogin ? 'Sign in' : challenge ? 'Verify and sign in' : 'Send code'} <ArrowRight size={18} />
          </button>
          {!passwordLogin && challenge && (
            <button
              className="quiet"
              disabled={busy}
              type="button"
              onClick={() => {
                setChallenge('');
                setCode('');
                setError('');
              }}
            >
              Change number or resend code
            </button>
          )}
        </form>
        <p className="small">Access is limited to business owners, admins and content creators.</p>
      </div>
      <aside className="cover">
        <div className="illustration" aria-hidden="true">
          <div className="art-sheet">
            <div className="art-image">
              <i />
            </div>
            <div className="art-copy" />
            <div className="art-copy short" />
          </div>
          <div className="art-networks">
            {studioPlatforms.map((platform) => (
              <PlatformIcon key={platform} platform={platform} />
            ))}
          </div>
          <div className="art-tick">
            <Check size={38} strokeWidth={3} />
          </div>
        </div>
        <div>
          <h2>One draft, five previews.</h2>
          <p>Bring your media and copy together, then tailor each version with your team.</p>
        </div>
      </aside>
    </div>
  );
}

export function Studio() {
  const [businesses, setBusinesses] = useState<StudioBusiness[]>();
  const [state, setState] = useState<'loading' | 'login' | 'error' | 'ready'>('loading');
  const [error, setError] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    setState('loading');
    try {
      const result = await studioRequest<{ businesses: StudioBusiness[] } | { signedIn: false }>(
        'businesses',
      );
      if (signal?.aborted) return;
      if ('signedIn' in result) {
        setState('login');
        return;
      }
      setBusinesses(result.businesses);
      setState('ready');
    } catch (e) {
      if (signal?.aborted) return;
      setError(errorText(e));
      setState(e instanceof StudioError && e.status === 401 ? 'login' : 'error');
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const expire = () => {
      setBusinesses(undefined);
      setState('login');
    };
    window.addEventListener('studio-expired', expire);
    void load(controller.signal);
    return () => {
      controller.abort();
      window.removeEventListener('studio-expired', expire);
    };
  }, [load]);
  async function logout() {
    setState('loading');
    setBusinesses(undefined);
    try {
      await studioRequest('logout', 'POST');
      setState('login');
    } catch (e) {
      setError(errorText(e));
      setState('error');
    }
  }
  if (state === 'login') return <Login signedIn={() => void load()} />;
  if (state === 'ready' && businesses?.length) return <Workspace businesses={businesses} logout={logout} />;
  return (
    <div className="center paper">
      <Brand />
      {state === 'loading' ? (
        <p role="status">Opening your workspace…</p>
      ) : (
        <>
          <p role="status">
            {state === 'error'
              ? error
              : 'No eligible businesses. Ask the owner for publishing access or finish setting up your business in Knock.'}
          </p>
          <button className="primary" onClick={() => void load()}>
            Try again
          </button>
          <button className="quiet" onClick={logout}>
            Sign out
          </button>
        </>
      )}
    </div>
  );
}

const sections = {
  Composer: FilePenLine,
  Publishing: CalendarDays,
  'Social Inbox': Inbox,
  'Connected Accounts': UsersRound,
  'Browser Agent': Monitor,
};
type Section = keyof typeof sections;
const navLabels: Record<Section, string> = {
  Composer: 'Composer',
  Publishing: 'Publishing',
  'Social Inbox': 'Inbox',
  'Connected Accounts': 'Accounts',
  'Browser Agent': 'Browser Agent',
};

function Workspace({ businesses, logout }: { businesses: StudioBusiness[]; logout: () => void }) {
  // This component mounts only after the authenticated client-side business lookup.
  const [returned] = useState(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    return { result: hash.get('oauth'), business: hash.get('business') };
  });
  useEffect(() => {
    if (returned.result) window.history.replaceState(null, '', '/studio');
  }, [returned]);
  const [business, select] = useState(businesses.find((b) => b.id === returned.business) ?? businesses[0]);
  const [section, show] = useState<Section>(returned.result ? 'Connected Accounts' : 'Composer');
  const [oauthResult, setOAuthResult] = useState(returned.result);
  const [draft, setDraft] = useState<StudioDraft>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState(0);
  useEffect(() => {
    if (!dirty && (!busy || section === 'Connected Accounts')) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty, busy, section]);
  function canReset() {
    return !busy && (!dirty || window.confirm('Discard your unsaved changes?'));
  }
  function open(next?: StudioDraft) {
    if (!canReset()) return;
    setDraft(next);
    setDirty(false);
    setEditor((value) => value + 1);
    show('Composer');
    window.scrollTo(0, 0);
  }
  return (
    <>
      <header>
        <div className="bar shell">
          <Brand />
          <div className="switcher">
            <Building2 size={17} />
            <select
              aria-label="Business"
              disabled={busy}
              value={business.id}
              onChange={(e) => {
                if (!canReset()) return;
                setOAuthResult(null);
                select(businesses.find((b) => b.id === e.target.value)!);
                setDirty(false);
                setDraft(undefined);
                if (section !== 'Social Inbox') show('Composer');
              }}
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </div>
          <button
            className="quiet logout"
            aria-label="Sign out"
            title="Sign out"
            disabled={busy}
            onClick={() => canReset() && logout()}
          >
            <LogOut size={18} />
          </button>
        </div>
        <nav className="shell" aria-label="Studio">
          {(Object.keys(sections) as Section[]).map((key) => {
            const Icon = sections[key];
            return (
              <button
                key={key}
                aria-current={section === key ? 'page' : undefined}
                disabled={busy}
                onClick={() => {
                  setOAuthResult(null);
                  show(key);
                  window.scrollTo(0, 0);
                }}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{navLabels[key]}</span>
              </button>
            );
          })}
        </nav>
      </header>
      <div className="shell workspace" key={business.id}>
        <div className="heading">
          <h1>{section === 'Composer' ? (draft ? 'Edit draft' : 'Create post') : navLabels[section]}</h1>
          {(section !== 'Composer' || dirty || draft) && (
            <button className="secondary" disabled={busy} onClick={() => open()}>
              <Plus size={17} />
              New draft
            </button>
          )}
        </div>
        <div hidden={section !== 'Composer'}>
          <Composer
            key={editor}
            active={section === 'Composer'}
            business={business}
            initial={draft}
            onSave={setDraft}
            onManageAccounts={() => {
              show('Connected Accounts');
              window.scrollTo(0, 0);
            }}
            onPublished={() => {
              show('Publishing');
              window.scrollTo(0, 0);
            }}
            dirty={dirty}
            setDirty={setDirty}
            busy={busy}
            setBusy={setBusy}
          />
        </div>
        {section === 'Publishing' && (
          <div className="publishing-library">
            <Publications business={business.id} />
            <Library business={business.id} open={open} />
          </div>
        )}
        {section === 'Connected Accounts' && (
          <AccountStatus
            business={business}
            dirty={dirty}
            result={oauthResult}
            busy={busy}
            setBusy={setBusy}
          />
        )}
        {section === 'Social Inbox' && <SocialInbox business={business} />}
        {section === 'Browser Agent' && <BrowserAgent business={business.id} canManage={business.role === 'owner' || business.role === 'admin'} />}
      </div>
    </>
  );
}

function Library({ business, open }: { business: string; open: (draft?: StudioDraft) => void }) {
  const [rows, setRows] = useState<StudioDraftSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const path = 'businesses/' + business + '/drafts';
  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true);
      setError('');
      try {
        const result = await studioRequest<{ drafts: StudioDraftSummary[]; next: string | null }>(
          path + (cursor ? '?before=' + cursor : ''),
        );
        setRows((previous) => (cursor ? [...previous, ...result.drafts] : result.drafts));
        setNext(result.next);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [path],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function edit(id: string) {
    setBusy(true);
    setError('');
    try {
      const result = await studioRequest<StudioDraft>(path + '/' + id);
      if (active.current) open(result);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="paper">
      <h2><FolderOpen size={19} aria-hidden="true" /> Drafts</h2>
      {rows.map((row) => (
        <button className="draft" disabled={busy} key={row.id} onClick={() => void edit(row.id)}>
          <span>
            <strong>{row.title}</strong>
            <small>
              {new Date(row.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
            </small>
          </span>
          <span className="networks">
            {row.platforms.map((platform) => (
              <span key={platform} aria-label={studioLabels[platform]}>
                <PlatformIcon platform={platform} />
              </span>
            ))}
          </span>
          <ArrowRight size={16} />
        </button>
      ))}
      {busy && <p role="status">Loading…</p>}
      {!busy && error && (
        <>
          <p role="alert">{error}</p>
          <button className="quiet" onClick={() => void load()}>
            Refresh drafts
          </button>
        </>
      )}
      {!busy && !error && !rows.length && (
        <div className="empty">
          <PanelsTopLeft size={32} />
          <h2>No drafts yet</h2>
          <button className="secondary" onClick={() => open()}>
            Create a draft
          </button>
        </div>
      )}
      {next && (
        <button className="quiet" disabled={busy} onClick={() => void load(next)}>
          Load more
        </button>
      )}
    </section>
  );
}
