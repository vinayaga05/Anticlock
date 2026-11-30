'use client';

import { useId, useRef, useState, type HTMLAttributeReferrerPolicy, type RefObject } from 'react';
import { Icon } from '@/components/Icon';
import styles from './fullscreen-media.module.css';

type Props = {
  kind: 'image' | 'video';
  src: string;
  title: string;
  poster?: string;
  inlineVideo?: RefObject<HTMLVideoElement | null>;
  referrerPolicy?: HTMLAttributeReferrerPolicy;
};

export function FullscreenMedia({ kind, src, title, poster, inlineVideo, referrerPolicy }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const position = useRef(0);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  function openPreview() {
    if (!dialog.current || dialog.current.open) return;
    position.current = inlineVideo?.current?.currentTime ?? 0;
    inlineVideo?.current?.pause();
    setFailed(false);
    setOpen(true);
    dialog.current.showModal();
  }

  return (
    <>
      <button ref={trigger} className={`btn secondary ${styles.trigger}`} type="button"
        aria-haspopup="dialog" aria-label={`Open full screen preview for ${title}`} onClick={openPreview}>
        <Icon name="maximize" size={17} /> Full screen
      </button>
      <dialog ref={dialog} className={styles.viewer} aria-labelledby={id}
        onCancel={event => event.stopPropagation()}
        onClose={event => {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}>
        <header className={styles.toolbar}>
          <h2 id={id}>{title}</h2>
          <button type="button" className={`icon-button ${styles.close}`} aria-label="Close full screen preview"
            title="Close full screen (Esc)" autoFocus onClick={() => dialog.current?.close()}>
            <Icon name="close" size={22} />
          </button>
        </header>
        <div className={styles.stage}>
          {open && (failed ? <p role="status">This {kind} could not be loaded.</p>
            : kind === 'image' ? (
              <img key={src} src={src} alt={title} referrerPolicy={referrerPolicy} onError={() => setFailed(true)} />
            ) : (
              <video
                key={src}
                src={src}
                poster={poster}
                controls
                playsInline
                preload="metadata"
                aria-label={title}
                onLoadedMetadata={({ currentTarget: video }) => {
                  if (position.current > 0 && Number.isFinite(video.duration)) {
                    video.currentTime = Math.min(position.current, video.duration);
                  }
                }}
                onError={() => setFailed(true)}
              />
            ))}
        </div>
      </dialog>
    </>
  );
}
