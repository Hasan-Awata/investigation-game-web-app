import { memo, type Ref } from 'react';
import { useRoomSelection } from '@/context/RoomContext.shared';
import { useTranslation } from 'react-i18next';
import LanguageToggle from '@/components/LanguageToggle';
import type { GameRoom } from '@/types';
import { getLocalUser } from '@/utils/userState';
import ActiveAgents from '../ActiveAgents/ActiveAgents';
import AgentNotepad from '../AgentNotepad/AgentNotepad';
import SessionCode from './SessionCode';
import { FileEditIcon } from './icons/file-edit';
import LeaveSessionIcon from './icons/LeaveSessionIcon';
import { Settings01Icon } from './icons/settings-01';
import { UserGroupIcon } from './icons/user-group';
import styles from '../../GameRoomLayout.module.css';

export type SidebarTab = 'ledger' | 'agents' | 'settings';

interface RoomSidebarProps {
  sidebarRef: Ref<HTMLElement>;
  sidebarId: string;
  sidebarTab: SidebarTab;
  isSidebarCollapsed: boolean;
  onSelectTab: (tab: SidebarTab) => void;
  onExit: () => void;
}

const selectSidebar = ({ id, invite_code, users, host_user_id, status }: GameRoom) =>
  ({ id, invite_code, users, host_user_id, status });

export default memo(function RoomSidebar({
  sidebarRef, sidebarId, sidebarTab, isSidebarCollapsed, onSelectTab, onExit,
}: RoomSidebarProps) {
  const { t } = useTranslation();
  const room = useRoomSelection(selectSidebar);

  return (
    <aside ref={sidebarRef} id={sidebarId} className={styles.sidebarPanel}
      inert={isSidebarCollapsed} aria-hidden={isSidebarCollapsed || undefined}>
      <div className={styles.sidebarSection}>
        <div className={styles.sidebarToggleHeader}>
          <button
            type="button"
            className={`${styles.toggleIconBtn} ${sidebarTab === 'agents' ? styles.activeToggle : ''}`}
            onClick={() => onSelectTab('agents')} title={t('gameRoom.activeAgents')}
            aria-label={t('gameRoom.activeAgents')} aria-pressed={sidebarTab === 'agents'}
          >
            <UserGroupIcon className={styles.sidebarAnimatedIcon} size={18} />
          </button>
          <button
            type="button"
            className={`${styles.toggleIconBtn} ${sidebarTab === 'ledger' ? styles.activeToggle : ''}`}
            onClick={() => onSelectTab('ledger')} title={t('components.agentNotepad.fieldLedger', 'Field Ledger')}
            aria-label={t('components.agentNotepad.fieldLedger', 'Field Ledger')} aria-pressed={sidebarTab === 'ledger'}
          >
            <FileEditIcon className={styles.sidebarAnimatedIcon} size={18} />
          </button>
          <button
            type="button"
            className={`${styles.toggleIconBtn} ${sidebarTab === 'settings' ? styles.activeToggle : ''}`}
            onClick={() => onSelectTab('settings')} title={t('gameRoom.settings.title')}
            aria-label={t('gameRoom.settings.title')} aria-pressed={sidebarTab === 'settings'}
          >
            <Settings01Icon className={styles.sidebarAnimatedIcon} size={18} />
          </button>
          <button
            type="button"
            className={`${styles.toggleIconBtn} ${styles.leaveBtn}`}
            onClick={event => {
              event.currentTarget.focus();
              onExit();
            }}
            title={t('pages.gameRoom.layout.tabs.returnToMenu', 'Leave session')}
            aria-label={t('pages.gameRoom.layout.tabs.returnToMenu', 'Leave session')}
            aria-haspopup="dialog"
          >
            <LeaveSessionIcon className={styles.sidebarAnimatedIcon} />
          </button>
        </div>

        <div className={styles.sidebarToggleContent}>
          {sidebarTab === 'agents' ? (
            <>
              <SessionCode key={room.invite_code} inviteCode={room.invite_code} />
              <div className={styles.sidebarAgentsList}>
                <ActiveAgents key={room.id} users={room.users} hostUserId={room.host_user_id}
                  canRemovePlayers={room.status === 'active' && getLocalUser()?.id === room.host_user_id} />
              </div>
            </>
          ) : sidebarTab === 'settings' ? (
            <div className={styles.settingsRow}>
              <span>{t('gameRoom.settings.language')}</span>
              <LanguageToggle />
            </div>
          ) : (
            <AgentNotepad roomId={room.id} />
          )}
        </div>
      </div>
    </aside>
  );
});
