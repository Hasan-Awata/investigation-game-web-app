import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DndContext } from '@dnd-kit/core';
import { useRoomData, useRoomSelection, useRoomUI } from '@/context/RoomContext.shared';
import { useRoomRecords } from '@/context/RoomContentContext';
import { PersonalBoardContext } from '@/context/PersonalBoardContext';
import type { ToastNotification } from '@/context/RoomContext.shared';
import { useLeaveRoom } from '@/hooks/useLeaveRoom';
import { useSuspectVerdict } from '@/hooks/useSuspectVerdict';
import { usePersonalBoard } from '@/hooks/usePersonalBoard';
import type { Character, FinalStats, GameRoom } from '@/types';
import GameEndOverlay from './components/GameEffects/GameEndOverlay';
import RoomExitDialog from './components/RoomDialogs/RoomExitDialog';
import RoomFeedbackDialog from './components/RoomDialogs/RoomFeedbackDialog';
import RoomDragOverlay from './components/RoomDragOverlay/RoomDragOverlay';
import RoomSidebar from './components/RoomSidebar/RoomSidebar';
import type { SidebarTab } from './components/RoomSidebar/RoomSidebar';
import RoomToasts from './components/RoomToasts/RoomToasts';
import type { WorkspaceTab } from './components/RoomWorkspace/RoomNavigation';
import RoomWorkspace from './components/RoomWorkspace/RoomWorkspace';
import { useRoomDragAndDrop } from './hooks/useRoomDragAndDrop';
import styles from './GameRoomLayout.module.css';

interface GameRoomLayoutProps {
  accountId?: number;
  resolutionMessage: string | null;
  finalStats: FinalStats | null;
  toasts: (ToastNotification & { visible?: boolean })[];
  onDismissToast?: (id: string) => void;
  onToastPauseChange?: (paused: boolean) => void;
}

const selectWorkspace = ({ id, invite_code, case_id, host_user_id, status, management_trust, released_evidence_ids,
  released_characters, accumulated_characters }: GameRoom) => ({
  id, invite_code, case_id, host_user_id, status, management_trust, released_evidence_ids,
  released_characters, accumulated_characters,
});

export default function GameRoomLayout({ accountId, resolutionMessage, finalStats, toasts, onDismissToast, onToastPauseChange }: GameRoomLayoutProps) {
  const { t } = useTranslation();
  const room = useRoomSelection(selectWorkspace);
  const { accumulatedEvidences: initialEvidence, accumulatedCharacters, refreshRoomData, patchRoomData, applyRoomUpdate, closeVisit, signal, queryKey } = useRoomData();
  const { viewedEvidences, viewedCharacters, markCharacterAsViewed, globalFeedback, setGlobalFeedback, setGameOverData, addGlobalToast } = useRoomUI();

  const [workspace, setWorkspace] = useState(() => initialWorkspace(room.id));
  if (workspace.roomId !== room.id) {
    setWorkspace(initialWorkspace(room.id));
  }
  const { activeTab, visitedTabs } = workspace;
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('agents');
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [animateEvidenceSidebar, setAnimateEvidenceSidebar] = useState(false);
  const sidebarId = useId();
  const sidebarFrameRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarHandleLabel = t(isSidebarCollapsed ? 'gameRoom.expandPanel' : 'gameRoom.collapsePanel');
  const [showExitWarning, setShowExitWarning] = useState(false);
  const closeExitWarning = () => setShowExitWarning(false);
  const departure = useLeaveRoom(room, closeExitWarning, signal, queryKey, closeVisit);

  const evidenceContent = useRoomRecords('evidence', room.released_evidence_ids ?? [], activeTab === 'evidences');
  const accumulatedEvidences = room.released_evidence_ids ? evidenceContent.records : initialEvidence;
  const roster = useRoomRecords('character', room.released_characters?.map(character => character.id) ?? [], false);
  const characters = useMemo(() => {
    if (!room.released_characters) return accumulatedCharacters;
    const statuses = new Map(room.released_characters.map(character => [character.id, character.current_status]));
    return roster.records.map(record => ({
      ...record, current_status: statuses.get(record.id) ?? record.default_status, is_unlocked: true as const,
    }));
  }, [accumulatedCharacters, room.released_characters, roster.records]);
  const board = usePersonalBoard(accountId, room, characters, room.released_characters ?? accumulatedCharacters);
  const pinCharacter = ({ id, name }: Pick<Character, 'id' | 'name'>) => {
    if (!board.addSuspect(id)) return;
    addGlobalToast({
      type: 'character',
      title: t('pages.gameRoom.campaign.dossier.pinned'),
      message: t('pages.gameRoom.campaign.dossier.pinnedMessage', { name }),
      icon: 'pin',
    });
  };
  const characterContent = useRoomRecords('character', board.placedIds, activeTab === 'characters');
  const verdict = useSuspectVerdict(room, refreshRoomData, setGameOverData, accountId, board.getGuiltyIds, patchRoomData, signal, applyRoomUpdate);

  useLayoutEffect(() => {
    const frame = sidebarFrameRef.current;
    const panel = sidebarRef.current;
    if (!frame || !panel) return;
    const updateHeight = () => frame.style.setProperty('--sidebar-panel-height', `${panel.getBoundingClientRect().height}px`);
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(panel, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);


  const selectSidebarTab = (tab: SidebarTab) => {
    setSidebarTab(tab);
    setSidebarCollapsed(false);
  };

  const selectWorkspaceTab = (tab: WorkspaceTab) => {
    if (tab === activeTab) return;
    setAnimateEvidenceSidebar(false);
    setWorkspace({ roomId: room.id, activeTab: tab, visitedTabs: new Set([...visitedTabs, tab]) });
  };

  const drag = useRoomDragAndDrop({
    accumulatedEvidences,
    boardCharacters: board.cards,
    areCharacterPoolsVisible: activeTab === 'characters',
    handleCharacterDrop: board.moveSuspect,
  });

  const hasUnreadEvidence = room.released_evidence_ids?.some(id => !viewedEvidences.has(id))
    ?? accumulatedEvidences.some(evidence => !viewedEvidences.has(evidence.id));
  const unreadCharacterCount = board.placedIds.filter(id => !viewedCharacters.has(id)).length;

  return (
    <DndContext {...drag.contextProps}>
      <div
        className={`${styles.layoutContainer} ${isSidebarCollapsed ? styles.sidebarCollapsed : ''}`}
        data-workspace-tab={activeTab}
        data-sidebar-dragging={drag.isDragging}
        data-evidence-sidebar-motion={animateEvidenceSidebar || undefined}
      >
        {globalFeedback && (
          <RoomFeedbackDialog
            {...globalFeedback}
            acknowledgeLabel={t('pages.gameRoom.layout.acknowledge')}
            onAcknowledge={() => setGlobalFeedback(null)}
          />
        )}

        {showExitWarning && (
          <RoomExitDialog
            isLeaving={departure.isPending}
            onCancel={closeExitWarning}
            onLeave={() => departure.mutate()}
          />
        )}

        <RoomToasts toasts={toasts} onDismiss={onDismissToast} onPauseChange={onToastPauseChange} />
        <GameEndOverlay status={room.status} resolutionMessage={finalStats?.failure_reason === 'failed_trust' ? t('gameRoom.trustDepleted') : resolutionMessage} finalStats={finalStats} />

        <div ref={sidebarFrameRef} className={styles.sidebarFrame}>
          <button
            type="button"
            className={styles.sidebarHandle}
            onClick={() => {
              if (activeTab === 'evidences') setAnimateEvidenceSidebar(true);
              setSidebarCollapsed(collapsed => !collapsed);
            }}
            disabled={drag.isDragging}
            aria-expanded={!isSidebarCollapsed}
            aria-controls={sidebarId}
            aria-label={sidebarHandleLabel}
            title={sidebarHandleLabel}
          >
            <span className={styles.sidebarGrip} aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </button>
          <div className={styles.sidebarClip}>
            <RoomSidebar
              sidebarRef={sidebarRef}
              sidebarId={sidebarId}
              sidebarTab={sidebarTab}
              isSidebarCollapsed={isSidebarCollapsed}
              onSelectTab={selectSidebarTab}
              onExit={() => setShowExitWarning(true)}
            />
          </div>
        </div>

        <PersonalBoardContext.Provider value={{
          hasAdded: id => board.selectableIds.has(id),
          addSuspect: pinCharacter,
          removeSuspect: board.removeSuspect,
          markIntelRead: markCharacterAsViewed,
        }}>
          <RoomWorkspace
            isDragging={drag.isDragging}
            evidence={{ evidences: accumulatedEvidences, content: evidenceContent }}
            roomId={room.id}
            visitedTabs={visitedTabs}
            managementTrust={room.management_trust}
            boardPersistenceError={board.hasPersistenceError}
            navigation={{ activeTab, hasUnreadEvidence, unreadCharacterCount, onSelectTab: selectWorkspaceTab }}
            verdict={{
              pools: board.pools,
              content: characterContent,
              canFile: verdict.canFile,
              viewedCharacters,
              removeCharacter: board.removeSuspect,
              isSubmitting: verdict.isSubmitting,
              feedback: verdict.feedback,
              submitVerdict: verdict.submitVerdict,
              clearFeedback: verdict.clearFeedback,
            }}
          />
        </PersonalBoardContext.Provider>

        <RoomDragOverlay evidence={drag.activeEvidence} character={drag.activeCharacter} />
      </div>
    </DndContext>
  );
}

function initialWorkspace(roomId: number) {
  return { roomId, activeTab: 'details' as WorkspaceTab, visitedTabs: new Set<WorkspaceTab>(['details']) };
}
