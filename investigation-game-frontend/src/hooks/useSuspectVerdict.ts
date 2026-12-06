import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { submitSuspectVerdict, type SubmitSuspectVerdictResponse } from '@/services/api';
import { InvalidPayload } from '@/services/decode';
import { clearRoomSessionData } from '@/utils/storage';
import { isVerdictReady } from '@/utils/characterVerdict';
import { useGameMutation } from './useGameMutation';
import type { RoomStateUpdater } from '@/services/roomState';
import type { RoomUpdate } from '@/services/roomContract';
import type { FinalStats, GameRoom } from '@/types';

interface VerdictScope {
  roomId: number;
  inviteCode: string;
  accountId: number | undefined;
}

interface VerdictState {
  scope: VerdictScope;
  feedback: { type: 'success' | 'error'; message: string } | null;
  isSubmitting: boolean;
}

interface VerdictSubmission {
  scope: VerdictScope;
  guiltyIds: number[];
}

function createState(room: GameRoom, accountId: number | undefined): VerdictState {
  return {
    scope: { roomId: room.id, inviteCode: room.invite_code, accountId },
    feedback: null,
    isSubmitting: false,
  };
}

export function useSuspectVerdict(
  room: GameRoom,
  refreshRoomData: () => void | Promise<void>,
  setGameOverData: (message: string, stats?: FinalStats) => void,
  accountId: number | undefined,
  getGuiltyIds: () => readonly number[],
  patchRoomData?: (update: RoomStateUpdater) => void,
  signal?: AbortSignal,
  applyRoomUpdate?: (update: RoomUpdate) => void,
) {
  const { t } = useTranslation();
  const [state, setState] = useState(() => createState(room, accountId));
  // Reset before committing children when the same layout receives another room.
  if (state.scope.roomId !== room.id || state.scope.inviteCode !== room.invite_code || state.scope.accountId !== accountId) {
    setState(createState(room, accountId));
  }
  const { scope, feedback, isSubmitting } = state;
  const activeScope = useRef<VerdictScope | null>(null);
  const finalizedScope = useRef<VerdictScope | null>(null);
  const pendingSubmission = useRef<VerdictSubmission | null>(null);

  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => { activeScope.current = null; };
  }, [scope]);

  const refresh = useCallback(() => {
    // A refresh failure must never turn an accepted verdict into a rejection.
    void Promise.resolve().then(refreshRoomData).catch((error: unknown) => {
      console.warn('Failed to refresh room after verdict action.', error);
    });
  }, [refreshRoomData]);

  const verdictMutation = useGameMutation<SubmitSuspectVerdictResponse, VerdictSubmission>({
    mutationFn: request => signal ? submitSuspectVerdict(request.scope.roomId, request.guiltyIds, signal)
      : submitSuspectVerdict(request.scope.roomId, request.guiltyIds),
    dispatchErrorFeedback: false,
    onSuccess: (data, request) => {
      if (signal?.aborted || activeScope.current !== request.scope) return;
      const remaining = data.status === 'success' ? undefined : data.management_trust;
      const hasUpdate = !!data.update && !!applyRoomUpdate;
      if (data.update && applyRoomUpdate) applyRoomUpdate(data.update);
      else patchRoomData?.(previous => ({
        ...previous,
        management_trust: remaining === undefined ? previous.management_trust : Math.min(previous.management_trust ?? 100, remaining),
        ...(data.status === 'success' ? { status: 'solved', final_stats: data.stats } : {}),
        ...(data.status === 'failed_final' ? { status: 'failed', final_stats: data.stats } : {}),
      }));
      if (data.status === 'failed') {
        const loss = remaining === undefined ? '' : ' ' + t('gameRoom.trustLoss.verdict', { loss: data.trust_loss, remaining });
        setState(previous => ({ ...previous, feedback: { type: 'error', message: data.message + loss } }));
      } else {
        finalizedScope.current = request.scope;
        clearRoomSessionData(request.scope.roomId, request.scope.inviteCode);
        if (!hasUpdate) setGameOverData(data.message, data.stats);
      }
      if (!hasUpdate) refresh();
    },
    onError: (error, request) => {
      if (activeScope.current === request.scope) {
        setState(previous => ({ ...previous, feedback: { type: 'error', message: error.message } }));
        if (error instanceof InvalidPayload) refresh();
      }
    },
    onSettled: (_data, _error, request) => {
      if (pendingSubmission.current === request) pendingSubmission.current = null;
      if (activeScope.current === request.scope) setState(previous => ({ ...previous, isSubmitting: false }));
    },
  });

  const canFile = accountId !== undefined && accountId === room.host_user_id && room.status === 'active';
  const submitVerdict = () => {
    if (!canFile || activeScope.current !== scope || finalizedScope.current === scope ||
        !isVerdictReady(room) || pendingSubmission.current?.scope === scope) return;
    const request = { scope, guiltyIds: [...getGuiltyIds()] };
    pendingSubmission.current = request;
    setState(previous => ({ ...previous, isSubmitting: true }));
    verdictMutation.mutate(request);
  };

  const clearFeedback = () => {
    if (activeScope.current !== scope) return;
    setState(previous => ({ ...previous, feedback: null }));
    refresh();
  };

  return { canFile, feedback, isSubmitting, submitVerdict, clearFeedback };
}
