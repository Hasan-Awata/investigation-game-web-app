import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { FORBIDDEN_EVENT, getToken, type ForbiddenDetail } from '@/services/request';
import { replaceEqualDeep, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { registerRoomPage, fetchRoomState } from '@/services/api';
import type { roomPageRegistration } from '@/services/roomContract';
import { removeSafeStorage } from '@/utils/storage';
import { RoomContentCache } from '@/services/roomContentCache';
import { mergeRoomInspections } from '@/services/roomState';
import type { GameCase, RoomState } from '@/types';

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

let nextVisitId = 0;
class RoomVisit {
  readonly key: readonly ['gameRoom', string | undefined, number];
  private active = false;
  private inFlight = false;
  private reconcile = false;
  content: RoomContentCache | null = null;
  private readonly token: string | null;
  private readonly controller = new AbortController();

  constructor(inviteCode: string | undefined, token: string | null) {
    this.key = ['gameRoom', inviteCode, ++nextVisitId];
    this.token = token;
  }

  mount() { this.active = true; }
  unmount() { this.active = false; }
  isMounted() { return this.active; }
  get signal() { return this.controller.signal; }
  isCurrent() { return this.active && !this.signal.aborted && this.token === getToken(); }
  beginRead() { this.inFlight = true; }
  endRead() { this.inFlight = false; }
  beginSnapshot() { this.reconcile = false; }
  needsReconciliation() { return this.reconcile; }
  reconcileAfterRead() { if (this.inFlight) this.reconcile = true; }
  syncContent(roomId: number, stamps: Record<string, string>, briefing?: GameCase, stamp?: string) {
    if (this.content) this.content.sync(stamps, briefing, stamp);
    else if (this.token) this.content = new RoomContentCache(roomId, this.token, stamps, briefing, stamp);
  }
  clear() {
    this.controller.abort();
    this.content?.clear();
    this.content = null;
  }
}

export function useGameRoom(inviteCode: string | undefined, token: string | null) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [denied, setDenied] = useState<string | null>(null);
  const visit = useMemo(() => new RoomVisit(inviteCode, token), [inviteCode, token]);
  const { key: queryKey } = visit;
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
  useLayoutEffect(() => {
    visit.mount();
    return () => {
      visit.unmount();
      queueMicrotask(() => {
        if (visit.isMounted()) return;
        visit.clear();
        void queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.removeQueries({ queryKey, exact: true });
      });
    };
  }, [queryClient, queryKey, visit]);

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
    queryKey,
    queryFn: async ({ signal }) => {
      if (!roomId) throw new Error(t('pages.gameRoom.noInviteCode'));

      signal.throwIfAborted();
      visit.beginRead();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      const timeout = window.setTimeout(cancel, 15000);
      try {
        for (;;) {
          visit.beginSnapshot();
          const stateOnly = !!visit.content?.briefingStamp;
          const result = await (stateOnly
            ? fetchRoomState(roomId, controller.signal, true)
            : fetchRoomState(roomId, controller.signal));
          if (signal.aborted || !visit.isCurrent()) throw new DOMException('Room visit ended.', 'AbortError');
          if (!result.isSuccess) throw new RoomRecoveryError(result.errorMessage, result.status);
          let incoming = result.value;
          if (stateOnly && visit.content?.briefingStamp !== incoming.briefing_stamp) {
            const updated = await fetchRoomState(roomId, controller.signal);
            if (signal.aborted || !visit.isCurrent()) throw new DOMException('Room visit ended.', 'AbortError');
            if (!updated.isSuccess) throw new RoomRecoveryError(updated.errorMessage, updated.status);
            incoming = updated.value;
          }

          // A patch received during this read is newer than its snapshot may be.
          // Keep the patched state visible and share one trailing read.
          if (visit.needsReconciliation() && !controller.signal.aborted) continue;
          controller.signal.throwIfAborted();
          const { game_case, briefing_stamp, content_stamps, ...state } = incoming;
          delete state.accumulated_characters;
          delete state.accumulated_evidences;
          visit.syncContent(roomId, content_stamps ?? {}, game_case, briefing_stamp);

          const cached = queryClient.getQueryData<RoomState>(queryKey);
          if (state.inspections) state.inspections = mergeRoomInspections(
            cached?.inspections?.filter(inspection => !state.released_points ||
              state.released_points.some(point => point.id === inspection.choice_id)), state.inspections,
          );
          if (cached?.status && cached.status !== 'active' && state.status === 'active') {
            state.status = cached.status;
            state.final_stats = cached.final_stats;
          }
          if (cached?.management_trust != null && state.management_trust != null) {
            state.management_trust = Math.min(cached.management_trust, state.management_trust);
          }
          return state;
        }
      } finally {
        visit.endRead();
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
      visit.clear();
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.removeQueries({ queryKey, exact: true });
    }
  }, [inviteCode, queryClient, queryKey, visit]);

  useEffect(() => {
    if (accessDenied !== null) denyAccess(accessDenied);
  }, [accessDenied, denyAccess]);

  useEffect(() => {
    if (!roomId) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<ForbiddenDetail>).detail;
      const path = `/rooms/${roomId}`;
      if (deniedRef.current || (detail.endpoint.split('?')[0] !== path && !detail.endpoint.startsWith(`${path}/`))) return;
      if (detail.method !== 'GET') {
        visit.reconcileAfterRead();
        void refetch({ cancelRefetch: false });
        return;
      }
      denyAccess(detail.message);
    };
    window.addEventListener(FORBIDDEN_EVENT, listener);
    return () => window.removeEventListener(FORBIDDEN_EVENT, listener);
  }, [roomId, denyAccess, refetch, visit]);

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

  const patchRoomData = useCallback((updater: (oldRoom: RoomState) => RoomState) => {
    if (!visit.isCurrent() || deniedRef.current) return;
    const previous = queryClient.getQueryData<RoomState>(queryKey);
    if (!previous) return;
    const next = replaceEqualDeep(previous, updater(previous));
    if (next === previous) return;
    visit.reconcileAfterRead();
    queryClient.setQueryData(queryKey, next);
  }, [queryClient, queryKey, visit]);

  const refreshRoomData = useCallback(async (confirmAccess = false) => {
    if (!visit.isCurrent() || deniedRef.current || !roomId || !canRetryError(queryClient.getQueryState(queryKey)?.error)) return;
    if (confirmAccess) visit.reconcileAfterRead();
    await refetch({ cancelRefetch: false });
  }, [queryClient, queryKey, refetch, roomId, visit]);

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
    content: accessDenied ? null : visit.content,
    queryKey,
    queryClient,
    signal: visit.signal,
    refreshRoomData,
    patchRoomData
  };
}
