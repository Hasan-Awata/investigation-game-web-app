import { useState, useCallback, useEffect, useRef } from 'react';
import { FORBIDDEN_EVENT, getToken, type ForbiddenDetail } from '@/services/request';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { registerRoomPage, fetchRoomState } from '@/services/api';
import type { roomPageRegistration } from '@/services/roomContract';
import { removeSafeStorage } from '@/utils/storage';
import type { GameRoom, Evidence, Character } from '@/types';

class RoomRecoveryError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }

  get canRetry(): boolean {
    return ![400, 401, 403, 404, 410, 422].includes(this.status ?? 0);
  }

  get deniesAccess(): boolean {
    return [401, 403, 404, 410].includes(this.status ?? 0);
  }
}

const canRetryError = (error: unknown): boolean => !(error instanceof RoomRecoveryError) || error.canRetry;

type PageRegistration = ReturnType<typeof roomPageRegistration>;

export function useGameRoom(inviteCode: string | undefined, token: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [denied, setDenied] = useState<string | null>(null);
  const deniedRef = useRef(false);
  const joinControllerRef = useRef<AbortController | null>(null);

  const [joinState, setJoinState] = useState(() => ({
    inviteCode,
    token,
    registration: null as PageRegistration | null,
    error: null as RoomRecoveryError | null,
  }));

  const currentScope = joinState.inviteCode === inviteCode && joinState.token === token;
  if (!currentScope) {
    setDenied(null);
    setJoinState({ inviteCode, token, registration: null, error: null });
  }
  const registration = currentScope && token ? joinState.registration : null;
  const roomId = registration?.room.id;

  const { mutate: register, isPending: isRegistering } = useMutation({
    mutationFn: ({ code, token: registeredToken, signal }: { code: string; token: string; signal: AbortSignal }) => {
      signal.throwIfAborted();
      if (getToken() !== registeredToken) throw new DOMException('Session changed.', 'AbortError');
      return registerRoomPage(code, signal);
    },
    onSuccess: (result, { code, token: registeredToken, signal }) => {
      if (signal.aborted || getToken() !== registeredToken) return;
      setJoinState((prev) => prev.inviteCode !== code || prev.token !== registeredToken ? prev : ({
        ...prev,
        registration: result.isSuccess ? result.value : null,
        error: result.isSuccess ? null : new RoomRecoveryError(result.errorMessage, result.status),
      }));
    },
    onError: (error, { code, token: registeredToken, signal }) => {
      if (signal.aborted || getToken() !== registeredToken) return;
      setJoinState(previous => previous.inviteCode !== code || previous.token !== registeredToken ? previous : ({
        ...previous, error: new RoomRecoveryError(error.message),
      }));
    },
  });

  useEffect(() => {
    deniedRef.current = false;
    return () => {
      joinControllerRef.current?.abort();
      joinControllerRef.current = null;
    };
  }, [inviteCode, token]);

  useEffect(() => {
    if (!inviteCode || !token || !currentScope || registration || joinState.error || joinControllerRef.current) return;
    const controller = new AbortController();
    joinControllerRef.current = controller;
    // Let a synchronous effect teardown cancel setup before sending the POST.
    queueMicrotask(() => {
      if (!controller.signal.aborted && getToken() === token) {
        register({ code: inviteCode, token, signal: controller.signal });
      }
    });
  }, [currentScope, inviteCode, token, registration, joinState.error, register]);

  const {
    data: cachedRoom,
    isLoading,
    error,
    isFetching,
    refetch
  } = useQuery({
    queryKey: ['gameRoom', joinState.inviteCode],
    queryFn: async ({ signal }) => {
      if (!roomId) throw new Error(t('pages.gameRoom.noInviteCode'));

      // Strictly idempotent read: GET /rooms/{roomId} with no side effects.
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      const timeout = window.setTimeout(cancel, 15000);
      try {
        const cached = queryClient.getQueryData<GameRoom>(['gameRoom', joinState.inviteCode]);
        const stateOnly = cached?.id === roomId && !!cached.game_case && !!cached.briefing_stamp;
        const stateResult = await (stateOnly
          ? fetchRoomState(roomId, controller.signal, true)
          : fetchRoomState(roomId, controller.signal));
        if (!stateResult.isSuccess) throw new RoomRecoveryError(stateResult.errorMessage, stateResult.status);
        let incoming = stateResult.value;
        if (stateOnly && cached.briefing_stamp !== incoming.briefing_stamp) {
          const updated = await fetchRoomState(roomId, controller.signal);
          if (!updated.isSuccess) throw new RoomRecoveryError(updated.errorMessage, updated.status);
          incoming = updated.value;
        } else if (stateOnly) {
          incoming = { ...incoming, game_case: cached.game_case };
        }
        if (cached?.id === incoming.id && cached.status !== 'active' && incoming.status === 'active') {
          return cached;
        }
        if (cached?.id === incoming.id && cached.management_trust != null && incoming.management_trust != null) {
          return {
            ...incoming,
            management_trust: Math.min(cached.management_trust, incoming.management_trust),
          };
        }
        return incoming;
      } finally {
        window.clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
      }
    },
    enabled: !denied && !!roomId,
    retry: false,
    gcTime: 0,
    // Before the first snapshot succeeds, recovery is a deliberate player action.
    refetchOnReconnect: (query) => !!roomId && !!query.state.data && canRetryError(query.state.error),
    refetchOnWindowFocus: (query) => !!roomId && !!query.state.data && canRetryError(query.state.error),
    refetchInterval: (query) => !!roomId && !denied && query.state.data?.status === 'active'
      && canRetryError(query.state.error) ? 5000 : false,
    refetchIntervalInBackground: false,
  });

  const room = roomId === cachedRoom?.id ? cachedRoom : undefined;
  const errorObject = joinState.error ?? (roomId ? error : null);
  const accessDenied = denied ?? (errorObject instanceof RoomRecoveryError && errorObject.deniesAccess ? errorObject.message : null);

  const denyAccess = useCallback((message: string) => {
    if (!deniedRef.current && inviteCode) {
      deniedRef.current = true;
      setDenied(message);
      removeSafeStorage('session', `active_room_id_for_${inviteCode}`);
      void queryClient.cancelQueries({ queryKey: ['gameRoom', inviteCode] });
      queryClient.removeQueries({ queryKey: ['gameRoom', inviteCode] });
    }
  }, [inviteCode, queryClient]);

  useEffect(() => {
    if (accessDenied !== null) denyAccess(accessDenied);
  }, [accessDenied, denyAccess]);

  useEffect(() => {
    if (!roomId) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<ForbiddenDetail>).detail;
      const path = `/rooms/${roomId}`;
      if (deniedRef.current || (detail.endpoint.split('?')[0] !== path && !detail.endpoint.startsWith(`${path}/`))) return;
      if (detail.method !== 'GET') { void refetch({ cancelRefetch: false }); return; }
      denyAccess(detail.message);
    };
    window.addEventListener(FORBIDDEN_EVENT, listener);
    return () => window.removeEventListener(FORBIDDEN_EVENT, listener);
  }, [roomId, denyAccess, refetch]);

  useEffect(() => {
    const recover = () => {
      if (deniedRef.current) return;
      if (room && canRetryError(error)) void refetch({ cancelRefetch: false });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') recover(); };
    window.addEventListener('online', recover);
    window.addEventListener('pageshow', recover);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', recover);
      window.removeEventListener('pageshow', recover);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [room, error, refetch]);

  const patchRoomData = useCallback((updater: (oldRoom: GameRoom) => GameRoom) => {
    if (inviteCode) {
      queryClient.setQueryData(['gameRoom', inviteCode], (oldData: GameRoom | undefined) => {
        if (!oldData) return oldData;
        return updater(oldData);
      });
    }
  }, [queryClient, inviteCode]);

  const refreshRoomData = useCallback(async (confirmAccess = false) => {
    if (deniedRef.current || !roomId || !canRetryError(error)) return;
    await refetch({ cancelRefetch: confirmAccess });
  }, [refetch, roomId, error]);

  const canRetry = !!inviteCode && !accessDenied && !!errorObject
    && canRetryError(errorObject);
  const retryRoom = useCallback(() => {
    if (!canRetry) return;
    if (roomId) { void refreshRoomData(); return; }
    if (!isRegistering) {
      joinControllerRef.current = null;
      setJoinState(previous => ({ ...previous, error: null }));
    }
  }, [canRetry, roomId, isRegistering, refreshRoomData]);

  return {
    room: accessDenied ? undefined : room,
    pageRegistration: accessDenied ? null : registration,
    accessDenied,
    canRetry,
    retryRoom,
    isRecovering: isFetching || isRegistering,
    syncError: room && error instanceof Error ? error.message : null,
    isLoading: isLoading || (!!inviteCode && !roomId && !joinState.error),
    error: !room && errorObject instanceof Error ? errorObject.message : null,
    accumulatedEvidences: !accessDenied && room?.accumulated_evidences || [] as Evidence[],
    accumulatedCharacters: !accessDenied && room?.accumulated_characters || [] as Character[],
    refreshRoomData,
    patchRoomData
  };
}
