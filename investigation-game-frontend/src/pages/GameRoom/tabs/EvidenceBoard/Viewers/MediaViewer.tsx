import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MediaEvidence } from '@/types/evidence';
import { assetUrl } from '@/utils/assetUrl';
import { useEvidenceImageState } from '@/hooks/useCaseMedia';
import type { ImageDimensions } from '@/services/roomMediaCache';
import ViewersContainer from './ViewersContainer';
import styles from './MediaViewer.module.css';

type ImageState =
  | { status: 'loading' | 'error' }
  | { status: 'loaded'; width: number; height: number };

function EvidenceImage({ src, pending, hasSource, title, dimensions, setDimensions }: {
  src: string; pending: boolean; hasSource: boolean; title: string; dimensions?: ImageDimensions;
  setDimensions: (url: string, dimensions?: ImageDimensions) => void;
}) {
  const { t } = useTranslation();
  const [image, setImage] = useState<ImageState>({ status: 'loading' });

  if ((!src && !pending) || image.status === 'error') {
    return (
      <div className={`${styles.imageFrame} ${styles.imageUnavailable}`} role="status">
        {t(hasSource
          ? 'pages.gameRoom.evidence.viewers.media.imageLoadFailed'
          : 'pages.gameRoom.evidence.viewers.media.noMediaFound')}
      </div>
    );
  }

  const handleError = () => {
    setImage({ status: 'error' });
    setDimensions(src);
  };
  const handleLoad = ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = currentTarget;
    if (naturalWidth <= 0 || naturalHeight <= 0) {
      handleError();
      return;
    }
    const size = { width: naturalWidth, height: naturalHeight };
    setImage({ status: 'loaded', ...size });
    setDimensions(src, size);
  };
  const size = dimensions ?? (image.status === 'loaded' ? image : undefined);

  return (
    <div
      className={styles.imageFrame}
      aria-busy={!size}
      style={{ aspectRatio: size ? size.width + ' / ' + size.height : '16 / 9' }}
    >
      {!size && <div className={styles.imageSkeleton} aria-hidden="true" />}
      {src && <img
        className={styles.image}
        data-loaded={Boolean(size) || undefined}
        src={src}
        alt={title || t('pages.gameRoom.evidence.viewers.media.imageAltFallback')}
        onLoad={handleLoad}
        onError={handleError}
        draggable={false}
      />}
    </div>
  );
}

export default function MediaViewer({ evidence }: { evidence: MediaEvidence }) {
  const metadataUrl = evidence.metadata?.url;
  const source = assetUrl(evidence.img_url || (typeof metadataUrl === 'string' ? metadataUrl : ''));
  const { url: src, pending, dimensions, setDimensions } = useEvidenceImageState(source);

  return (
    <ViewersContainer>
      <div className={styles.viewer}>
        <EvidenceImage key={src} src={src} pending={pending} hasSource={Boolean(source)} title={evidence.title}
          dimensions={dimensions} setDimensions={setDimensions} />
        <div className={styles.plaque}>
          <h3 className={styles.title}><bdi>{evidence.title}</bdi></h3>
          {evidence.description && <p className={styles.description} dir="auto">{evidence.description}</p>}
        </div>
      </div>
    </ViewersContainer>
  );
}
