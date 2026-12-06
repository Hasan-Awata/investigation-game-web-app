import { useMemo, useState, type ReactNode } from 'react';
import type { RoomDataState, RoomUIState } from './RoomContext.shared';
import {
  RoomDataContext,
  RoomUIContext,
  type ToastNotification,
  type GlobalFeedback
} from './RoomContext.shared';

export function RoomDataProvider({
  children, room, accumulatedEvidences, accumulatedCharacters, refreshRoomData, patchRoomData, applyRoomUpdate, closeVisit, queryClient, queryKey, signal
}: RoomDataState & { children: ReactNode }) {
  // The entry value covers teardown while query observers are being removed.
  const [entry] = useState(room);
  const fallback = queryKey ? entry : room;
  const value = useMemo(() => ({
    room: fallback, accumulatedEvidences, accumulatedCharacters, refreshRoomData, patchRoomData, applyRoomUpdate, closeVisit, queryClient, queryKey, signal
  }), [fallback, accumulatedEvidences, accumulatedCharacters, refreshRoomData, patchRoomData, applyRoomUpdate, closeVisit, queryClient, queryKey, signal]);

  return <RoomDataContext.Provider value={value}>{children}</RoomDataContext.Provider>;
}

export function RoomUIProvider({
  children, viewedEvidences, viewedCharacters, globalFeedback,
  markEvidenceAsViewed, markCharacterAsViewed,
  setGameOverData, addGlobalToast, setGlobalFeedback
}: RoomUIState & { children: ReactNode }) {
  const value = useMemo(() => ({
    viewedEvidences, viewedCharacters, globalFeedback,
    markEvidenceAsViewed, markCharacterAsViewed,
    setGameOverData, addGlobalToast, setGlobalFeedback
  }), [viewedEvidences, viewedCharacters, globalFeedback, markEvidenceAsViewed, markCharacterAsViewed, setGameOverData, addGlobalToast, setGlobalFeedback]);

  return <RoomUIContext.Provider value={value}>{children}</RoomUIContext.Provider>;
}

export type { ToastNotification, GlobalFeedback };
