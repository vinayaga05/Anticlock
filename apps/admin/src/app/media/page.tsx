"use client";

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  MediaAccessLevel,
  MediaAsset,
  MediaUsage,
} from "@anticlock/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { PageTitle } from '@/components/PageTitle';
import { Icon } from "@/components/Icon";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  formatBytes,
  formatDuration,
  uploadMediaFile,
} from "@/lib/mediaUpload";
import styles from "./media.module.css";

type DetailResponse = {
  asset: MediaAsset;
  usages: MediaUsage[];
  streamPlayerUrl?: string | null;
};

function directPreviewUrl(asset: MediaAsset) {
  if (asset.kind === "image") return asset.deliveryUrl;
  if (asset.kind !== "video" || asset.processingStatus !== "ready") return null;
  if (asset.storageProvider === "stream") return null;
  return asset.storageProvider === "external" ? asset.storageKey : asset.deliveryUrl;
}

export default function MediaLibraryPage() {
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const canModerate = hasPermission("moderation.act");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "document" | "video">(
    "all"
  );
  const [status, setStatus] = useState<string>("ready");
  const assetVideo = useRef<HTMLVideoElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const detailsScroll = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<MediaAsset | null>(null);
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const selectedId = selected?.id;
  const [uploadOpen, setUploadOpen] = useState(false);
  const [accessLevel, setAccessLevel] = useState<MediaAccessLevel>("public");
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<MediaAsset | null>(null);

  const listQuery = useQuery({
    queryKey: ["admin", "media", q, kind, status],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "60" });
      if (q) params.set("q", q);
      if (kind !== "all") params.set("kind", kind);
      if (status) params.set("status", status);
      return apiFetch<{ data: MediaAsset[] }>(`/admin/media?${params}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ["admin", "media", selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiFetch<DetailResponse>(`/admin/media/${selectedId}`),
  });

  useEffect(() => {
    const dialog = previewDialog.current;
    if (selectedId && dialog && !dialog.open) {
      dialog.showModal();
      detailsScroll.current?.scrollTo(0, 0);
    }
  }, [selectedId]);

  function dismissPreview(id: string) {
    if (previewDialog.current?.dataset.assetId === id) {
      previewDialog.current.close();
    }
  }

  const archive = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/admin/media/${id}/archive`, { method: "POST" }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ["admin", "media"] });
      dismissPreview(id);
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/admin/media/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ["admin", "media"] });
      dismissPreview(id);
    },
  });

  const updateModeration = useMutation({
    mutationFn: (input: {
      id: string;
      status: "approved" | "manual_review" | "rejected";
    }) =>
      apiFetch(`/admin/media/${input.id}/moderation`, {
        method: "POST",
        body: JSON.stringify({ status: input.status }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "media"] });
      qc.invalidateQueries({ queryKey: ["admin", "reels"] });
    },
  });

  const assets = listQuery.data?.data ?? [];
  const detail = detailQuery.data;
  // Keep the thumbnail's source while metadata loads so a freshly signed URL
  // in the detail response does not restart a video already playing.
  const previewSrc = selected
    ? directPreviewUrl(selected) || (detail && directPreviewUrl(detail.asset))
    : null;
  const title = selected?.originalFilename ?? "Untitled media";
  const isStream = selected?.kind === "video" && selected.storageProvider === "stream";

  function openPreview(asset: MediaAsset) {
    setFailedPreview(null);
    archive.reset();
    remove.reset();
    updateModeration.reset();
    setSelected(asset);
  }

  const kindTabs = useMemo(
    () =>
      [
        { id: "all" as const, label: "All" },
        { id: "image" as const, label: "Images" },
        { id: "document" as const, label: "Documents" },
        { id: "video" as const, label: "Videos" },
      ] as const,
    []
  );

  async function onFile(file: File) {
    setUploadError(null);
    setDuplicate(null);
    setProgress(0);
    try {
      const mime = file.type.trim().toLowerCase().split(";", 1)[0] ?? "";
      const kindGuess =
        mime === "video/mp4"
          ? "video"
          : mime.startsWith("image/")
          ? "image"
          : "document";
      const result = await uploadMediaFile({
        file,
        kind: kindGuess,
        accessLevel,
        onProgress: setProgress,
      });
      if (result.duplicateOf) setDuplicate(result.duplicateOf);
      await qc.invalidateQueries({ queryKey: ["admin", "media"] });
      setUploadOpen(false);
      openPreview(result.asset);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  return (
    <AdminShell>
      <div className="page-header">
        <PageTitle icon="image" tone="violet" title="Media library" />
        {hasPermission("media.write") ? (
          <button
            type="button"
            className="btn"
            onClick={() => setUploadOpen(true)}
          >
            + Upload
          </button>
        ) : null}
      </div>

      <div className="toolbar" style={{ marginBottom: 16, gap: 10 }}>
        <input
          style={{ flex: 1, minWidth: 160 }}
          placeholder="Search…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="ready">Ready</option>
          <option value="failed">Failed</option>
          <option value="processing">Processing</option>
          <option value="initiated">Initiated</option>
        </select>
      </div>

      <div className="tabs" style={{ marginBottom: 16 }}>
        {kindTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab${kind === t.id ? " active" : ""}`}
            onClick={() => setKind(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {listQuery.isLoading ? <p className="muted">Loading…</p> : null}
      {listQuery.error ? <p className="error">{listQuery.error.message}</p> : null}
      {listQuery.isSuccess && assets.length === 0 ? (
        <p className="muted">No media matches these filters.</p>
      ) : null}
      <div className="media-grid">
        {assets.map((asset) => {
          const name = asset.originalFilename ?? asset.id.slice(0, 8);
          const thumbnail = asset.kind === "image" ? asset.deliveryUrl : asset.thumbnailUrl;
          const videoSrc = asset.kind === "video" ? directPreviewUrl(asset) : null;
          return (
            <button key={asset.id} type="button" className={`media-card ${styles.assetCard}`}
              aria-haspopup="dialog" onClick={() => openPreview(asset)}>
              <div className={`media-thumb ${styles.thumbnail}`}>
                {thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbnail} alt="" loading="lazy" />
                ) : videoSrc ? (
                  <video src={videoSrc} muted playsInline preload="metadata" />
                ) : (
                  <span className="muted">{asset.kind}</span>
                )}
                {asset.kind === "video" && (
                  <span className={styles.videoBadge}><Icon name="film" size={16} /> Video</span>
                )}
              </div>
              <div className="media-meta">
                <strong>{name}</strong>
                <span className="muted">
                  {asset.processingStatus} · {formatBytes(asset.byteSize)}
                  {asset.kind === "video" ? ` · ${formatDuration(asset.durationMs)}` : ""}
                  {asset.usageCount != null ? ` · ${asset.usageCount} uses` : ""}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <dialog ref={previewDialog} className={styles.dialog} data-asset-id={selectedId}
          aria-labelledby="asset-preview-title" onClose={(event) => {
            if (event.currentTarget === event.target) setSelected(null);
          }}>
          <header className={styles.header}>
            <h2 id="asset-preview-title">{title}</h2>
            <div className={styles.headerActions}>
              {previewSrc && failedPreview !== previewSrc &&
                (selected.kind === "image" || selected.kind === "video") && (
                <FullscreenMedia kind={selected.kind} src={previewSrc}
                  title={title} poster={selected.thumbnailUrl ?? undefined}
                  inlineVideo={assetVideo} />
              )}
              <button type="button" className={`icon-button ${styles.close}`} autoFocus
                aria-label="Close media preview" title="Close (Esc)"
                onClick={() => previewDialog.current?.close()}>
                <Icon name="close" size={22} />
              </button>
            </div>
          </header>
          <div className={styles.body} ref={detailsScroll}>
            {(selected.kind === "image" || selected.kind === "video") && (
              <div className={styles.stage}>
                {isStream && detail?.streamPlayerUrl ? (
                  <iframe src={detail.streamPlayerUrl} title={`${title} video player`}
                    allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
                ) : previewSrc && failedPreview !== previewSrc ? (
                  selected.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={previewSrc} src={previewSrc} alt={title}
                      onError={() => setFailedPreview(previewSrc)} />
                  ) : (
                    <video key={previewSrc} ref={assetVideo} src={previewSrc}
                      poster={selected.thumbnailUrl ?? undefined} aria-label={title}
                      controls playsInline preload="metadata" onError={() => setFailedPreview(previewSrc)} />
                  )
                ) : (
                  <p role="status">
                    {detailQuery.isPending ? "Loading preview…" : "Preview unavailable."}
                  </p>
                )}
              </div>
            )}
            <section className={styles.details} aria-label="Asset details">
              {detailQuery.isError ? (
                <div className="toolbar">
                  <p className="error" role="alert">{detailQuery.error.message}</p>
                  <button type="button" className="btn secondary" onClick={() => void detailQuery.refetch()}>
                    Retry
                  </button>
                </div>
              ) : !detail ? (
                <p className="muted" role="status">Loading asset details…</p>
              ) : (
                <>
                  <dl className="meta-list">
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <span className="badge">
                          {detail.asset.processingStatus}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Moderation</dt>
                      <dd>{detail.asset.moderationStatus.replace("_", " ")}</dd>
                    </div>
                    <div>
                      <dt>Visibility</dt>
                      <dd>{detail.asset.accessLevel}</dd>
                    </div>
                    <div>
                      <dt>Type</dt>
                      <dd>{detail.asset.kind}</dd>
                    </div>
                    <div>
                      <dt>Size</dt>
                      <dd>{formatBytes(detail.asset.byteSize)}</dd>
                    </div>
                    <div>
                      <dt>Dimensions</dt>
                      <dd>
                        {detail.asset.width && detail.asset.height
                          ? `${detail.asset.width} × ${detail.asset.height}`
                          : "—"}
                      </dd>
                    </div>
                    {detail.asset.kind === "video" ? (
                      <div>
                        <dt>Duration</dt>
                        <dd>{formatDuration(detail.asset.durationMs)}</dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Uploaded by</dt>
                      <dd>{detail.asset.createdByName ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Created</dt>
                      <dd>{new Date(detail.asset.createdAt).toLocaleString()}</dd>
                    </div>
                  </dl>

                  <h4>Used by</h4>
                  {detail.usages.length === 0 ? (
                    <p className="muted">Not used yet.</p>
                  ) : (
                    <ul className="usage-list">
                      {detail.usages.map((u) => (
                        <li key={u.id}>
                          <strong>{u.entityType}</strong>{" "}
                          {u.entityLabel ?? u.entityId}{" "}
                          <span className="muted">({u.usageType})</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="toolbar" style={{ marginTop: 16 }}>
                    {canModerate && detail.asset.processingStatus === "ready" ? (
                      <>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={updateModeration.isPending}
                          onClick={() =>
                            updateModeration.mutate({
                              id: detail.asset.id,
                              status: "approved",
                            })
                          }
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={updateModeration.isPending}
                          onClick={() =>
                            updateModeration.mutate({
                              id: detail.asset.id,
                              status: "manual_review",
                            })
                          }
                        >
                          Hold for review
                        </button>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={updateModeration.isPending}
                          onClick={() => {
                            if (
                              window.confirm(
                                "Reject this media asset? It will be removed from every public Reel that uses it."
                              )
                            ) {
                              updateModeration.mutate({
                                id: detail.asset.id,
                                status: "rejected",
                              });
                            }
                          }}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                    {hasPermission("media.write") ? (
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => archive.mutate(detail.asset.id)}
                      >
                        Archive
                      </button>
                    ) : null}
                    {hasPermission("media.delete") ? (
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={
                          (detail.asset.usageCount ?? detail.usages.length) > 0
                        }
                        title={
                          detail.usages.length > 0
                            ? "Remove usages before deleting"
                            : undefined
                        }
                        onClick={() => remove.mutate(detail.asset.id)}
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                  {remove.isError ? (
                    <p className="error">{(remove.error as Error).message}</p>
                  ) : null}
                  {updateModeration.isError ? (
                    <p className="error">
                      {(updateModeration.error as Error).message}
                    </p>
                  ) : null}
                  {archive.isError ? <p className="error">{archive.error.message}</p> : null}
                </>
              )}
            </section>
          </div>
        </dialog>
      )}

      {uploadOpen ? (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="toolbar">
              <h2 style={{ margin: 0, fontSize: "1.15rem" }}>Upload</h2>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setUploadOpen(false)}
              >
                Cancel
              </button>
            </div>
            <div className="field">
              <label>Visibility</label>
              <select
                value={accessLevel}
                onChange={(e) =>
                  setAccessLevel(e.target.value as MediaAccessLevel)
                }
              >
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </div>
            <div className="field">
              <label>File</label>
              <p className="muted" style={{ margin: 0 }}>
                Reel video: MP4 only, up to 3 minutes. Vertical 9:16 at 1080 ×
                1920 is recommended.
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,video/mp4"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onFile(f);
                }}
              />
            </div>
            {progress > 0 && progress < 100 ? (
              <>
                <progress
                  value={progress}
                  max={100}
                  style={{ width: "100%" }}
                />
                <p className="muted">Uploading… {progress}%</p>
              </>
            ) : null}
            {uploadError ? <p className="error">{uploadError}</p> : null}
            {duplicate ? (
              <p className="muted">
                Duplicate detected — existing asset{" "}
                <strong>{duplicate.originalFilename}</strong> shares this
                checksum. You can reuse it from the picker.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
