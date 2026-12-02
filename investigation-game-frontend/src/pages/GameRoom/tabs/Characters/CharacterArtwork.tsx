import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCaseMedia } from '@/hooks/useCaseMedia';
import styles from './CharacterCard.module.css';

export function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4 21v-2a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v2Z" />
    </svg>
  );
}

export function CharacterPortrait({ source, className }: { source?: string | null; className?: string }) {
  const src = useCaseMedia(source);
  const [failedSrc, setFailedSrc] = useState<string>();

  return (
    <div className={`${styles.portrait} ${className ?? ''}`} aria-hidden="true">
      {src && src !== failedSrc ? (
        <img key={src} src={src} alt="" draggable={false} onError={() => setFailedSrc(src)} />
      ) : <PersonIcon />}
    </div>
  );
}

export function DeceasedStamp() {
  const { t } = useTranslation();
  return <span className={styles.deceasedStamp}>{t('pages.gameRoom.characters.deceased')}</span>;
}
