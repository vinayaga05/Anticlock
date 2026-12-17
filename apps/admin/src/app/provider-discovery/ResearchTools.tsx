'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import styles from '../business-review/reviewWorkspace.module.css';
import ui from './discovery.module.css';

const base = '/admin/provider-discovery';
type Item = { id: string; name: string };
type Area = Item & {
  aliases: string[];
  kind: string;
  revision: number;
  latitude: number | null;
  longitude: number | null;
  radius_m: number | null;
  geometry_source: string | null;
};
type Task = {
  id: string;
  area_id: string;
  status: string;
  variant: string;
  revision: number;
  evidence: string | null;
};
type Coverage = { areas: Area[]; categories: Item[]; tasks: Task[] };
type Write = { path: string; body: unknown; method?: 'POST' | 'PUT' };

export function ResearchTools() {
  const { hasPermission } = useAuth();
  const read = hasPermission('provider.read');
  const edit = hasPermission('provider.verify');
  const [category, setCategory] = useState('health.doctors');
  const [areaId, setArea] = useState('py-pdy-ward-01');
  const [batch, setBatch] = useState('');
  const cache = useQueryClient();
  const coverage = useQuery({
    queryKey: ['discovery', 'coverage', category],
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<Coverage>(base + '/coverage?categoryId=' + encodeURIComponent(category), { signal }),
  });
  const write = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: Write) =>
      apiFetch<{ created?: number; inserted?: number; skipped?: number }>(base + path, {
        method,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    onSuccess: async (_, request) => {
      if (request.path === '/candidates') {
        setBatch('');
      }
      await cache.invalidateQueries({ queryKey: ['discovery'] });
    },
    onError: () => cache.invalidateQueries({ queryKey: ['discovery'] }),
  });
  const area = coverage.data?.areas.find((a) => a.id === areaId);
  const tasks = coverage.data?.tasks ?? [];
  const local = tasks.filter((t) => t.area_id === areaId);
  const reviewed = tasks.filter((t) => t.status === 'reviewed').length;
  const wards = coverage.data?.areas.filter((a) => a.kind === 'ward') ?? [];
  const result = write.data;
  const busy = write.isPending;
  if (!read) return <p>Provider read access is required.</p>;
  return (
    <div className={styles.stack + ' ' + ui.workspace}>
      <header className={ui.researchHeading}>
        <h2>Coverage &amp; research</h2>
        <p>Manage ward coverage, record research, and import permitted sources.</p>
      </header>
      {coverage.error && (
        <div role="alert" className="notice error">
          {coverage.error?.message}{' '}
          <button
            className="btn secondary"
            onClick={() => void cache.invalidateQueries({ queryKey: ['discovery'] })}
          >
            Retry
          </button>
        </div>
      )}
      {busy && <p role="status">Saving changes…</p>}
      {write.error && (
        <p role="alert" className="notice error">
          {write.error.message}
        </p>
      )}
      {result && (
        <p className="notice success" role="status">
          {result.created != null
            ? result.created + ' research tasks added.'
            : result.inserted != null
            ? result.inserted + ' imported, ' + result.skipped + ' existing records skipped.'
            : 'Changes saved.'}
        </p>
      )}
      <section className="card" aria-busy={coverage.isFetching}>
        <h2>Coverage</h2>
        {coverage.isPending ? (
          <p role="status">Loading wards…</p>
        ) : (
          coverage.data && (
            <>
              <div className={styles.controls}>
                <label>
                  Service{' '}
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {coverage.data.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                {edit && (
                  <button
                    className="btn"
                    disabled={busy || !coverage.data.categories.some((c) => c.id === category)}
                    onClick={() =>
                      write.mutate({
                        path: '/tasks',
                        body: { categoryId: category },
                      })
                    }
                  >
                    Plan all {wards.length} wards
                  </button>
                )}
              </div>
              <div className={ui.progress}>
                <strong>
                  {reviewed} of {tasks.length} tasks reviewed
                </strong>
                <progress aria-label="Research progress" value={reviewed} max={tasks.length || 1} />
                <span>
                  {wards.filter((a) => a.radius_m != null).length} of {wards.length} ward centres
                  mapped
                </span>
              </div>
              <label>
                Area{' '}
                <select value={areaId} onChange={(e) => setArea(e.target.value)}>
                  {coverage.data.areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.kind === 'ward' ? a.id.slice(-2) + ' · ' : ''}
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              {area && (
                <>
                  <p className="muted">
                    {area.id} ·{' '}
                    {area.radius_m
                      ? 'Survey radius ' + area.radius_m + ' m'
                      : 'Survey coordinates pending'}
                  </p>
                  {edit && (
                    <details key={area.id + area.revision}>
                      <summary>Edit aliases and survey area</summary>
                      <form
                        className={styles.decision}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fields = new FormData(e.currentTarget);
                          const coords = ['latitude', 'longitude', 'radiusM', 'source'].map((k) =>
                            String(fields.get(k)).trim()
                          );
                          const [lat, lng, radius, source] = coords;
                          write.mutate({
                            path: '/areas/' + area.id,
                            method: 'PUT',
                            body: {
                              revision: area.revision,
                              aliases: String(fields.get('aliases'))
                                .split(',')
                                .map((v) => v.trim())
                                .filter(Boolean),
                              geometry: coords.some(Boolean)
                                ? {
                                    latitude: lat ? Number(lat) : null,
                                    longitude: lng ? Number(lng) : null,
                                    radiusM: Number(radius),
                                    source,
                                  }
                                : null,
                            },
                          });
                        }}
                      >
                        <label>
                          Aliases separated by commas
                          <input name="aliases" defaultValue={area.aliases.join(', ')} />
                        </label>
                        <label>
                          Latitude
                          <input
                            type="number"
                            step="any"
                            name="latitude"
                            defaultValue={area.latitude ?? ''}
                          />
                        </label>
                        <label>
                          Longitude
                          <input
                            type="number"
                            step="any"
                            name="longitude"
                            defaultValue={area.longitude ?? ''}
                          />
                        </label>
                        <label>
                          Radius in metres
                          <input
                            type="number"
                            min={100}
                            max={20000}
                            name="radiusM"
                            defaultValue={area.radius_m ?? ''}
                          />
                        </label>
                        <label>
                          Coordinate source
                          <input name="source" defaultValue={area.geometry_source ?? ''} />
                        </label>
                        <button className="btn" disabled={busy}>
                          Save area
                        </button>
                      </form>
                    </details>
                  )}
                  <ul className={styles.timeline}>
                    {local.map((task) => (
                      <li key={task.id + task.revision}>
                        <strong>
                          {task.variant} in {area.name}
                        </strong>{' '}
                        · {task.status}
                        {task.evidence && <p>{task.evidence}</p>}
                        {edit && (
                          <form
                            className={styles.actions}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const fields = new FormData(e.currentTarget);
                              write.mutate({
                                path: '/tasks/' + task.id,
                                method: 'PUT',
                                body: {
                                  revision: task.revision,
                                  status: fields.get('status'),
                                  evidence: fields.get('evidence'),
                                },
                              });
                            }}
                          >
                            <select
                              name="status"
                              aria-label="Progress"
                              defaultValue={task.status === 'reviewed' ? 'reviewed' : 'collecting'}
                            >
                              <option value="collecting">Collecting</option>
                              <option value="reviewed">Reviewed</option>
                            </select>
                            <input
                              name="evidence"
                              aria-label="Research evidence"
                              required
                              minLength={3}
                              maxLength={500}
                              placeholder="Source and outcome"
                              defaultValue={task.evidence ?? ''}
                            />
                            <button className="btn secondary" disabled={busy}>
                              Save task
                            </button>
                          </form>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )
        )}
      </section>
      {edit && (
        <details className="card">
          <summary>Import candidates from an approved source</summary>
          <form
            className={styles.decision}
            onSubmit={(e) => {
              e.preventDefault();
              write.mutate({ path: '/candidates', body: batch });
            }}
          >
            <label>
              Batch JSON with source, permission reference and up to 100 records
              <textarea
                required
                rows={9}
                value={batch}
                disabled={busy}
                onChange={(e) => setBatch(e.target.value)}
              />
            </label>
            <p>
              Use the batch’s own category and area IDs. Do not include scraped directory data,
              patient details or medical records.
            </p>
            <button className="btn" disabled={busy || !batch.trim()}>
              Import into private queue
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
