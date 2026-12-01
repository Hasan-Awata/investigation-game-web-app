import { useTranslation } from 'react-i18next';
import styles from './ChunkPending.module.css';

export function PendingIndicator({ inline = false }: { inline?: boolean }) {
  return <span className={inline ? styles.inlineIndicator : styles.indicator} aria-hidden="true" />;
}

export default function ChunkPending() {
  const { t } = useTranslation();
  return (
    <div className="terminal-text" role="status">
      <PendingIndicator />
      {t('routeLoad.pending')}
    </div>
  );
}
