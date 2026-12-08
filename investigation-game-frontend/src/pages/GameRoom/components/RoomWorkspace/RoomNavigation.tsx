import { useTranslation } from 'react-i18next';
import { useRoomTabIndicator } from './useRoomTabIndicator';
import ManagementTrustMeter from './ManagementTrustMeter';
import styles from '../../GameRoomLayout.module.css';

export type WorkspaceTab = 'details' | 'evidences' | 'campaign' | 'characters';

export interface RoomNavigationProps {
  activeTab: WorkspaceTab;
  hasUnreadEvidence: boolean;
  hasUnseenCharacters: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
}

export default function RoomNavigation({
  activeTab, hasUnreadEvidence, hasUnseenCharacters, onSelectTab, managementTrust,
}: RoomNavigationProps & { managementTrust: number | null }) {
  const { t } = useTranslation();
  const rowRef = useRoomTabIndicator(activeTab);
  const tabs: { id: WorkspaceTab; label: string; indicatorTitle?: string }[] = [
    { id: 'details', label: t('pages.gameRoom.layout.tabs.caseDetails') },
    { id: 'evidences', label: t('pages.gameRoom.layout.tabs.evidences'),
      indicatorTitle: hasUnreadEvidence ? t('pages.gameRoom.layout.tabs.unreadIntel') : undefined },
    { id: 'characters', label: t('pages.gameRoom.layout.tabs.personsOfInterest', 'Persons of Interest'),
      indicatorTitle: hasUnseenCharacters ? t('pages.gameRoom.layout.tabs.unseenCharacters') : undefined },
    { id: 'campaign', label: t('pages.gameRoom.layout.tabs.campaign') },
  ];

  return (
    <header className={styles.workspaceHeader}>
      <nav className={styles.navbar}>
        <div className={styles.navLinks} ref={rowRef}>
          <span className={styles.tabHighlight} aria-hidden="true" />
          {tabs.map(({ id, label, indicatorTitle }) => (
            <button
              key={id}
              type="button"
              data-room-tab={id}
              className={`${styles.tabBtn} ${activeTab === id ? styles.activeTab : ''}`}
              aria-description={indicatorTitle}
              onClick={() => onSelectTab(id)}
            >
              <span className={styles.tabLabel}>{label}</span>
              <span className={styles.tabInk} aria-hidden="true">{label}</span>
              {indicatorTitle && <span className={styles.unreadIndicator} title={indicatorTitle} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </nav>
      {managementTrust != null && <ManagementTrustMeter trust={managementTrust} />}
    </header>
  );
}
