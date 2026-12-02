import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DndContext } from '@dnd-kit/core';
import { useRoomData, useRoomUI } from '@/context/RoomContext.shared';
import { PersonalBoardContext } from '@/context/PersonalBoardContext';
import type { ToastNotification } from '@/context/RoomContext.shared';
import { useInvestigationRequest } from '@/hooks/useInvestigationRequest';
import { useLeaveRoom } from '@/hooks/useLeaveRoom';
import { useRoomPageHide } from '@/hooks/useRoomPageHide';
import { useSuspectVerdict } from '@/hooks/useSuspectVerdict';
import { usePersonalBoard } from '@/hooks/usePersonalBoard';
import type { FinalStats } from '@/types';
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

export default function GameRoomLayout({ accountId, resolutionMessage, finalStats, toasts, onDismissToast, onToastPauseChange }: GameRoomLayoutProps) {
  const { t } = useTranslation();
  const { room, accumulatedEvidences, accumulatedCharacters, refreshRoomData } = useRoomData();
  const { viewedEvidences, viewedCharacters, markCharacterAsViewed, globalFeedback, setGlobalFeedback, setGameOverData } = useRoomUI();

  const [workspace, setWorkspace] = useState(() => initialWorkspace(room.id));
  if (workspace.roomId !== room.id) {
    setWorkspace(initialWorkspace(room.id));
  }
  const { activeTab, visitedTabs } = workspace;
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('agents');
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [animateEvidenceSidebar, setAnimateEvidenceSidebar] = useState(false);
  const [requestDisclosure, setRequestDisclosure] = useState({ roomId: room.id, expanded: false });
  if (requestDisclosure.roomId !== room.id) {
    setRequestDisclosure({ roomId: room.id, expanded: false });
  }
  const setRequestListExpanded = (expanded: boolean) => setRequestDisclosure({ roomId: room.id, expanded });
  const sidebarId = useId();
  const sidebarFrameRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const collapsedDragEdgeRef = useRef<HTMLDivElement>(null);
  const sidebarHandleLabel = t(isSidebarCollapsed ? 'gameRoom.expandPanel' : 'gameRoom.collapsePanel');
  const [showExitWarning, setShowExitWarning] = useState(false);
  const closeExitWarning = () => setShowExitWarning(false);
  const departure = useLeaveRoom(room, closeExitWarning);

  const board = usePersonalBoard(accountId, room, accumulatedCharacters);
  const request = useInvestigationRequest(room, refreshRoomData, board.selectableIds);
  const verdict = useSuspectVerdict(room, refreshRoomData, setGameOverData, accountId, board.getGuiltyIds);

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

  useRoomPageHide(room.id, room.invite_code);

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
    sidebarRef: isSidebarCollapsed ? collapsedDragEdgeRef : sidebarRef,
    isTrayVisible: !isSidebarCollapsed && sidebarTab === 'procedural',
    areCharacterPoolsVisible: activeTab === 'characters',
    showProceduralTray: () => selectSidebarTab('procedural'),
    addEvidenceToTray: request.addEvidenceToTray,
    addCharacterToTray: request.addCharacterToTray,
    handleCharacterDrop: board.moveSuspect,
  });

  const hasUnreadEvidence = accumulatedEvidences.some(ev => !viewedEvidences.has(ev.id));
  const unreadCharacterCount = board.cards.filter(character => !viewedCharacters.has(character.id)).length;

  return (
    <DndContext {...drag.contextProps}>
      <div
        className={`${styles.layoutContainer} ${isSidebarCollapsed ? styles.sidebarCollapsed : ''}`}
        data-workspace-tab={activeTab}
        data-sidebar-dragging={drag.isDragging}
        data-evidence-sidebar-motion={animateEvidenceSidebar || undefined}
        data-sidebar-drop-available={isSidebarCollapsed && Boolean(drag.activeEvidence || drag.activeCharacter)
          && room.status === 'active' && !request.isSubmitting}
        onPointerDownCapture={drag.trackPendingPointer}
      >
        {globalFeedback && (
          <RoomFeedbackDialog
            {...globalFeedback}
            acknowledgeLabel={t('pages.gameRoom.layout.acknowledge')}
            onAcknowledge={() => setGlobalFeedback(null)}
          />
        )}

        {request.feedback && (
          <RoomFeedbackDialog
            type={request.feedback.type}
            title={t('pages.gameRoom.evidence.board.requestDenied')}
            message={request.feedback.message}
            acknowledgeLabel={t('pages.gameRoom.evidence.board.acknowledge')}
            onAcknowledge={request.clearFeedback}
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
          {isSidebarCollapsed && <div ref={collapsedDragEdgeRef} className={styles.sidebarDragEdge} aria-hidden="true" />}
          <div className={styles.sidebarClip}>
            <RoomSidebar
              sidebarRef={sidebarRef}
              room={room}
              sidebarId={sidebarId}
              sidebarTab={sidebarTab}
              isSidebarCollapsed={isSidebarCollapsed}
              onSelectTab={selectSidebarTab}
              onExit={() => setShowExitWarning(true)}
              requestTray={{
                accumulatedEvidences,
                accumulatedCharacters: board.cards,
                trayEvidences: request.trayEvidences,
                trayCharacters: request.trayCharacters,
                selectedRequestId: request.selectedRequestId,
                selectRequest: request.selectRequest,
                proceduralRequests: request.proceduralRequests,
                completedRequestIds: request.completedRequestIds,
                isRequestListExpanded: requestDisclosure.expanded,
                onRequestListExpandedChange: expanded => {
                  if (!expanded) request.clearSelection();
                  setRequestListExpanded(expanded);
                },
                isRoomActive: room.status === 'active',
                removeItem: request.removeItem,
                isSubmitting: request.isSubmitting,
                submitRequest: request.submitRequest,
              }}
            />
          </div>
        </div>

        <PersonalBoardContext.Provider value={{
          hasAdded: id => board.selectableIds.has(id),
          addSuspect: board.addSuspect,
          markIntelRead: markCharacterAsViewed,
        }}>
          <RoomWorkspace
            isDragging={drag.isDragging}
            onOpenRequiredRequest={requestId => {
              setSidebarCollapsed(false);
              setSidebarTab('procedural');
              setRequestListExpanded(true);
              request.selectRequest(requestId);
            }}
            roomId={room.id}
            visitedTabs={visitedTabs}
            managementTrust={room.management_trust}
            boardPersistenceError={board.hasPersistenceError}
            navigation={{ activeTab, hasUnreadEvidence, unreadCharacterCount, onSelectTab: selectWorkspaceTab }}
            verdict={{
              pools: board.pools,
              canFile: verdict.canFile,
              viewedCharacters,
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
