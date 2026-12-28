import { useEffect, useRef, useState } from 'react';
import { Building2, Search } from 'lucide-react';
import type { SocialInboxPost } from '@anticlock/contracts/social-inbox';
import { errorText, studioRequest } from './client';
import styles from './socialInbox.module.css';

type Business = { id: string; name: string };

export function SocialInboxAssign({
  businessPath,
  post,
  close,
  onSaved,
}: {
  businessPath: string;
  post: SocialInboxPost;
  close: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [businesses, setBusinesses] = useState<Business[]>();
  const [choice, choose] = useState<Business>();
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, []);

  async function search() {
    const value = query.trim();
    if (value.length < 2 || searching || saving) return;
    setSearching(true);
    setFailure('');
    setBusinesses(undefined);
    choose(undefined);
    try {
      const result = await studioRequest<{ businesses: Business[] }>(
        businessPath + '/assignment-businesses?q=' + encodeURIComponent(value),
      );
      setBusinesses(result.businesses);
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setSearching(false);
    }
  }

  async function assign(businessId: string | null) {
    if (saving) return;
    setSaving(true);
    setFailure('');
    try {
      await studioRequest(businessPath + '/posts/' + post.id + '/assignment', 'PUT', { businessId });
      onSaved();
      close();
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="studio-reply-dialog"
      aria-labelledby="studio-assign-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="reply-heading">
        <h2 id="studio-assign-heading"><Building2 size={18} aria-hidden="true" /> Assign business</h2>
      </div>
      <p>{post.postTitle || 'Published post'}</p>
      {post.assignedBusinessName && <p>Assigned to {post.assignedBusinessName}</p>}
      <p>The assigned business can view this post’s comments in Knock.</p>
      <form
        className={styles.search}
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <label>
          Business name
          <input
            autoFocus
            type="search"
            maxLength={80}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setBusinesses(undefined);
              choose(undefined);
            }}
            disabled={searching || saving}
          />
        </label>
        <button type="submit" className="secondary" disabled={searching || saving || query.trim().length < 2}>
          <Search size={16} aria-hidden="true" /> Search
        </button>
      </form>
      {searching && <p role="status">Searching…</p>}
      {businesses && (
        businesses.length > 0 ? (
          <fieldset className={styles.choices} disabled={saving}>
            <legend>Choose a business</legend>
            {businesses.map((item) => (
              <label key={item.id}>
                <input
                  type="radio"
                  name="assigned-business"
                  checked={choice?.id === item.id}
                  onChange={() => choose(item)}
                />
                <span>
                  {item.name}
                  {businesses.some((other) => other.id !== item.id && other.name === item.name) && (
                    <small>ID {item.id}</small>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        ) : <p role="status">No matching businesses</p>
      )}
      {failure && <p role="alert">{failure}</p>}
      <div className="reply-actions">
        {post.assignedBusinessId && (
          <button
            className="quiet"
            type="button"
            disabled={saving}
            onClick={() => {
              if (window.confirm('Remove this post from ' + (post.assignedBusinessName ?? 'the assigned business') + '?'))
                void assign(null);
            }}
          >
            Remove assignment
          </button>
        )}
        <button className="secondary" type="button" disabled={saving} onClick={close}>Cancel</button>
        <button
          className="primary"
          type="button"
          disabled={saving || !choice || post.assignedBusinessId === choice.id}
          onClick={() => { if (choice) void assign(choice.id); }}
        >
          {saving ? 'Saving…' : 'Save assignment'}
        </button>
      </div>
    </dialog>
  );
}
