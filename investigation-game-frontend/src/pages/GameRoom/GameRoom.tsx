import { useRoomNotifications } from '@/hooks/useRoomNotifications';
import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import { RoomContentContext } from '@/context/RoomContentContext';
import RoomMediaCacheProvider from '@/context/RoomMediaCacheProvider';
import type { GlobalFeedback } from '@/context/RoomContext.shared';
import { useGameRoom } from '@/hooks/useGameRoom';
import { useRoomPageHide } from '@/hooks/useRoomPageHide';
import { useViewedItems } from '@/hooks/useViewedItems';
import { getToken, subscribeSession } from '@/services/request';
import type { Character, Evidence, FinalStats } from '@/types';
import type { RoomUpdate } from '@/services/roomContract';
import RoomEntryState from './components/RoomStatus/RoomEntryState';
import RoomSyncStatus from './components/RoomStatus/RoomSyncStatus';
import { useRoomRealtime } from './hooks/useRoomRealtime';
import GameRoomLayout from './GameRoomLayout';
import DocumentSnapshotProvider from './tabs/EvidenceBoard/DocumentSnapshotProvider';

export default function GameRoom({ accountId, verifiedToken }: { accountId?: number; verifiedToken: string | null }) {
  const { inviteCode } = useParams<{ inviteCode: string }>();
  const token = useSyncExternalStore(subscribeSession, getToken);

  const verifiedAccount = token && token === verifiedToken ? accountId : undefined;
  return <RoomSession key={`${inviteCode}:${token}:${verifiedAccount}`} inviteCode={inviteCode} token={verifiedAccount ? token : null}
    accountId={verifiedAccount} />;
}

const noEvidence: Evidence[] = [];
const noCharacters: Character[] = [];

function RoomSession({ inviteCode, token, accountId }: { inviteCode: string | undefined; token: string | null; accountId?: number }) {
  const { t } = useTranslation();
  const {
    room,
    pageRegistration,
    isLoading,
    error,
    syncError,
    accessDenied,
    canRetry,
    retryRoom,
    isRecovering,
    content,
    queryKey,
    queryClient,
    signal,
    refreshRoomData,
    patchRoomData,
    applyRoomUpdate,
    checkRoomAccess,
    recoverRevision,
    denyAccess,
    closeVisit,
  } = useGameRoom(inviteCode, token);
  useRoomPageHide(pageRegistration?.room.id, inviteCode, pageRegistration?.departure_generation, token);

  const { viewedItems: viewedEvidences, markItemAsViewed: markEvidenceAsViewed } = useViewedItems(room?.invite_code, 'evidence');
  const { viewedItems: viewedCharacters, markItemAsViewed: markCharacterAsViewed } =
    useViewedItems(room && accountId ? `${room.id}_account_${accountId}` : undefined, 'characters');

  const [resolution, setResolution] = useState<{ inviteCode: string | undefined; message: string } | null>(null);
  const resolutionMessage = resolution?.inviteCode === inviteCode ? resolution?.message ?? null : null;
  const { toasts, addGlobalToast, dismiss, onPauseChange } = useRoomNotifications();
  const [globalFeedback, setGlobalFeedback] = useState<GlobalFeedback | null>(null);

  const timeoutsRef = useRef(new Set<number>());

  const scheduleTimeout = useCallback((callback: () => void, delay: number) => {
    const pendingTimeouts = timeoutsRef.current;
    const id = window.setTimeout(() => {
      pendingTimeouts.delete(id);
      callback();
    }, delay);
    pendingTimeouts.add(id);
  }, []);

  const setGameOverData = useCallback((message: string, stats?: FinalStats) => {
    setResolution({ inviteCode, message });
    if (stats) patchRoomData(previous => previous.final_stats ? previous : { ...previous, final_stats: stats });
  }, [inviteCode, patchRoomData]);

  useEffect(() => {
    const pendingTimeouts = timeoutsRef.current;
    return () => {
      pendingTimeouts.forEach(id => window.clearTimeout(id));
      pendingTimeouts.clear();
    };
  }, []);

  const applyUpdate = useCallback((update: RoomUpdate) => {
    const before = applyRoomUpdate(update);
    if (!before) return;
    const { notice, patch } = update;
    if (notice?.type === 'verdict') setGameOverData(notice.message);
    if (notice?.type === 'host') {
      setGlobalFeedback({ type: 'success', title: t('pages.gameRoom.departmentUpdate'), message: notice.message });
      scheduleTimeout(() => setGlobalFeedback(null), 5000);
    }
    if (notice?.type === 'trust' && accountId !== before.host_user_id) {
      addGlobalToast({
        type: 'system', title: t('gameRoom.managementTrust'), icon: 'error',
        message: t('gameRoom.trustLoss.' + notice.reason, { loss: notice.loss, remaining: patch.management_trust }),
      });
    }
    const evidenceCount = patch.released_evidence_ids?.filter(id => !before.released_evidence_ids?.includes(id)).length ?? 0;
    if (evidenceCount) addGlobalToast({
      type: 'evidence', title: t('pages.gameRoom.hooks.phase.evidenceRecovered'), icon: 'evidenceRecovered',
      message: t('pages.gameRoom.hooks.phase.evidenceRecoveredMsg', { count: evidenceCount }),
    });
    if (patch.unlocked_levels?.some(level => !before.unlocked_levels?.some(old => old.id === level.id))) addGlobalToast({
      type: 'level', title: t('pages.gameRoom.hooks.phase.phaseUnlocked'), icon: 'phaseUnlocked',
      message: t('pages.gameRoom.hooks.phase.phaseUnlockedMsg'),
    });
    const known = new Map(before.released_characters?.map(character => [character.id, character.current_status]));
    for (const character of patch.released_characters ?? []) {
      if (!known.has(character.id)) addGlobalToast({
        type: 'character', title: t('pages.gameRoom.hooks.phase.personOfInterest'), icon: 'personOfInterest',
        message: t('pages.gameRoom.hooks.phase.personOfInterestMsg'),
      });
      if (character.current_status === 'deceased' && known.get(character.id) !== 'deceased') addGlobalToast({
        type: 'system', title: t('pages.gameRoom.hooks.phase.casualtyIdentified'), icon: 'casualtyIdentified',
        message: t('pages.gameRoom.hooks.phase.casualtyIdentifiedMsg'),
      });
    }
  }, [accountId, addGlobalToast, applyRoomUpdate, scheduleTimeout, setGameOverData, t]);

  const accessExpired = useRoomRealtime({
    roomId: room?.id,
    channelName: room?.realtime_channel,
    applyRoomUpdate: applyUpdate,
    checkRoomAccess,
    recoverRevision,
    denyAccess,
  });

  if (accessDenied) return <RoomEntryState status="denied" message={accessDenied} />;
  if (isLoading) return <RoomEntryState status="loading" />;
  if (error || !room) return (
    <RoomEntryState status="unavailable" message={error} canRetry={canRetry} isRecovering={isRecovering} onRetry={retryRoom} />
  );

  return (
    <RoomDataProvider
      room={room}
      accumulatedEvidences={noEvidence}
      accumulatedCharacters={noCharacters}
      queryClient={queryClient}
      queryKey={queryKey}
      signal={signal}
      patchRoomData={patchRoomData}
      applyRoomUpdate={applyUpdate}
      closeVisit={closeVisit}
      refreshRoomData={refreshRoomData}
    >
      {syncError && <RoomSyncStatus canRetry={canRetry} />}
      <RoomUIProvider
        viewedEvidences={viewedEvidences} markEvidenceAsViewed={markEvidenceAsViewed}
        viewedCharacters={viewedCharacters} markCharacterAsViewed={markCharacterAsViewed}
        setGameOverData={setGameOverData}
        addGlobalToast={addGlobalToast}
        globalFeedback={globalFeedback} setGlobalFeedback={setGlobalFeedback}
      >
        <RoomContentContext value={content}>
          <RoomMediaCacheProvider roomId={room.id} token={token}>
            <DocumentSnapshotProvider>
              {accessExpired ? <RoomEntryState status="loading" /> :
                <GameRoomLayout accountId={accountId} resolutionMessage={resolutionMessage}
                  finalStats={room.final_stats ?? null} toasts={toasts} onDismissToast={dismiss} onToastPauseChange={onPauseChange} />}
            </DocumentSnapshotProvider>
          </RoomMediaCacheProvider>
        </RoomContentContext>
      </RoomUIProvider>
    </RoomDataProvider>
  );
}
