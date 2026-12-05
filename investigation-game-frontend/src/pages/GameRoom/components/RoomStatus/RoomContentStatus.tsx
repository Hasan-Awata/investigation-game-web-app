import { useTranslation } from 'react-i18next';
import styles from '../../GameRoomLayout.module.css';

export default function RoomContentStatus({ pending, error, retry }: {
  pending: boolean;
  error: boolean;
  retry: () => void;
}) {
  const { t } = useTranslation();
  if (error) {
    return <div className={styles.contentStatus} role="status">
      <span>{t('pages.gameRoom.content.failed')}</span>
      <button type="button" onClick={retry}>{t('retry')}</button>
    </div>;
  }
  return pending ? <p className={styles.contentStatus} role="status">{t('pages.gameRoom.content.loading')}</p> : null;
}
