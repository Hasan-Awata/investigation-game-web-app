import type { NotificationIconName } from '@/components/notificationIcons';
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { notifyManager, replaceEqualDeep, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { RoomStateUpdater } from '@/services/roomState';
import type { RoomUpdate } from '@/services/roomContract';
import type { GameRoom, Evidence, Character, FinalStats, RoomState } from '../types';

export interface ToastNotification {
  id: string;
  type: 'evidence' | 'level' | 'character' | 'system';
  title: string;
  message: string;
  icon: NotificationIconName;
}

export interface GlobalFeedback {
  type: 'success' | 'error';
  title: string;
  message: string;
}

export interface RoomDataState {
  room: GameRoom;
  accumulatedEvidences: Evidence[];
  accumulatedCharacters: Character[];
  refreshRoomData: (confirmAccess?: boolean) => Promise<void>;
  patchRoomData?: (update: RoomStateUpdater) => void;
  applyRoomUpdate?: (update: RoomUpdate) => void;
  closeVisit?: () => void;
  queryClient?: QueryClient;
  queryKey?: QueryKey;
  signal?: AbortSignal;
}

export interface RoomUIState {
  viewedEvidences: Set<number>;
  viewedCharacters: Set<number>;
  globalFeedback: GlobalFeedback | null;
  markEvidenceAsViewed: (id: number) => void;
  markCharacterAsViewed: (id: number) => void;
  setGameOverData: (message: string, stats?: FinalStats) => void;
  addGlobalToast: (toast: Omit<ToastNotification, 'id'>) => void;
  setGlobalFeedback: (feedback: GlobalFeedback | null) => void;
}

const RoomDataContext = createContext<RoomDataState | undefined>(undefined);
const RoomUIContext = createContext<RoomUIState | undefined>(undefined);

export function useRoomData() {
  const context = useContext(RoomDataContext);
  if (context === undefined) throw new Error('useRoomData must be used within a RoomDataProvider');
  return context;
}

export function useRoomSelection<T>(select: (room: GameRoom) => T): T {
  const { queryClient, queryKey, room } = useRoomData();
  const subscribe = useCallback((listener: () => void) => {
    if (!queryClient || !queryKey) return () => {};
    const notify = notifyManager.batchCalls(listener);
    return queryClient.getQueryCache().subscribe(event => {
      if (event.query.queryKey !== queryKey) return;
      if (event.type === 'updated' && event.action.type === 'success') notify();
    });
  }, [queryClient, queryKey]);
  const snapshot = useMemo(() => roomSelectionSnapshot(
    () => (queryKey ? queryClient?.getQueryData<RoomState>(queryKey) : undefined) ?? room, select,
  ), [queryClient, queryKey, room, select]);
  return useSyncExternalStore(subscribe, snapshot);
}

function roomSelectionSnapshot<T>(read: () => GameRoom, select: (room: GameRoom) => T) {
  let selected: T;
  return () => {
    selected = replaceEqualDeep(selected, select(read()));
    return selected;
  };
}

export function useRoomUI() {
  const context = useContext(RoomUIContext);
  if (context === undefined) throw new Error('useRoomUI must be used within a RoomUIProvider');
  return context;
}

export { RoomDataContext, RoomUIContext };
