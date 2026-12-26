import { useId, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  parseStudioSuggestion,
  studioSuggestionLimits,
} from '@anticlock/contracts/social-studio-suggestions';
import styles from './suggestions.module.css';

type Props = {
  kind: 'hashtags' | 'keywords';
  value: string[];
  inherited?: boolean;
  onChange: (values: string[]) => void;
  onReset?: () => void;
};

export function MetadataListField({ kind, value, inherited, onChange, onReset }: Props) {
  const [editing, setEditing] = useState<{ basis: string; input: string }>();
  const [error, setError] = useState('');
  const id = useId();
  const hashtags = kind === 'hashtags';
  const rendered = value.join(hashtags ? ' ' : ', ');
  const label = hashtags ? 'Hashtags' : 'Keywords for YouTube tags';
  const help = hashtags
    ? 'Enter up to 12 hashtags, separated by spaces. Start each with #.'
    : 'Enter up to 12 keywords or phrases, separated by commas.';

  function apply() {
    if (!editing) return;
    if (editing.basis !== rendered) {
      setError('This field changed while you were editing. Reopen it to review the latest values.');
      return;
    }
    const input = editing.input.trim();
    const valid = input ? parseStudioSuggestion(kind, input, { platform: 'shared' }) : '';
    if (valid === null) {
      setError(help);
      return;
    }
    onChange(valid ? valid.split(hashtags ? ' ' : ', ') : []);
    setEditing(undefined);
    setError('');
  }

  return (
    <div className={styles.metadata}>
      {editing ? (
        <>
          <label htmlFor={id}>{label}</label>
          <textarea
            id={id}
            rows={2}
            value={editing.input}
            aria-describedby={id + '-help'}
            maxLength={studioSuggestionLimits[kind]}
            onChange={(event) => {
              setEditing({ ...editing, input: event.target.value });
              setError('');
            }}
          />
          <small id={id + '-help'}>{help}</small>
          {error && <p role="alert">{error}</p>}
          <div className={styles.controls}>
            <button type="button" className="secondary" onClick={apply}>
              Use {kind}
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setEditing(undefined);
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            <strong>{label}</strong>
            {inherited && <span className="hint">Shared</span>}
          </p>
          {rendered && <small>{rendered}</small>}
          <div className={styles.controls}>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setEditing({ basis: rendered, input: rendered });
                setError('');
              }}
            >
              Edit {kind}
            </button>
            {!inherited && onReset && (
              <button type="button" className="quiet" onClick={onReset}>
                <RotateCcw size={14} /> Reset {kind} to shared
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
