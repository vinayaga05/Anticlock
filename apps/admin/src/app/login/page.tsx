'use client';

import Image from 'next/image';
import { type FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from './login.module.css';

export default function LoginPage() {
  const { login, user, loading } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) router.replace('/');
  }, [loading, user, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(email, password);
      router.replace('/');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to sign in',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.brandPanel}>
        <div className={styles.brand}>
          <Image src="/brand/logo.png" alt="" width={46} height={46} />
          <span>Knock <small>Admin workspace</small></span>
        </div>
        <div className={styles.art} aria-hidden="true">
          <div className={styles.clock}>
            <span className={styles.clockHands} />
            <span className={styles.clockCenter} />
          </div>
        </div>
      </div>
      <div className={styles.content}>
        <form className={styles.form} onSubmit={onSubmit}>
          <header className={styles.formHeader}>
            <span className={styles.formIcon}><Icon name="shield" size={23} /></span>
            <h1>Sign in</h1>
            <p>Use your Knock admin account.</p>
          </header>
          {error && <div className={styles.error} role="alert">{error}</div>}
          <div className="field">
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className={styles.passwordField}>
              <input
                id="password"
                type={passwordVisible ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
              <button
                className={styles.passwordToggle}
                type="button"
                onClick={() => setPasswordVisible(visible => !visible)}
                aria-label={passwordVisible ? 'Hide password' : 'Show password'}
              >
                {passwordVisible ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          <button className={`btn ${styles.submit}`} type="submit" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
            <Icon name="arrow-right" size={17} />
          </button>
        </form>
      </div>
    </main>
  );
}
