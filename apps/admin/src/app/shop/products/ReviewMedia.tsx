'use client';

import { FullscreenMedia } from '@/components/media/FullscreenMedia';
import type { Product, ProductImage } from '@anticlock/contracts';
import { useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import styles from './review.module.css';

export function ProductThumbnail({ item }: { item?: ProductImage }) {
  const url = item?.kind === 'video' ? item.thumbnailUrl : item?.url;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  return (
    <span className={styles.thumbnail} aria-hidden="true">
      {url && url !== failedUrl ? (
        <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} />
      ) : (
        <Icon name={item?.kind === 'video' ? 'film' : 'shopping-bag'} />
      )}
    </span>
  );
}

export function ReviewMedia({ product }: { product: Product }) {
  const previewVideo = useRef<HTMLVideoElement>(null);
  const [index, setIndex] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const item = product.images[index] ?? product.images[0];

  return (
    <section className="card" aria-labelledby="product-media-title">
      <h2 id="product-media-title" className={styles.sectionTitle}>
        Product media
      </h2>
      <div className={styles.preview}>
        {!item || failedUrl === item.url ? (
          <div className={styles.mediaEmpty}>
            <Icon name={item?.kind === 'video' ? 'film' : 'shopping-bag'} />
            <span>
              {item ? 'This media could not be loaded.' : 'No media is available for this product.'}
            </span>
          </div>
        ) : item.kind === 'video' ? (
          <video
            key={item.url}
            ref={previewVideo}
            src={item.url}
            poster={item.thumbnailUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={item.alt || `${product.name} video`}
            onError={() => setFailedUrl(item.url)}
          />
        ) : (
          <img
            src={item.url}
            alt={item.alt || `${product.name}, image ${index + 1}`}
            onError={() => setFailedUrl(item.url)}
          />
        )}
      </div>
      {item && failedUrl !== item.url && (
        <div style={{ marginTop: 10 }}>
          <FullscreenMedia kind={item.kind === 'video' ? 'video' : 'image'} src={item.url}
            title={item.alt || `${product.name}, ${item.kind} ${index + 1}`}
            poster={item.thumbnailUrl ?? undefined} inlineVideo={previewVideo} />
        </div>
      )}
      {product.images.length > 1 ? (
        <div className={styles.gallery}>
          {product.images.map((image, i) => (
            <button
              key={image.id}
              type="button"
              className={styles.galleryButton}
              aria-label={`Preview ${image.kind} ${i + 1}`}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
            >
              <ProductThumbnail item={image} />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
