'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api';
import ui from './discovery.module.css';
import styles from './doctorImports.module.css';

const base = '/admin/provider-discovery/doctor-import';
const queryKey = ['doctor-imports'] as const;
const cityArea = 'py-pdy-city';
const pageSize = 25;
const maxRecords = 1000;
const maxPromptLength = 2000;
const maxInstructionsLength = 6000;

type Page<T> = { data: T[]; nextOffset: number | null };

type Source = {
  id: string;
  label: string;
  enabled: boolean;
  sourceType: number;
};
type Settings = { instructions: string; sources: Source[] };
export const doctorImportSettingsQuery = queryOptions({
  queryKey: [...queryKey, 'settings'],
  queryFn: ({ signal }) => apiFetch<Settings>(base + '/settings', { signal }),
  staleTime: 60_000,
});
type Area = { id: string; name: string; kind: string };
type RunInput = {
  sourceId: string;
  areaId: string;
  city: string;
  state: string;
  area?: string;
  specialty?: string;
  prompt?: string;
  records?: unknown[];
};
type Run = {
  id: string;
  sourceId: string;
  sourceType: number;
  status: string;
  createdAt: string;
  finishedAt: string | null;
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  possibleDuplicates: number;
  invalid: number;
  failed: number;
  error: string | null;
};
type RunItem = {
  name: string | null;
  doctorId: string | null;
  outcome: string;
  reason: string | null;
  reviewResolution?: Decision['action'] | null;
};
type RunDetails = Run & {
  areaId?: string;
  city?: string;
  area?: string;
  state?: string;
  specialty?: string;
  prompt?: string;
  instructions?: string;
  items: RunItem[];
  nextOffset: number | null;
};
type DoctorMatch = { id: string; name: string; address: string | null; specialty: string | null };
type Duplicate = {
  id: string;
  runId: string;
  name: string;
  record: Record<string, unknown>;
  reason: string;
  matches: DoctorMatch[];
  createdAt: string;
};
type Decision = { action: 'link' | 'create' | 'dismiss'; doctorId?: string };
type Provenance = {
  createdAt: string;
  updatedAt: string;
  lastSyncedAt: string;
  sources: {
    sourceId: string;
    sourceType: number;
    sourceLabel: string;
    sourceRef: string;
    sourceUrl: string | null;
    permissionRef: string;
    firstImportedAt: string;
    lastSyncedAt: string;
  }[];
};

const counters = [
  ['received', 'Received'],
  ['created', 'Created'],
  ['updated', 'Updated'],
  ['unchanged', 'Unchanged'],
  ['possibleDuplicates', 'Flagged'],
  ['invalid', 'Invalid'],
  ['failed', 'Failed'],
] as const;
const reviewLabels = {
  link: 'Linked to existing doctor',
  create: 'Created a separate doctor',
  dismiss: 'Dismissed',
};

const busyRun = (run: Run) => run.status === 'queued' || run.status === 'running';
const readable = (value: string) => value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());
const dateLabel = (value: string) => new Date(value).toLocaleString('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function SourceLabel({ run, sources }: { run: Run; sources: Source[] }) {
  return (
    <>
      {sources.find((source) => source.id === run.sourceId)?.label ?? readable(run.sourceId)}
      <span className={styles.secondaryText}> · Type {run.sourceType}</span>
    </>
  );
}

function RunStatus({ status }: { status: string }) {
  return <span className={styles.status} data-status={status}>{readable(status)}</span>;
}

function sourceLink(value: string | null) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function DoctorProvenance({ id }: { id: string }) {
  const provenance = useQuery({
    queryKey: [...queryKey, 'doctor', id],
    queryFn: ({ signal }) => apiFetch<Provenance>(base + '/doctors/' + id, { signal }),
  });
  if (provenance.isPending) return <p role="status">Loading linked sources…</p>;
  if (provenance.error) return (
    <div className={ui.errorNotice} role="alert">
      {provenance.error.message}
      <button type="button" className={ui.textButton} onClick={() => void provenance.refetch()}>Retry</button>
    </div>
  );
  return (
    <section className={styles.runDetail} aria-labelledby="doctor-linked-sources">
      <h3 id="doctor-linked-sources">Linked sources</h3>
      <dl className={styles.metadata}>
        <div><dt>Created</dt><dd>{dateLabel(provenance.data.createdAt)}</dd></div>
        <div><dt>Last updated</dt><dd>{dateLabel(provenance.data.updatedAt)}</dd></div>
      </dl>
      <ul className={styles.matches}>
        {provenance.data.sources.map((source) => {
          const link = sourceLink(source.sourceUrl);
          return (
            <li key={source.sourceId + ':' + source.sourceRef}>
              <strong>{source.sourceLabel}</strong>
              <p className={styles.secondaryText}>{source.sourceId} · Type {source.sourceType}</p>
              <p className={styles.recordId}>{source.sourceRef}</p>
              <p>{source.permissionRef}</p>
              <p className={styles.secondaryText}>First imported {dateLabel(source.firstImportedAt)}</p>
              <p className={styles.secondaryText}>Last synced {dateLabel(source.lastSyncedAt)}</p>
              {link && <a href={link} target="_blank" rel="noopener noreferrer">Open source record</a>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DoctorImports({ canEdit }: { canEdit: boolean }) {
  const client = useQueryClient();
  const [activeRun, setActiveRun] = useState<string | null>(null);
  const [runOffset, setRunOffset] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);
  const runDetail = useRef<HTMLElement>(null);
  const settings = useQuery(doctorImportSettingsQuery);
  const coverage = useQuery({
    queryKey: ['discovery', 'coverage', 'health.doctors'],
    queryFn: ({ signal }) =>
      apiFetch<{ areas: Area[] }>('/admin/provider-discovery/coverage?categoryId=health.doctors', { signal }),
    enabled: canEdit,
  });
  const runs = useQuery({
    queryKey: [...queryKey, 'runs', historyOffset],
    queryFn: ({ signal }) => apiFetch<Page<Run>>(base + '/runs?offset=' + historyOffset, { signal }),
    refetchInterval: ({ state }) => state.data?.data.some(busyRun) ? 2500 : false,
  });
  const run = useQuery({
    queryKey: [...queryKey, 'run', activeRun, runOffset],
    enabled: activeRun !== null,
    queryFn: ({ signal }) =>
      apiFetch<RunDetails>(base + '/runs/' + activeRun + '?offset=' + runOffset, { signal }),
    refetchInterval: ({ state }) => state.data && busyRun(state.data) ? 2500 : false,
  });
  const runComplete = run.data && !busyRun(run.data) ? run.data.id : null;
  useEffect(() => {
    if (activeRun) runDetail.current?.focus();
  }, [activeRun]);
  useEffect(() => {
    if (!runComplete) return;
    void client.invalidateQueries({ queryKey: [...queryKey, 'duplicates'] });
    void client.invalidateQueries({ queryKey: ['discovery', 'queue'] });
    void client.invalidateQueries({ queryKey: ['discovery', 'totals'] });
  }, [client, runComplete]);

  function selectRun(id: string) {
    setActiveRun(id);
    setRunOffset(0);
    if (activeRun === id) runDetail.current?.focus();
  }

  const start = useMutation({
    mutationFn: (input: RunInput) =>
      apiFetch<{ id: string }>(base + '/runs', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: ({ id }) => {
      selectRun(id);
      setHistoryOffset(0);
      void client.invalidateQueries({ queryKey: [...queryKey, 'runs'] });
    },
  });
  const sources = settings.data?.sources ?? [];

  return (
    <div className={styles.workspace}>
      <header className={ui.researchHeading}>
        <h2>Doctor imports</h2>
        <p>Import records from permitted sources, track what changed and review possible duplicates.</p>
      </header>
      {settings.error && (
        <div role="alert" className={ui.errorNotice}>
          {settings.error.message}
          <button type="button" className={ui.textButton} onClick={() => void settings.refetch()}>
            Retry settings
          </button>
        </div>
      )}
      {canEdit && (
        <section className={styles.card} aria-labelledby="doctor-import-start">
          <h3 id="doctor-import-start">New import</h3>
          {coverage.error && (
            <div role="alert" className={ui.errorNotice}>
              {coverage.error.message}
              <button type="button" className={ui.textButton} onClick={() => void coverage.refetch()}>
                Retry locations
              </button>
            </div>
          )}
          {settings.isPending || coverage.isPending ? (
            <p role="status" className={styles.secondaryText}>Loading sources and locations…</p>
          ) : settings.data && coverage.data ? (
            <RunForm
              settings={settings.data}
              areas={coverage.data.areas}
              pending={start.isPending}
              onStart={(input) => start.mutate(input)}
            />
          ) : null}
          {start.error && <p role="alert" className={ui.errorNotice}>{start.error.message}</p>}
          {start.isSuccess && <p role="status">Import submitted. See its progress in run history.</p>}
        </section>
      )}
      {settings.data && <Instructions settings={settings.data} canEdit={canEdit} />}
      <section className={styles.card} aria-labelledby="doctor-import-runs">
        <div className={styles.sectionHeader}>
          <div>
            <h3 id="doctor-import-runs">Run history</h3>
            <p className={styles.secondaryText}>Open a run to see individual outcomes and reasons.</p>
          </div>
          <button
            type="button"
            className={ui.secondaryButton}
            onClick={() => {
              void runs.refetch();
              if (activeRun) void run.refetch();
            }}
          >
            <Icon name="refresh" size={15} /> Refresh
          </button>
        </div>
        {runs.isPending && <p role="status">Loading import runs…</p>}
        {runs.error && <p role="alert" className={ui.errorNotice}>{runs.error.message}</p>}
        {runs.data?.data.length === 0 && <p className={styles.secondaryText}>No import runs yet.</p>}
        {runs.data && runs.data.data.length > 0 && (
          <div className={styles.tableViewport} role="region" aria-label="Import history table" tabIndex={0}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Started</th>
                  <th scope="col">Source</th>
                  <th scope="col">Status</th>
                  {counters.map(([key, label]) => <th key={key} scope="col">{label}</th>)}
                  <th scope="col"><span className={ui.srOnly}>Run details</span></th>
                </tr>
              </thead>
              <tbody>
                {runs.data.data.map((item) => (
                  <tr key={item.id} data-selected={activeRun === item.id}>
                    <td><time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time></td>
                    <td><SourceLabel run={item} sources={sources} /></td>
                    <td><RunStatus status={item.status} /></td>
                    {counters.map(([key]) => <td key={key}>{item[key]}</td>)}
                    <td>
                      <button
                        type="button"
                        className={ui.textButton}
                        aria-label={'View run started ' + dateLabel(item.createdAt)}
                        aria-pressed={activeRun === item.id}
                        onClick={() => selectRun(item.id)}
                      >
                        View run <Icon name="arrow-right" size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <PageControls
          label="Import history pages"
          offset={historyOffset}
          nextOffset={runs.data?.nextOffset ?? null}
          onOffset={setHistoryOffset}
        />
        {activeRun && (
          <section ref={runDetail} tabIndex={-1} className={styles.runDetail} aria-label="Selected import run">
            {run.isPending && <p role="status">Loading run details…</p>}
            {run.error && <p role="alert" className={ui.errorNotice}>{run.error.message}</p>}
            {run.data && (
              <RunDetail
                run={run.data}
                sources={sources}
                offset={runOffset}
                onOffset={setRunOffset}
              />
            )}
          </section>
        )}
      </section>
      <DuplicateQueue canEdit={canEdit} onOpenRun={selectRun} />
    </div>
  );
}

function RunForm({ settings, areas, pending, onStart }: {
  settings: Settings;
  areas: Area[];
  pending: boolean;
  onStart: (input: RunInput) => void;
}) {
  const [chosenSource, setChosenSource] = useState('');
  const [formError, setFormError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const source = settings.sources.find((item) => item.id === chosenSource);
  const manual = source?.id === 'admin' || source?.id === 'backend';
  const locations = areas.filter((area) => ['city', 'ward', 'locality'].includes(area.kind));

  function getInput(fields: FormData): RunInput {
    const text = (field: string) => String(fields.get(field) ?? '').trim();
    const location = locations.find((entry) => entry.id === text('areaId'));
    return {
      sourceId: source?.id ?? '',
      areaId: text('areaId'),
      city: text('city'),
      state: text('state'),
      area: location?.kind === 'city' ? undefined : location?.name,
      specialty: text('specialty') || undefined,
      prompt: text('prompt') || undefined,
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source?.enabled) return;
    setFormError('');
    const fields = new FormData(event.currentTarget);
    const input = getInput(fields);
    if (manual) {
      try {
        const records: unknown = JSON.parse(String(fields.get('records') ?? ''));
        if (!Array.isArray(records) || records.length === 0) {
          setFormError('Paste a JSON array containing at least one doctor record.');
          return;
        }
        if (records.length > maxRecords) {
          setFormError('An import can contain up to 1,000 doctor records.');
          return;
        }
        input.records = records;
      } catch {
        setFormError('Check that the doctor records contain valid JSON.');
        return;
      }
    }
    onStart(input);
  }

  async function copyInstructions(form: HTMLFormElement | null) {
    if (!form) return;
    const input = getInput(new FormData(form));
    const location = Array.from(new Set([input.area, input.city, input.state].filter(Boolean))).join(', ');
    const instructions = [
      settings.instructions,
      source ? 'Source: ' + source.label : '',
      location ? 'Location: ' + location : '',
      input.specialty ? 'Specialty: ' + input.specialty : '',
      input.prompt,
    ].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(instructions);
      setCopyStatus('Research instructions copied.');
    } catch {
      setCopyStatus('Clipboard is unavailable. Copy the saved instructions and request manually.');
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-busy={pending}>
      <div className={styles.fields}>
        <label>
          Data source
          <select required value={chosenSource} onChange={(event) => {
            setChosenSource(event.target.value);
            setFormError('');
          }}>
            <option value="">Choose a source</option>
            {settings.sources.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.enabled}>
                {item.label} · Type {item.sourceType}{item.enabled ? '' : ' · Unavailable'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Discovery area
          <select name="areaId" defaultValue={cityArea} required>
            {locations.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
          </select>
        </label>
        <label>
          City
          <input name="city" defaultValue="Puducherry" maxLength={100} required />
        </label>
        <label>
          State or union territory (optional)
          <input name="state" defaultValue="Puducherry" maxLength={100} />
        </label>
        <label>
          Specialty (optional)
          <input name="specialty" placeholder="e.g. Dermatology" maxLength={150} />
        </label>
      </div>
      <label>
        Request for this run (optional)
        <textarea
          name="prompt"
          rows={3}
          maxLength={maxPromptLength}
          placeholder="e.g. Focus on dermatologists."
          aria-describedby="doctor-import-request-help"
        />
      </label>
      <p id="doctor-import-request-help" className={styles.secondaryText}>
        For online sources, a supported specialty in this request can fill an empty specialty filter.
      </p>
      {manual && (
        <label>
          Doctor records (JSON)
          <textarea
            name="records"
            rows={7}
            className={styles.jsonInput}
            required
            spellCheck={false}
            placeholder={'[\n  {"fullName":"Dr. Example","sourceRef":"clinic-123","specialty":"Dermatology"}\n]'}
            aria-describedby="doctor-import-json-help"
          />
          <span className={styles.secondaryText} id="doctor-import-json-help">
            Use <code>fullName</code> for each doctor and include a stable <code>sourceRef</code> when available.
            {source?.id === 'admin' && <> Add the permanent ID as <code>doctorId</code> to update an existing profile.</>}
            {' '}Up to 1,000 records.
          </span>
        </label>
      )}
      {formError && <p role="alert" className={ui.errorNotice}>{formError}</p>}
      <div className={styles.actions}>
        <button type="submit" className={ui.primaryButton} disabled={!source?.enabled || pending || !locations.length}>
          <Icon name="inbox" size={16} /> {pending ? 'Starting import…' : 'Start import'}
        </button>
        <button
          type="button"
          className={ui.secondaryButton}
          onClick={(event) => void copyInstructions(event.currentTarget.form)}
        >
          <Icon name="copy" size={16} /> Copy research instructions
        </button>
      </div>
      {copyStatus && <p role="status" className={styles.secondaryText}>{copyStatus}</p>}
    </form>
  );
}

function Instructions({ settings, canEdit }: { settings: Settings; canEdit: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string>();
  const value = draft ?? settings.instructions;
  const save = useMutation({
    mutationFn: (instructions: string) =>
      apiFetch<unknown>(base + '/settings', { method: 'PUT', body: JSON.stringify({ instructions }) }),
    onSuccess: async (_, instructions) => {
      client.setQueryData<Settings>([...queryKey, 'settings'], (previous) =>
        previous ? { ...previous, instructions } : previous,
      );
      setDraft((current) => current === instructions ? undefined : current);
      await client.invalidateQueries({ queryKey: [...queryKey, 'settings'] });
    },
  });

  return (
    <details className={styles.card}>
      <summary className={styles.sectionSummary}>Reusable research instructions</summary>
      <form className={styles.form} onSubmit={(event) => {
        event.preventDefault();
        if (canEdit) save.mutate(value.trim());
      }}>
        <label>
          Instructions for future imports
          <textarea
            value={value}
            rows={6}
            maxLength={maxInstructionsLength}
            readOnly={!canEdit}
            onChange={(event) => {
              if (save.isSuccess || save.isError) save.reset();
              setDraft(event.target.value);
            }}
          />
        </label>
        {canEdit && (
          <div className={styles.actions}>
            <button
              type="submit"
              className={ui.secondaryButton}
              disabled={save.isPending || !value.trim() || value.trim() === settings.instructions}
            >
              {save.isPending ? 'Saving instructions…' : 'Save instructions'}
            </button>
          </div>
        )}
        {save.isSuccess && <p role="status">Instructions saved.</p>}
        {save.error && <p role="alert" className={ui.errorNotice}>{save.error.message}</p>}
      </form>
    </details>
  );
}

function RunDetail({ run, sources, offset, onOffset }: {
  run: RunDetails;
  sources: Source[];
  offset: number;
  onOffset: (offset: number) => void;
}) {
  const location = Array.from(new Set([run.area, run.city, run.state].filter(Boolean))).join(', ');
  return (
    <>
      <div className={styles.sectionHeader}>
        <div>
          <h4>Run details</h4>
          <p><SourceLabel run={run} sources={sources} /> · <time dateTime={run.createdAt}>{dateLabel(run.createdAt)}</time></p>
        </div>
        <RunStatus status={run.status} />
      </div>
      <dl className={styles.counts}>
        {counters.map(([key, label]) => (
          <div key={key}><dt>{label}</dt><dd>{run[key]}</dd></div>
        ))}
      </dl>
      {run.error && <p role="alert" className={ui.errorNotice}>{run.error}</p>}
      {busyRun(run) && <p role="status" className={styles.secondaryText}>This run is still processing.</p>}
      <details>
        <summary>Run context</summary>
        <dl className={styles.metadata}>
          <div><dt>Run ID</dt><dd>{run.id}</dd></div>
          <div><dt>Source ID</dt><dd>{run.sourceId}</dd></div>
          {location && <div><dt>Location</dt><dd>{location}</dd></div>}
          {run.specialty && <div><dt>Specialty</dt><dd>{run.specialty}</dd></div>}
          {run.finishedAt && (
            <div><dt>Finished</dt><dd><time dateTime={run.finishedAt}>{dateLabel(run.finishedAt)}</time></dd></div>
          )}
          {run.prompt && <div><dt>Request</dt><dd>{run.prompt}</dd></div>}
          {run.instructions && <div><dt>Saved instructions used</dt><dd>{run.instructions}</dd></div>}
        </dl>
      </details>
      {run.items.length ? (
        <div className={styles.tableViewport} role="region" aria-label="Import record outcomes" tabIndex={0}>
          <table className={styles.table}>
            <thead><tr>
              <th scope="col">Doctor</th>
              <th scope="col">Outcome</th>
              <th scope="col">Doctor ID</th>
              <th scope="col">Reason</th>
              <th scope="col">Review decision</th>
            </tr></thead>
            <tbody>
              {run.items.map((item, index) => (
                <tr key={offset + index}>
                  <td>{item.name ?? 'Unknown'}</td>
                  <td>{readable(item.outcome)}</td>
                  <td className={styles.recordId}>{item.doctorId ?? '—'}</td>
                  <td>{item.reason ?? '—'}</td>
                  <td>{item.reviewResolution ? reviewLabels[item.reviewResolution]
                    : item.outcome === 'possible_duplicate' ? 'Pending' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !busyRun(run) && <p className={styles.secondaryText}>No record outcomes for this run.</p>}
      <PageControls
        label="Run record pages"
        offset={offset}
        nextOffset={run.nextOffset}
        onOffset={onOffset}
      />
    </>
  );
}

function PageControls({ label, offset, nextOffset, onOffset }: {
  label: string;
  offset: number;
  nextOffset: number | null;
  onOffset: (offset: number) => void;
}) {
  if (!offset && nextOffset == null) return null;
  return (
    <nav className={styles.actions} aria-label={label}>
      <button
        type="button"
        className={ui.secondaryButton}
        disabled={!offset}
        onClick={() => onOffset(Math.max(0, offset - pageSize))}
      >
        <Icon name="arrow-left" size={15} /> Previous
      </button>
      <button type="button" className={ui.secondaryButton} disabled={nextOffset == null} onClick={() => {
        if (nextOffset == null) return;
        onOffset(nextOffset);
      }}>
        Next <Icon name="arrow-right" size={15} />
      </button>
    </nav>
  );
}

function DuplicateQueue({ canEdit, onOpenRun }: { canEdit: boolean; onOpenRun: (id: string) => void }) {
  const client = useQueryClient();
  const [offset, setOffset] = useState(0);
  const duplicates = useQuery({
    queryKey: [...queryKey, 'duplicates', offset],
    queryFn: ({ signal }) =>
      apiFetch<Page<Duplicate>>(base + '/duplicates?offset=' + offset, { signal }),
  });
  const resolve = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: Decision }) =>
      apiFetch(base + '/duplicates/' + id, { method: 'POST', body: JSON.stringify(decision) }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ['discovery', 'queue'] }),
        client.invalidateQueries({ queryKey: ['discovery', 'totals'] }),
      ]);
    },
  });
  return (
    <section className={styles.card} aria-labelledby="doctor-import-duplicates">
      <div className={styles.sectionHeader}>
        <div>
          <h3 id="doctor-import-duplicates">Possible duplicate review</h3>
          <p className={styles.secondaryText}>Compare the incoming record with existing doctors before deciding.</p>
        </div>
        <button type="button" className={ui.secondaryButton} onClick={() => void duplicates.refetch()}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </div>
      {duplicates.isPending && <p role="status">Loading possible duplicates…</p>}
      {duplicates.error && <p role="alert" className={ui.errorNotice}>{duplicates.error.message}</p>}
      {resolve.isSuccess && <p role="status">Duplicate decision saved.</p>}
      {duplicates.data?.data.length === 0 && <p className={styles.secondaryText}>No possible duplicates on this page.</p>}
      {duplicates.data?.data.map((entry) => (
        <DuplicateCard
          key={entry.id}
          entry={entry}
          canEdit={canEdit}
          busy={resolve.isPending}
          error={resolve.variables?.id === entry.id ? resolve.error?.message : undefined}
          onOpenRun={() => onOpenRun(entry.runId)}
          onDecision={(decision) => resolve.mutate({ id: entry.id, decision })}
        />
      ))}
      <PageControls
        label="Possible duplicate pages"
        offset={offset}
        nextOffset={duplicates.data?.nextOffset ?? null}
        onOffset={setOffset}
      />
    </section>
  );
}

function DuplicateCard({ entry, canEdit, busy, error, onOpenRun, onDecision }: {
  entry: Duplicate;
  canEdit: boolean;
  busy: boolean;
  error?: string;
  onOpenRun: () => void;
  onDecision: (decision: Decision) => void;
}) {
  const [action, setAction] = useState<Decision['action'] | ''>('');
  const [doctorId, setDoctorId] = useState('');
  const record = entry.record;
  const fields = [
    ['Specialty', record.specialty],
    ['Clinic or hospital', record.clinicName],
    ['Address', record.address],
    ['City', record.city],
    ['Phone', record.phone ?? record.mobile],
    ['Registration', record.registrationNumber],
    ['Council', record.registrationCouncil],
  ] as const;
  return (
    <article className={styles.duplicate}>
      <div className={styles.sectionHeader}>
        <div>
          <h4>{entry.name}</h4>
          <p>{entry.reason}</p>
        </div>
        <button type="button" className={ui.textButton} onClick={onOpenRun}>
          View import run <Icon name="arrow-right" size={13} />
        </button>
      </div>
      <dl className={styles.metadata}>
        {fields.map(([label, value]) => typeof value === 'string' && value
          ? <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          : null)}
      </dl>
      {entry.matches.length > 0 && (
        <ul className={styles.matches} aria-label="Existing doctors that may match">
          {entry.matches.map((match) => (
            <li key={match.id}>
              <strong>{match.name}</strong>
              <p className={styles.secondaryText}>{[match.specialty, match.address].filter(Boolean).join(' · ')}</p>
              <p className={styles.recordId}>{match.id}</p>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className={styles.form} onSubmit={(event) => {
          event.preventDefault();
          if (action === 'link' && doctorId) onDecision({ action, doctorId });
          if (action === 'create' || action === 'dismiss') onDecision({ action });
        }}>
          <div className={styles.fields}>
            <label>
              Review decision
              <select required value={action} onChange={(event) => setAction(event.target.value as typeof action)}>
                <option value="">Choose a decision</option>
                <option value="link" disabled={!entry.matches.length}>Link to an existing doctor</option>
                <option value="create">Create a separate doctor</option>
                <option value="dismiss">Dismiss incoming record</option>
              </select>
            </label>
            {action === 'link' && (
              <label>
                Existing doctor
                <select value={doctorId} required onChange={(event) => setDoctorId(event.target.value)}>
                  <option value="">Choose a doctor</option>
                  {entry.matches.map((match) => (
                    <option key={match.id} value={match.id}>{match.name} · {match.address || match.id}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className={styles.actions}>
            <button type="submit" className={ui.secondaryButton} disabled={busy || !action || (action === 'link' && !doctorId)}>
              Save decision
            </button>
          </div>
          {error && <p role="alert" className={ui.errorNotice}>{error}</p>}
        </form>
      )}
    </article>
  );
}
