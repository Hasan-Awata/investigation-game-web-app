import { useRoomNotifications } from '@/hooks/useRoomNotifications';
import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import { useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { RoomDataProvider, RoomUIProvider } from '@/context/RoomContext';
import RoomContentProvider from '@/context/RoomContentProvider';
import RoomMediaCacheProvider from '@/context/RoomMediaCacheProvider';
import type { GlobalFeedback } from '@/context/RoomContext.shared';
import { useGameRoom } from '@/hooks/useGameRoom';
import { useRoomPageHide } from '@/hooks/useRoomPageHide';
import { useViewedItems } from '@/hooks/useViewedItems';
import { getToken, subscribeSession } from '@/services/request';
import type { FinalStats } from '@/types';
import RoomEntryState from './components/RoomStatus/RoomEntryState';
import RoomSyncStatus from './components/RoomStatus/RoomSyncStatus';
import { useRoomRealtime } from './hooks/useRoomRealtime';
import GameRoomLayout from './GameRoomLayout';
import DocumentSnapshotProvider from './tabs/EvidenceBoard/DocumentSnapshotProvider';

export default function GameRoom({ accountId, verifiedToken }: { accountId?: number; verifiedToken: string | null }) {
  const { inviteCode } = useParams<{ inviteCode: string }>();
  const queryClient = useQueryClient();
  const subscribe = useCallback((listener: () => void) => {
    let previous = getToken();
    return subscribeSession(() => {
      const token = getToken();
      if (previous === token) return;
      previous = token;
      const queryKey = ['gameRoom', inviteCode];
      void queryClient.cancelQueries({ queryKey });
      queryClient.removeQueries({ queryKey });
      listener();
    });
  }, [inviteCode, queryClient]);
  const token = useSyncExternalStore(subscribe, getToken);

  const verifiedAccount = token && token === verifiedToken ? accountId : undefined;
  return <RoomSession key={`${inviteCode}:${token}:${verifiedAccount}`} inviteCode={inviteCode} token={verifiedAccount ? token : null}
    accountId={verifiedAccount} />;
}

function RoomSession({ inviteCode, token, accountId }: { inviteCode: string | undefined; token: string | null; accountId?: number }) {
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
    accumulatedEvidences,
    accumulatedCharacters,
    refreshRoomData,
    patchRoomData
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

  useRoomRealtime({
    roomId: room?.id,
    channelName: room?.realtime_channel,
    patchRoomData,
    refreshRoomData,
    setGlobalFeedback,
    setGameOverData,
    addGlobalToast,
    scheduleTimeout,
  });

  if (accessDenied) return <RoomEntryState status="denied" message={accessDenied} />;
  if (isLoading) return <RoomEntryState status="loading" />;
  if (error || !room) return (
    <RoomEntryState status="unavailable" message={error} canRetry={canRetry} isRecovering={isRecovering} onRetry={retryRoom} />
  );

  return (
    <RoomDataProvider
      room={room}
      accumulatedEvidences={accumulatedEvidences}
      accumulatedCharacters={accumulatedCharacters}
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
        <RoomContentProvider key={room.id} roomId={room.id} stamps={room.content_stamps} token={token}>
          <RoomMediaCacheProvider roomId={room.id} token={token} room={room}>
            <DocumentSnapshotProvider>
              <GameRoomLayout accountId={accountId} resolutionMessage={resolutionMessage}
                finalStats={room.final_stats ?? null} toasts={toasts} onDismissToast={dismiss} onToastPauseChange={onPauseChange} />
            </DocumentSnapshotProvider>
          </RoomMediaCacheProvider>
        </RoomContentProvider>
      </RoomUIProvider>
    </RoomDataProvider>
  );
}
