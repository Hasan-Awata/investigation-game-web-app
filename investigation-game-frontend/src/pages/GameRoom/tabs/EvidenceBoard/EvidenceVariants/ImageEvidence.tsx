import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Evidence } from '@/types';
import { assetUrl } from '@/utils/assetUrl';
import { useRoomImageState } from '@/hooks/useCaseMedia';
import { useMediaVisibility } from '@/hooks/useMediaVisibility';
import imageEvidence from './ImageEvidence.module.css';

function MissingPhoto() {
  const { t } = useTranslation();
  return <div className={imageEvidence['photo-placeholder']}>
    <span>{t('pages.gameRoom.evidence.variants.image.noImage')}</span>
  </div>;
}

function PreviewImage({ src, title }: { src: string; title: string }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  if (status === 'error') return <MissingPhoto />;
  return <>
    {status === 'loading' && <div className={imageEvidence['image-skeleton-loader']} />}
    <img
      src={src}
      loading={src.startsWith('blob:') ? undefined : 'lazy'}
      alt={title}
      className={imageEvidence['actual-photo']}
      onLoad={() => setStatus('loaded')}
      onError={() => setStatus('error')}
      style={{ opacity: status === 'loaded' ? 1 : 0 }}
    />
  </>;
}

function PhotoPreview({ imageUrl, title, active }: { imageUrl: string; title: string; active: boolean }) {
  const { ref, ready } = useMediaVisibility<HTMLDivElement>(active && Boolean(imageUrl));
  const { url: src, pending } = useRoomImageState(ready ? imageUrl : '');

  return (
    <div className={imageEvidence['photo-frame']} ref={ref} aria-busy={pending || undefined}>
      {pending && <div className={imageEvidence['image-skeleton-loader']} aria-hidden="true" />}
      {(!imageUrl || (ready && !pending && !src)) && <MissingPhoto />}
      {src && <PreviewImage key={src} src={src} title={title} />}
      <div className={imageEvidence['photo-glare']} aria-hidden="true" />
    </div>
  );
}

export default function ImageEvidence({ evidence, active = true }: { evidence: Evidence; active?: boolean }) {
  const metadataUrl = (evidence.metadata as Record<string, unknown> | null | undefined)?.url;
  const rawImgUrl = evidence.img_url || (typeof metadataUrl === 'string' ? metadataUrl : '');
  const imageUrl = rawImgUrl ? assetUrl(rawImgUrl) : '';

  return (
    <div className={`image-variant ${imageEvidence['polaroid-style']}`}>
      <div className={imageEvidence['red-push-pin']} aria-hidden="true" />
      <PhotoPreview key={imageUrl} imageUrl={imageUrl} title={evidence.title} active={active} />
      <div className={imageEvidence['photo-caption']}>
        <h4 className={imageEvidence['evidence-title']}>{evidence.title}</h4>
        {evidence.description && <p className={imageEvidence['evidence-desc']}>{evidence.description}</p>}
      </div>
    </div>
  );
}
