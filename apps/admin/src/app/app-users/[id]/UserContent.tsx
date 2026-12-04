"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { FullscreenMedia } from "@/components/media/FullscreenMedia";
import { apiFetch } from "@/lib/api";
import { formatActivityTime } from "../app-user";
import styles from "./user-details.module.css";

type Page<T> = { data: T[]; meta: { page: number; hasMore: boolean } };
type Upload = {
  id: string;
  kind: string;
  filename: string | null;
  createdAt: string;
  status: string;
  accessLevel: string;
  archivedAt: string | null;
};
type Post = {
  id: string;
  format: string;
  mediaType: string;
  caption: string;
  mediaIds: string[];
  publishedAt: string;
  visibility: string;
  status: string;
  likeCount: number;
  viewCount: number;
};
type Engagement = {
  id: string;
  displayName: string;
  handle?: string | null;
  likedAt?: string;
  firstViewedAt?: string;
  lastViewedAt?: string;
  recordedViews?: number;
};
type Preview = {
  kind: string;
  filename: string | null;
  src: string | null;
  poster: string | null;
  streamPlayerUrl: string | null;
};
const label = (value: string) => value.replaceAll("_", " ");

function usePage<T>(path: string, page: number, params = "") {
  return useQuery({
    queryKey: ["admin", "app-user-content", path, page, params],
    queryFn: ({ signal }) =>
      apiFetch<Page<T>>(`${path}?page=${page}${params}`, { signal }),
    retry: false,
    gcTime: 0,
  });
}

function PageState<T>({
  query,
  page,
  onPage,
  empty,
  children,
}: {
  query: ReturnType<typeof usePage<T>>;
  page: number;
  onPage: (page: number) => void;
  empty: string;
  children: (rows: T[]) => ReactNode;
}) {
  if (query.isPending)
    return (
      <p role="status" className="muted">
        Loading…
      </p>
    );
  if (query.isError)
    return (
      <div className="notice error" role="alert">
        <p>{query.error.message}</p>
        <button
          type="button"
          className="btn secondary"
          onClick={() => void query.refetch()}
        >
          Retry
        </button>
      </div>
    );
  return (
    <>
      {query.data.data.length > 0 ? (
        children(query.data.data)
      ) : (
        <p className="muted">{empty}</p>
      )}
      {(page > 1 || query.data.meta.hasMore) && (
        <nav className={styles.contentTools} aria-label="Pagination">
          <button
            type="button"
            className="btn secondary"
            disabled={page === 1}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            type="button"
            className="btn secondary"
            disabled={!query.data.meta.hasMore}
            onClick={() => onPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}

function MediaPreview({ path, mediaId }: { path: string; mediaId: string }) {
  const url = `${path}/media/${encodeURIComponent(mediaId)}`;
  const preview = useQuery({
    queryKey: ["admin", "app-user-content-preview", url],
    queryFn: ({ signal }) => apiFetch<{ data: Preview }>(url, { signal }),
    gcTime: 0,
    retry: false,
  });
  if (preview.isPending)
    return (
      <p role="status" className="muted">
        Loading preview…
      </p>
    );
  if (preview.isError)
    return (
      <div className="notice error" role="alert">
        {preview.error.message}{" "}
        <button
          type="button"
          className="btn secondary"
          onClick={() => void preview.refetch()}
        >
          Retry
        </button>
      </div>
    );
  const asset = preview.data.data;
  const title = asset.filename || `${asset.kind} upload`;
  if (asset.streamPlayerUrl) {
    return (
      <iframe
        className={styles.contentVideo}
        src={asset.streamPlayerUrl}
        title={title}
        allowFullScreen
        referrerPolicy="no-referrer"
      />
    );
  }
  if (asset.src && (asset.kind === "video" || asset.kind === "image")) {
    return (
      <div className={styles.mediaPreview}>
        {asset.kind === "video" ? (
          <video
            className={styles.contentVideo}
            src={asset.src}
            poster={asset.poster ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={title}
          />
        ) : (
          <img src={asset.src} alt={title} referrerPolicy="no-referrer" />
        )}
        <FullscreenMedia
          kind={asset.kind}
          src={asset.src}
          poster={asset.poster ?? undefined}
          title={title}
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }
  return <p className="muted">Preview unavailable.</p>;
}

function Uploads({ path }: { path: string }) {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState("all");
  const [preview, setPreview] = useState<string | null>(null);
  const query = usePage<Upload>(`${path}/media`, page, `&kind=${kind}`);
  return (
    <>
      <label className={styles.contentTools}>
        Media type
        <select
          value={kind}
          onChange={(event) => {
            setKind(event.target.value);
            setPage(1);
            setPreview(null);
          }}
        >
          <option value="all">All uploads</option>
          <option value="image">Images</option>
          <option value="video">Videos</option>
        </select>
      </label>
      <PageState
        query={query}
        page={page}
        onPage={(value) => {
          setPage(value);
          setPreview(null);
        }}
        empty="No uploads found."
      >
        {(rows) => (
          <div className={styles.contentList}>
            {rows.map((asset) => (
              <article key={asset.id} className={styles.contentItem}>
                <div className={styles.contentTools}>
                  <strong>{asset.filename || `${asset.kind} upload`}</strong>
                  <span className="badge">{asset.kind}</span>
                  <span className="badge">
                    {asset.archivedAt ? "archived" : label(asset.status)}
                  </span>
                  <span className="badge">{asset.accessLevel}</span>
                </div>
                <div className={styles.contentTools}>
                  <time dateTime={asset.createdAt} className="muted">
                    {formatActivityTime(asset.createdAt)}
                  </time>
                  {asset.status === "ready" && (
                    <button
                      type="button"
                      className="btn secondary"
                      aria-expanded={preview === asset.id}
                      onClick={() =>
                        setPreview(preview === asset.id ? null : asset.id)
                      }
                    >
                      {preview === asset.id ? "Close preview" : "Preview"}
                    </button>
                  )}
                </div>
                {preview === asset.id && (
                  <MediaPreview path={path} mediaId={asset.id} />
                )}
              </article>
            ))}
          </div>
        )}
      </PageState>
    </>
  );
}

function PostEngagement({
  path,
  kind,
}: {
  path: string;
  kind: "likes" | "views";
}) {
  const [page, setPage] = useState(1);
  const query = usePage<Engagement>(path, page, `&kind=${kind}`);
  return (
    <PageState
      query={query}
      page={page}
      onPage={setPage}
      empty={
        kind === "likes" ? "No current likes." : "No account views recorded."
      }
    >
      {(rows) => (
        <div className={styles.tableScroll}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Account</th>
                {kind === "likes" ? (
                  <th scope="col">Liked at</th>
                ) : (
                  <>
                    <th scope="col">First view</th>
                    <th scope="col">Latest view</th>
                    <th scope="col">Recorded views</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((person) => (
                <tr key={person.id}>
                  <td>
                    <Link href={`/app-users/${person.id}`}>
                      {person.displayName || "App user"}
                    </Link>
                    {person.handle && (
                      <div className="muted">@{person.handle}</div>
                    )}
                  </td>
                  {kind === "likes" ? (
                    <td>{formatActivityTime(person.likedAt!)}</td>
                  ) : (
                    <>
                      <td>{formatActivityTime(person.firstViewedAt!)}</td>
                      <td>{formatActivityTime(person.lastViewedAt!)}</td>
                      <td>{person.recordedViews}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageState>
  );
}

function Posts({ path }: { path: string }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<{
    postId: string;
    kind: "likes" | "views";
  } | null>(null);
  const [preview, setPreview] = useState<{
    postId: string;
    mediaId: string;
  } | null>(null);
  const query = usePage<Post>(`${path}/posts`, page);
  return (
    <PageState
      query={query}
      page={page}
      onPage={(value) => {
        setPage(value);
        setSelected(null);
        setPreview(null);
      }}
      empty="No posts found."
    >
      {(rows) => (
        <div className={styles.contentList}>
          {rows.map((post) => {
            const engagement =
              selected?.postId === post.id ? selected.kind : undefined;
            return (
              <article key={post.id} className={styles.contentItem}>
                <div className={styles.contentTools}>
                  <strong>
                    {label(post.format)} · {label(post.mediaType)}
                  </strong>
                  <span className="badge">{label(post.visibility)}</span>
                  <span className="badge">{label(post.status)}</span>
                  <time dateTime={post.publishedAt} className="muted">
                    {formatActivityTime(post.publishedAt)}
                  </time>
                </div>
                {post.caption && (
                  <p className={styles.postCaption}>{post.caption}</p>
                )}
                <div className={styles.contentTools}>
                  {(["likes", "views"] as const).map((kind) => {
                    const total =
                      kind === "likes" ? post.likeCount : post.viewCount;
                    return (
                      <button
                        key={kind}
                        type="button"
                        className="btn secondary"
                        aria-expanded={engagement === kind}
                        onClick={() =>
                          setSelected(
                            engagement === kind
                              ? null
                              : { postId: post.id, kind }
                          )
                        }
                      >
                        {total} {total === 1 ? kind.slice(0, -1) : kind}
                      </button>
                    );
                  })}
                  {post.mediaIds.map((mediaId, index) => (
                    <button
                      key={mediaId}
                      type="button"
                      className="btn secondary"
                      aria-expanded={
                        preview?.postId === post.id &&
                        preview.mediaId === mediaId
                      }
                      onClick={() =>
                        setPreview(
                          preview?.postId === post.id &&
                            preview.mediaId === mediaId
                            ? null
                            : { postId: post.id, mediaId }
                        )
                      }
                    >
                      Preview media {index + 1}
                    </button>
                  ))}
                </div>
                {preview?.postId === post.id && (
                  <MediaPreview path={path} mediaId={preview.mediaId} />
                )}
                {engagement && (
                  <PostEngagement
                    key={engagement}
                    path={`${path}/posts/${post.id}/engagement`}
                    kind={engagement}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </PageState>
  );
}

export function UserContent({ userId }: { userId: string }) {
  const [tab, setTab] = useState<"uploads" | "posts">("uploads");
  const path = `/admin/app-users/${encodeURIComponent(userId)}`;
  return (
    <section
      className={`card ${styles.contentPanel}`}
      aria-labelledby="user-content-heading"
    >
      <h2 id="user-content-heading">Media and posts</h2>
      <div className="tabs" aria-label="User content">
        {(["uploads", "posts"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={`tab ${tab === value ? "active" : ""}`}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {value === "uploads" ? "Uploads" : "Posts"}
          </button>
        ))}
      </div>
      {tab === "uploads" ? <Uploads path={path} /> : <Posts path={path} />}
    </section>
  );
}
