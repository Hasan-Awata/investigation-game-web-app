import { Activity, lazy, Suspense } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ErrorBoundary from '@/components/ErrorBoundary';
import ChunkPending from '@/components/ChunkPending';
import type { GameRoom } from '@/types';
import CaseDetailsTab from '../../tabs/CaseDetails/CaseDetailsTab';
import PersonsOfInterestTab from '../../tabs/Characters/CharactersTab';
import RoomNavigation from './RoomNavigation';
import type { RoomNavigationProps, WorkspaceTab } from './RoomNavigation';
import styles from '../../GameRoomLayout.module.css';

const EvidenceBoardTab = lazy(() => import('../../tabs/EvidenceBoard/EvidenceBoardTab'));
const CampaignTab = lazy(() => import('../../tabs/Campaign/CampaignTab'));

function WorkspaceLoad({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <ErrorBoundary fallback={<p className="terminal-text" role="alert">{t('routeLoad.failed')}</p>}>
      <Suspense fallback={<ChunkPending />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

interface RoomWorkspaceProps {
  accountId?: number;
  isDragging: boolean;
  roomId: GameRoom['id'];
  visitedTabs: ReadonlySet<WorkspaceTab>;
  managementTrust: GameRoom['management_trust'];
  boardPersistenceError: boolean;
  navigation: RoomNavigationProps;
  verdict: ComponentProps<typeof PersonsOfInterestTab>;
  evidence: Pick<ComponentProps<typeof EvidenceBoardTab>, 'evidences' | 'content'>;
}

export default function RoomWorkspace({ accountId, roomId, visitedTabs, managementTrust, boardPersistenceError, navigation, verdict, evidence, isDragging }: RoomWorkspaceProps) {
  const { t } = useTranslation();
  const { activeTab } = navigation;

  return (
    <main className={styles.workspacePanel}>
      <RoomNavigation {...navigation} managementTrust={managementTrust} />
      {boardPersistenceError && <p className={styles.boardPersistenceNotice} role="status">{t('pages.gameRoom.characterFolio.persistenceUnavailable')}</p>}

      <div className={styles.tabContentArea} data-room-media-viewport="">
        <Activity key={`details:${roomId}`} mode={activeTab === 'details' ? 'visible' : 'hidden'}>
          <CaseDetailsTab />
        </Activity>
        {visitedTabs.has('evidences') && (
          <Activity key={`evidences:${roomId}`} mode={activeTab === 'evidences' ? 'visible' : 'hidden'}>
            <WorkspaceLoad><EvidenceBoardTab {...evidence} isVisible={activeTab === 'evidences'} isDragging={isDragging} /></WorkspaceLoad>
          </Activity>
        )}
        {visitedTabs.has('characters') && (
          <Activity key={`characters:${roomId}`} mode={activeTab === 'characters' ? 'visible' : 'hidden'}>
            <PersonsOfInterestTab {...verdict} isVisible={activeTab === 'characters'} />
          </Activity>
        )}
        {visitedTabs.has('campaign') && (
          <Activity key={`campaign:${accountId}:${roomId}`} mode={activeTab === 'campaign' ? 'visible' : 'hidden'}>
            <WorkspaceLoad><CampaignTab accountId={accountId} isVisible={activeTab === 'campaign'} /></WorkspaceLoad>
          </Activity>
        )}
      </div>
    </main>
  );
}
