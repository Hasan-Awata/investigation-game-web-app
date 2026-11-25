import { Activity, lazy, Suspense } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ErrorBoundary from '@/components/ErrorBoundary';
import ChunkPending from '@/components/ChunkPending';
import type { GameRoom } from '@/types';
import CaseDetailsTab from '../../tabs/CaseDetails/CaseDetailsTab';
import PersonsOfInterestTab from '../../tabs/Characters/CharactersTab';
import RoomNavigation from './RoomNavigation';
import type { RoomNavigationProps } from './RoomNavigation';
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
  onOpenRequiredRequest: (requestId: number) => void;
  roomId: GameRoom['id'];
  campaignRoomId: GameRoom['id'] | null;
  evidenceRoomId: GameRoom['id'] | null;
  managementTrust: GameRoom['management_trust'];
  navigation: RoomNavigationProps;
  verdict: ComponentProps<typeof PersonsOfInterestTab>;
}

export default function RoomWorkspace({ roomId, campaignRoomId, evidenceRoomId, managementTrust, navigation, verdict, onOpenRequiredRequest }: RoomWorkspaceProps) {
  const { activeTab } = navigation;

  return (
    <main className={styles.workspacePanel}>
      <RoomNavigation {...navigation} managementTrust={managementTrust} />

      <div className={styles.tabContentArea}>
        {activeTab === 'details' && <CaseDetailsTab />}
        {(activeTab === 'evidences' || evidenceRoomId === roomId) && (
          <Activity key={`evidences:${roomId}`} mode={activeTab === 'evidences' ? 'visible' : 'hidden'}>
            <WorkspaceLoad><EvidenceBoardTab /></WorkspaceLoad>
          </Activity>
        )}
        {activeTab === 'characters' && (
          <PersonsOfInterestTab {...verdict} />
        )}
        {(activeTab === 'campaign' || campaignRoomId === roomId) && (
          <Activity key={`campaign:${roomId}`} mode={activeTab === 'campaign' ? 'visible' : 'hidden'}>
            <WorkspaceLoad><CampaignTab onOpenRequiredRequest={onOpenRequiredRequest} /></WorkspaceLoad>
          </Activity>
        )}
      </div>
    </main>
  );
}
