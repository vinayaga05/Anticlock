'use client';

import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import { errorLabel, listingPath, type Kind } from './managementApi';
import styles from './management.module.css';

const maxFileBytes = 1024 * 1024;
const importLabels = {
  ready: 'Ready to add',
  duplicate: 'Already exists',
  invalid: 'Invalid',
  created: 'Added as hidden',
  failed: 'Could not add',
} as const;

type ImportRow = {
  line: number;
  name?: string;
  district?: string;
  status: keyof typeof importLabels;
  message?: string;
};

type ImportResponse = { rows: ImportRow[]; maxRows: number };

export function ImportData({ kind, onSaved, onClose }: {
  kind: Kind;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [fileError, setFileError] = useState('');
  const [readingFile, setReadingFile] = useState(false);
  const [preview, setPreview] = useState<ImportResponse>();
  const [result, setResult] = useState<ImportResponse>();
  const [lines, setLines] = useState<number[]>([]);
  const request = useMutation({
    mutationFn: (variables: { mode: 'preview' | 'apply'; lines?: number[] }) => {
      const body = JSON.stringify({ text, ...variables });
      if (new TextEncoder().encode(body).byteLength > maxFileBytes) {
        throw new Error('Split this import into smaller batches. Each request must fit within 1 MiB.');
      }
      return apiFetch<ImportResponse>(listingPath(kind) + '/import', { method: 'POST', body });
    },
    onSuccess: (response, variables) => {
      if (variables.mode === 'preview') {
        setPreview(response);
        setLines(response.rows.filter(row => row.status === 'ready').map(row => row.line));
        setResult(undefined);
      } else {
        setResult(response);
        setLines([]);
        if (response.rows.some(row => row.status === 'created')) onSaved();
      }
    },
  });
  const rows = result?.rows ?? preview?.rows ?? [];
  const readyLines = preview?.rows.filter(row => row.status === 'ready').map(row => row.line) ?? [];

  function update(value: string) {
    request.reset();
    setText(value);
    setFileError('');
    setPreview(undefined);
    setResult(undefined);
    setLines([]);
  }

  async function read(file?: File) {
    if (!file) return;
    if (file.size > maxFileBytes) {
      setFileError('Choose a JSONL file up to 1 MiB.');
      return;
    }
    setReadingFile(true);
    try {
      update(await file.text());
    } catch {
      setFileError('Could not read this file.');
    } finally {
      setReadingFile(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFileError('');
    if (text.trim()) request.mutate({ mode: 'preview' });
  }

  function toggle(line: number) {
    setLines(current => current.includes(line) ? current.filter(n => n !== line) : [...current, line]);
  }

  return (
    <section className={styles.taskPanel} aria-labelledby="import-data-title">
      <header className={styles.sectionHeader}>
        <div>
          <h2 id="import-data-title">Import listings</h2>
          <p className="muted">Upload an authorized snapshot or paste JSONL. Use one listing per line, up to 100 per batch.</p>
        </div>
        <button type="button" className="btn secondary" disabled={request.isPending || readingFile} aria-label="Close import" onClick={onClose}><Icon name="close" size={16} /></button>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={request.isPending || readingFile} className={styles.taskFields} aria-label="Import source">
          <div className={styles.formGrid}>
            <label className={styles.wideField}>Choose a JSONL file
              <input type="file" accept=".jsonl,.ndjson,application/x-ndjson" onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                void read(file);
              }} />
            </label>
            <label className={styles.wideField}>JSONL
              <textarea value={text} onChange={event => update(event.target.value)} rows={5} required spellCheck={false} />
            </label>
          </div>
          <details className={styles.products}>
            <summary>Required fields for a new listing</summary>
            <p className="muted">
              Include <code>name</code>, <code>district</code>, <code>category</code>, <code>sourceName</code>,{' '}
              <code>sourceUrl</code> and <code>license</code>. {kind === 'shop'
                ? <>A shop needs verified <code>latitude</code> and <code>longitude</code>.</>
                : <>A service business needs its Needs category IDs in <code>serviceCategoryIds</code>.</>}
            </p>
          </details>
          <div className={styles.buttons}>
            <button type="submit" className="btn secondary" disabled={request.isPending || readingFile || !text.trim()}>
              <Icon name="eye" size={16} /> {request.isPending ? 'Working…' : 'Preview import'}
            </button>
          </div>
        </fieldset>
      </form>
      {fileError && <p className="notice error" role="alert">{fileError}</p>}
      {request.isError && <p className="notice error" role="alert">{errorLabel(request.error)}</p>}
      {rows.length > 0 && (
        <div className={styles.taskResults}>
          {result ? <p role="status" className="notice">
            {rows.filter(row => row.status === 'created').length} added as hidden · {rows.length} processed
          </p> : <p className="muted">Selected new listings will be hidden from the app until reviewed and published.</p>}
          <div className="table-wrap">
            <table className="table" aria-label={result ? 'Import results' : 'Import preview'}>
              <thead><tr>{!result && <th>
                <input type="checkbox" aria-label="Select all ready import rows"
                  checked={!!readyLines.length && lines.length === readyLines.length}
                  disabled={request.isPending || !readyLines.length}
                  onChange={event => setLines(event.target.checked ? readyLines : [])} />
              </th>}<th>Line</th><th>Business</th><th>Status</th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.line}>
                {!result && <td>{row.status === 'ready' && <input type="checkbox" aria-label={`Select line ${row.line}`} checked={lines.includes(row.line)} disabled={request.isPending} onChange={() => toggle(row.line)} />}</td>}
                <td>{row.line}</td>
                <td>{row.name || '—'} {row.district && <div className="muted">{row.district}</div>}</td>
                <td>{importLabels[row.status]} {row.message && <div className="muted">{row.message}</div>}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {!result && <button type="button" className="btn" disabled={!lines.length || request.isPending}
            onClick={() => request.mutate({ mode: 'apply', lines })}>
            <Icon name="plus" size={16} /> Add {lines.length} hidden {lines.length === 1 ? 'listing' : 'listings'}
          </button>}
        </div>
      )}
      {preview && !rows.length && <p role="status" className="notice">The import contains no listings.</p>}
    </section>
  );
}
