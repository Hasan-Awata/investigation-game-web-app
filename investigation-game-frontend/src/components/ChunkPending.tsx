import { useTranslation } from 'react-i18next';
import styles from './ChunkPending.module.css';

export default function ChunkPending() {
  const { t } = useTranslation();
  return (
    <div className="terminal-text" role="status">
      <span className={styles.indicator} aria-hidden="true" />
      {t('routeLoad.pending')}
    </div>
  );
}
