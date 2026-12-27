import { useEffect, useRef, useState } from 'react';
import { studioPreview, type StudioAsset, type StudioContent, type StudioDraft } from '@anticlock/contracts/social-studio';
import { BrowserQueue } from './BrowserQueue';
import styles from './publishing.module.css';

const sites = {
  facebook: { name: 'Facebook', url: 'https://business.facebook.com/' },
  instagram: { name: 'Instagram', url: 'https://www.instagram.com/' },
  youtube: { name: 'YouTube Studio', url: 'https://studio.youtube.com/' },
} as const;

/** Manual handoff and an explicit review for separately queued browser jobs. */
export function BrowserHandoff({ business, content, assets, media, saveDraft, onClose }: {
  business: string; content: StudioContent; assets: StudioAsset[]; media: string; saveDraft:()=>Promise<StudioDraft | undefined>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  const plans = content.plans.filter((plan) => plan.platform === 'facebook' || plan.platform === 'instagram' || plan.platform === 'youtube');
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copied to clipboard.');
    } catch {
      setMessage('Clipboard unavailable. Select and copy the text below.');
    }
  }
  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="browser-handoff-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <h2 id="browser-handoff-title">Publish with Browser</h2>
      <p>Manual publishing: download your media, then open each site and choose the account and final settings there. Studio cannot verify or record the result yet.</p>
      <h3>Media</h3>
      {assets.length ? assets.map((asset, index) => (
        <p key={asset.id}><a href={media + asset.id} download={`knock-media-${index + 1}.${asset.mime === 'video/mp4' ? 'mp4' : asset.mime === 'image/png' ? 'png' : 'jpg'}`}>Download {asset.mime === 'video/mp4' ? 'video' : 'image'} {index + 1}</a></p>
      )) : <p>Add media to your draft first.</p>}
      {!plans.length && <p>Choose Facebook, Instagram or YouTube under Platform previews to prepare its details.</p>}
      {plans.map((plan) => {
        if (!(plan.platform in sites)) return null;
        const site = sites[plan.platform as keyof typeof sites];
        const preview = studioPreview(content, plan, assets);
        return <section key={plan.platform} className={styles.notice}>
          <h3>{site.name} · {plan.format}</h3>
          <p>Choose the intended {plan.platform === 'youtube' ? 'channel' : plan.platform === 'instagram' ? 'account' : 'Page'} on the site.</p>
          {plan.platform === 'youtube' && <><p>Visibility in draft: {plan.visibility}. Confirm it on YouTube.</p><p>Title: {preview.title || 'Not set'}</p><button type="button" onClick={() => void copy(preview.title)}>Copy title</button></>}
          <label>{plan.platform === 'youtube' ? 'Description' : 'Caption'}<textarea readOnly rows={4} value={preview.text} /></label>
          <button type="button" onClick={() => void copy(preview.text)}>Copy {plan.platform === 'youtube' ? 'description' : 'caption'}</button>{' '}
          <a href={site.url} target="_blank" rel="noopener noreferrer">Open {site.name}</a>
        </section>;
      })}
      <BrowserQueue business={business} content={content} assets={assets} saveDraft={saveDraft} />
      <p role="status">{message}</p>
      <button type="button" onClick={onClose}>Close</button>
    </dialog>
  );
}
