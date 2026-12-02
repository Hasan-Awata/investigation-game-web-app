import { useTranslation } from 'react-i18next';
import { useRoomTabIndicator } from './useRoomTabIndicator';
import ManagementTrustMeter from './ManagementTrustMeter';
import styles from '../../GameRoomLayout.module.css';

export type WorkspaceTab = 'details' | 'evidences' | 'campaign' | 'characters';

export interface RoomNavigationProps {
  activeTab: WorkspaceTab;
  hasUnreadEvidence: boolean;
  unreadCharacterCount: number;
  onSelectTab: (tab: WorkspaceTab) => void;
}

export default function RoomNavigation({ activeTab, hasUnreadEvidence, unreadCharacterCount, onSelectTab, managementTrust }: RoomNavigationProps & { managementTrust: number | null }) {
  const { t } = useTranslation();
  const rowRef = useRoomTabIndicator(activeTab);
  const tabs: { id: WorkspaceTab; label: string; unreadTitle?: string }[] = [
    { id: 'details', label: t('pages.gameRoom.layout.tabs.caseDetails') },
    { id: 'evidences', label: t('pages.gameRoom.layout.tabs.evidences'),
      unreadTitle: hasUnreadEvidence ? t('pages.gameRoom.layout.tabs.unreadIntel') : undefined },
    { id: 'characters', label: t('pages.gameRoom.layout.tabs.personsOfInterest', 'Persons of Interest'),
      unreadTitle: unreadCharacterCount > 0 ? t('pages.gameRoom.characterFolio.unreadCharacters', { count: unreadCharacterCount }) : undefined },
    { id: 'campaign', label: t('pages.gameRoom.layout.tabs.campaign') },
  ];

  return (
    <header className={styles.workspaceHeader}>
      <nav className={styles.navbar}>
        <div className={styles.navLinks} ref={rowRef}>
          <span className={styles.tabHighlight} aria-hidden="true" />
          {tabs.map(({ id, label, unreadTitle }) => (
            <button
              key={id}
              type="button"
              data-room-tab={id}
              className={`${styles.tabBtn} ${activeTab === id ? styles.activeTab : ''}`}
              onClick={() => onSelectTab(id)}
            >
              <span className={styles.tabLabel}>{label}</span>
              <span className={styles.tabInk} aria-hidden="true">{label}</span>
              {unreadTitle && <span className={styles.unreadIndicator} title={unreadTitle} />}
            </button>
          ))}
        </div>
      </nav>
      {managementTrust != null && <ManagementTrustMeter trust={managementTrust} />}
    </header>
  );
}
