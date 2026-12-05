import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Evidence } from '@/types';
import { assetUrl } from '@/utils/assetUrl';
import { useEvidenceImageState } from '@/hooks/useCaseMedia';
import { useMediaVisibility } from '@/hooks/useMediaVisibility';
import type { ImageDimensions } from '@/services/roomMediaCache';
import imageEvidence from './ImageEvidence.module.css';

function MissingPhoto() {
  const { t } = useTranslation();
  return <div className={imageEvidence['photo-placeholder']}>
    <span>{t('pages.gameRoom.evidence.variants.image.noImage')}</span>
  </div>;
}

function PreviewImage({ src, title, onLoad, onError }: {
  src: string; title: string; onLoad: (dimensions: ImageDimensions) => void; onError: () => void;
}) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  if (status === 'error') return <MissingPhoto />;
  return <>
    {status === 'loading' && <div className={imageEvidence['image-skeleton-loader']} />}
    <img
      src={src}
      loading={src.startsWith('blob:') ? undefined : 'lazy'}
      alt={title}
      className={imageEvidence['actual-photo']}
      onLoad={({ currentTarget }) => {
        setStatus('loaded');
        onLoad({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight });
      }}
      onError={() => {
        setStatus('error');
        onError();
      }}
      style={{ opacity: status === 'loaded' ? 1 : 0 }}
    />
  </>;
}

function PhotoPreview({ imageUrl, title, active }: { imageUrl: string; title: string; active: boolean }) {
  const [hasLoaded, setHasLoaded] = useState(false);
  const { ref, ready } = useMediaVisibility<HTMLDivElement>(active && Boolean(imageUrl));
  const { url: src, pending, setDimensions } = useEvidenceImageState(ready || hasLoaded ? imageUrl : '');

  return (
    <div className={imageEvidence['photo-frame']} ref={ref} aria-busy={pending || undefined}>
      {pending && <div className={imageEvidence['image-skeleton-loader']} aria-hidden="true" />}
      {(!imageUrl || (ready && !pending && !src)) && <MissingPhoto />}
      {src && <PreviewImage key={src} src={src} title={title}
        onLoad={dimensions => {
          setHasLoaded(true);
          setDimensions(src, dimensions);
        }}
        onError={() => setDimensions(src)}
      />}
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
