'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './referral.module.css';

export function ReferralCode({
  code,
  trackOpen,
}: {
  code: string;
  trackOpen: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const recordedCode = useRef<string>(null);
  const [feedback, setFeedback] = useState<'copied' | 'manual' | null>(null);

  useEffect(() => {
    if (!trackOpen) return;
    function recordOpen() {
      if (
        document.visibilityState !== 'visible' ||
        recordedCode.current === code
      )
        return;
      recordedCode.current = code;
      void fetch(`/api/referrals/${encodeURIComponent(code)}/open`, {
        method: 'POST',
        keepalive: true,
      }).catch(() => {});
    }

    recordOpen();
    document.addEventListener('visibilitychange', recordOpen);
    return () => document.removeEventListener('visibilitychange', recordOpen);
  }, [code, trackOpen]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('copied');
    } catch {
      field.current?.focus();
      field.current?.select();
      setFeedback('manual');
    }
  }

  return (
    <div className={styles.codeCard}>
      <div className={styles.codeRow}>
        <label className={styles.codeLabel}>
          Referral code
          <input ref={field} readOnly value={code} spellCheck={false} />
        </label>
        <button
          className={`${styles.button} ${styles.copy}`}
          type="button"
          onClick={copy}
        >
          {feedback === 'copied' ? (
            <Check size={18} aria-hidden="true" />
          ) : (
            <Copy size={18} aria-hidden="true" />
          )}
          {feedback === 'copied' ? 'Copied' : 'Copy code'}
        </button>
      </div>
      <p className={styles.feedback} role="status">
        {feedback === 'copied' && 'Referral code copied.'}
        {feedback === 'manual' &&
          'Use your browser’s copy command to copy the selected code.'}
      </p>
    </div>
  );
}
