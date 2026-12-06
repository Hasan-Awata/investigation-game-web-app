import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { FORBIDDEN_EVENT, getToken, type ForbiddenDetail } from '@/services/request';
import { replaceEqualDeep, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { registerRoomPage, fetchRoomChanges, fetchRoomState, fetchRoomSync } from '@/services/api';
import { roomSnapshot, type RoomUpdate, type roomPageRegistration } from '@/services/roomContract';
import { invalid, InvalidPayload } from '@/services/decode';
import { clearRoomSessionData, removeSafeStorage } from '@/utils/storage';
import { RoomContentCache } from '@/services/roomContentCache';
import { maxRoomRetryInterval, mergeRoomInspections, ROOM_ACCESS_LOST, roomRetryInterval } from '@/services/roomState';
import type { GameCase, GameRoom, RoomState } from '@/types';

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

function projectUpdate(before: GameRoom, update: RoomUpdate): GameRoom {
  if (update.room_id !== before.id || update.case_id !== before.case_id ||
      update.room_revision !== (before.room_revision ?? 0) + 1) return invalid();
  const stamps = { ...before.content_stamps, ...update.content?.changed };
  for (const key of update.content?.removed ?? []) delete stamps[key];
  return roomSnapshot({ room: {
    ...before, ...update.patch, room_revision: update.room_revision, content_stamps: stamps,
  } }).room;
}

let nextVisitId = 0;
class RoomVisit {
  readonly key: readonly ['gameRoom', string | undefined, number];
  private active = false;
  private inFlight = false;
  private reconcile = false;
  content: RoomContentCache | null = null;
  private accessCheck: Promise<boolean> | null = null;
  private recovery: Promise<void> | null = null;
  private retryTimer: number | undefined;
  private retryInterval = roomRetryInterval;
  private requiredRevision = 0;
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
  requireRevision(revision: number) { this.requiredRevision = Math.max(this.requiredRevision, revision); }
  get targetRevision() { return this.requiredRevision; }
  hasRequiredRevision(revision: number) { return revision >= this.requiredRevision; }
  acceptSnapshot(previousTarget: number) {
    if (this.requiredRevision === previousTarget) this.requiredRevision = 0;
  }
  recover(run: () => Promise<boolean>) {
    if (this.retryTimer !== undefined || !this.isCurrent()) return this.recovery;
    this.recovery ??= run().then(recovered => {
      if (recovered) this.retryInterval = roomRetryInterval;
      else if (this.isCurrent()) {
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = undefined;
          if (navigator.onLine) void this.recover(run);
        }, this.retryInterval);
        this.retryInterval = Math.min(this.retryInterval * 2, maxRoomRetryInterval);
      }
    }).finally(() => { this.recovery = null; });
    return this.recovery;
  }
  checkAccess(check: () => Promise<boolean>) {
    this.accessCheck ??= check().finally(() => { this.accessCheck = null; });
    return this.accessCheck;
  }
  syncContent(roomId: number, stamps: Record<string, string>, briefing?: GameCase, stamp?: string) {
    if (this.content) this.content.sync(stamps, briefing, stamp);
    else if (this.token) this.content = new RoomContentCache(roomId, this.token, stamps, briefing, stamp);
  }
  clear(reason?: symbol) {
    window.clearTimeout(this.retryTimer);
    this.controller.abort(reason);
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
      visit.signal.throwIfAborted();
      visit.beginRead();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      visit.signal.addEventListener('abort', cancel, { once: true });
      const timeout = window.setTimeout(cancel, 15000);
      try {
        for (let attempt = 0; ; attempt++) {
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
          if (!controller.signal.aborted &&
            visit.needsReconciliation()) {
            if (attempt === 0) continue;
            throw new RoomRecoveryError(t('pages.gameRoom.synchronizing'));
          }
          controller.signal.throwIfAborted();
          const { game_case, ...state } = incoming;
          const cached = queryClient.getQueryData<GameRoom>(queryKey);
          if (cached && cached.case_id !== state.case_id) throw new InvalidPayload();
          if (cached?.membership_id !== undefined && cached.membership_id !== state.membership_id) {
            throw new RoomRecoveryError(t('pages.gameRoom.sessionNotFound'), 403);
          }
          if (cached && (state.room_revision ?? 0) < (cached.room_revision ?? 0)) return cached;
          const { briefing_stamp, content_stamps } = state;
          delete state.accumulated_characters;
          delete state.accumulated_evidences;
          visit.syncContent(roomId, content_stamps ?? {}, game_case, briefing_stamp);

          if (state.room_revision !== undefined) return state;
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
        visit.signal.removeEventListener('abort', cancel);
      }
    },
    enabled: !denied && !!roomId,
    retry: false,
    gcTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const room = roomId === cachedRoom?.id ? cachedRoom : undefined;
  const errorObject = joinState.error ?? (roomId ? error : null);
  const accessDenied = denied ?? (errorObject instanceof RoomRecoveryError && errorObject.deniesAccess ? errorObject.message : null);

  const denyAccess = useCallback((message: string) => {
    if (!deniedRef.current && inviteCode) {
      deniedRef.current = true;
      setDenied(message);
      if (roomId) clearRoomSessionData(roomId, inviteCode);
      else removeSafeStorage('session', `active_room_id_for_${inviteCode}`);
      visit.clear(ROOM_ACCESS_LOST);
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.removeQueries({ queryKey, exact: true });
    }
  }, [inviteCode, queryClient, queryKey, roomId, visit]);

  useEffect(() => {
    if (accessDenied !== null) denyAccess(accessDenied);
  }, [accessDenied, denyAccess]);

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

  const commitUpdate = useCallback((before: GameRoom, next: GameRoom) => {
    if (next.content_stamps) visit.syncContent(next.id, next.content_stamps);
    queryClient.setQueryData(queryKey, replaceEqualDeep(before, next));
  }, [queryClient, queryKey, visit]);

  const recoverRevision = useCallback((revision: number) => {
    if (!roomId || !visit.isCurrent()) return;
    const readRoom = () => queryClient.getQueryData<GameRoom>(queryKey);
    const current = readRoom();
    if (!current || revision <= (current.room_revision ?? 0)) return;
    visit.requireRevision(revision);

    return visit.recover(async function recoverChanges(): Promise<boolean> {
      while (visit.isCurrent()) {
        const requested = readRoom();
        const after = requested?.room_revision ?? 0;
        if (!requested || visit.hasRequiredRevision(after)) return true;
        const result = await fetchRoomChanges(roomId, after, visit.signal);
        if (!visit.isCurrent()) return true;

        const before = readRoom();
        if (!before) return true;
        if (!result.isSuccess) {
          const error = new RoomRecoveryError(result.errorMessage, result.status);
          if (error.deniesAccess) {
            denyAccess(error.message);
            return true;
          }
          if (visit.hasRequiredRevision(before.room_revision ?? 0)) return true;
          if (result.status === 409 || result.kind === 'invalid-response') break;
          return false;
        }

        const page = result.value;
        if (before.membership_id !== page.membership_id) {
          denyAccess(t('pages.gameRoom.sessionNotFound'));
          return true;
        }
        try {
          if (page.room_revision < after || page.changes.length > 50 ||
            page.next_cursor !== after + page.changes.length || page.next_cursor > page.room_revision ||
            (!page.changes.length && !visit.hasRequiredRevision(before.room_revision ?? 0)) ||
            page.changes.some((change, index) => change.room_id !== roomId || change.case_id !== before.case_id ||
              change.room_revision !== after + index + 1)) invalid();

          // Validate the entire page against current state before touching the query or content cache.
          let next = before;
          for (const change of page.changes) {
            if (change.room_revision > (next.room_revision ?? 0)) next = projectUpdate(next, change);
          }
          if (next !== before) commitUpdate(before, next);
          visit.requireRevision(page.room_revision);
        } catch (error) {
          if (!(error instanceof InvalidPayload)) throw error;
          break;
        }
      }
      if (!visit.isCurrent()) return true;
      const target = visit.targetRevision;
      const snapshot = await refetch({ cancelRefetch: false });
      if (!snapshot.isSuccess) return false;
      visit.acceptSnapshot(target);
      return recoverChanges();
    });
  }, [commitUpdate, denyAccess, queryClient, queryKey, refetch, roomId, t, visit]);

  const checkRoomAccess = useCallback((): Promise<boolean> => {
    if (!visit.isCurrent() || !roomId) return Promise.resolve(false);
    return visit.checkAccess(async () => {
      const result = await fetchRoomSync(roomId, visit.signal);
      if (!visit.isCurrent()) return false;
      if (!result.isSuccess) {
        const error = new RoomRecoveryError(result.errorMessage, result.status);
        if (error.deniesAccess) denyAccess(error.message);
        return false;
      }
      const current = queryClient.getQueryData<RoomState>(queryKey);
      if (current?.membership_id !== result.value.membership_id) {
        denyAccess(t('pages.gameRoom.sessionNotFound'));
        return false;
      }
      void recoverRevision(result.value.room_revision);
      return true;
    });
  }, [denyAccess, queryClient, queryKey, recoverRevision, roomId, t, visit]);

  useEffect(() => {
    if (!roomId) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<ForbiddenDetail>).detail;
      const path = `/rooms/${roomId}`;
      const endpoint = detail.endpoint.split('?')[0];
      if (!visit.isCurrent() || (endpoint !== path && !endpoint.startsWith(`${path}/`))) return;
      if (detail.method === 'GET') denyAccess(detail.message);
      else void checkRoomAccess();
    };
    window.addEventListener(FORBIDDEN_EVENT, listener);
    return () => window.removeEventListener(FORBIDDEN_EVENT, listener);
  }, [roomId, denyAccess, checkRoomAccess, visit]);

  const applyRoomUpdate = useCallback((update: RoomUpdate) => {
    if (!visit.isCurrent()) return;
    const before = queryClient.getQueryData<GameRoom>(queryKey);
    if (!before || update.room_id !== before.id) return;
    if (update.room_revision <= (before.room_revision ?? 0)) return;
    try {
      commitUpdate(before, projectUpdate(before, update));
      return before;
    } catch (error) {
      if (!(error instanceof InvalidPayload)) throw error;
      void recoverRevision(update.room_revision);
    }
  }, [commitUpdate, queryClient, queryKey, recoverRevision, visit]);

  const closeVisit = useCallback(() => {
    visit.clear();
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.removeQueries({ queryKey, exact: true });
  }, [queryClient, queryKey, visit]);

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
    patchRoomData,
    applyRoomUpdate,
    checkRoomAccess,
    recoverRevision,
    denyAccess,
    closeVisit,
  };
}
