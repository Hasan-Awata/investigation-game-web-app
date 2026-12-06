import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useGameRoom } from './useGameRoom';
import { fetchRoomChanges, fetchRoomState, fetchRoomSync, registerRoomPage } from '@/services/api';
import { success, failure } from '@/utils/Result';
import { recordRoomInspection } from '@/services/roomState';
import { setToken } from '@/services/request';
import type { GameRoom } from '@/types';

vi.mock('@/services/api', () => ({ fetchRoomChanges: vi.fn(), fetchRoomState: vi.fn(), fetchRoomSync: vi.fn(), registerRoomPage: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const room: GameRoom = { id: 1, membership_id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100 };
const registration = (value: GameRoom) => success({ room: value, departure_generation: 'generation' });
beforeEach(() => {
  setToken('verified-token');
  sessionStorage.clear();
  vi.mocked(registerRoomPage).mockReset();
  vi.mocked(fetchRoomState).mockReset();
  vi.mocked(fetchRoomSync).mockReset();
  vi.mocked(fetchRoomChanges).mockReset();
  vi.mocked(registerRoomPage).mockImplementation(async code => registration(code === 'SECOND' ? { ...room, id: 2, invite_code: code } : room));
  vi.mocked(fetchRoomState).mockResolvedValue(success(room));
});
afterEach(() => { vi.useRealTimers(); localStorage.removeItem('auth_token'); });
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
  return renderHook(({ code }) => useGameRoom(code, 'verified-token'), { wrapper, initialProps: { code: 'ABC123' } });
}
it('hides cached room data and stops recovery after authoritative denial', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  act(() => window.dispatchEvent(new CustomEvent('api:forbidden', { detail: { endpoint: '/rooms/1', method: 'GET', message: 'Not a participant.' } })));
  await waitFor(() => expect(hook.result.current.room).toBeUndefined());
  expect(hook.result.current.accessDenied).toBe('Not a participant.');
  const before = vi.mocked(fetchRoomState).mock.calls.length;
  act(() => window.dispatchEvent(new Event('online')));
  await act(async () => { await hook.result.current.refreshRoomData(); });
  expect(fetchRoomState).toHaveBeenCalledTimes(before);
  hook.unmount();
});
it('joins and restores authoritative progress without session storage or Echo', async () => {
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...room, management_trust: 90 }));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.management_trust).toBe(90));
  expect(registerRoomPage).toHaveBeenCalledWith('ABC123', expect.any(AbortSignal));
});
it('retains cached progress after a failed read and recovers when sync reports a newer revision', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  vi.mocked(fetchRoomState).mockResolvedValueOnce(failure('offline'));
  await act(async () => { await hook.result.current.refreshRoomData(); });
  expect(hook.result.current.error).toBeNull();
  await waitFor(() => expect(hook.result.current.syncError).toBe('offline'));
  expect(hook.result.current.room?.id).toBe(1);
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...room, room_revision: 1, management_trust: 95 }));
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 1 }));
  vi.mocked(fetchRoomChanges).mockResolvedValueOnce(failure('Snapshot required', undefined, { status: 409 }));
  await act(async () => { await hook.result.current.checkRoomAccess(); });
  await waitFor(() => expect(hook.result.current.room?.management_trust).toBe(95));
  expect(hook.result.current.syncError).toBeNull();
});
it('waits for an explicit retry after an initial join failure', async () => {
  vi.mocked(registerRoomPage).mockResolvedValueOnce(failure('offline'));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.error).toBe('offline'));
  act(() => window.dispatchEvent(new Event('online')));
  expect(registerRoomPage).toHaveBeenCalledTimes(1);
  act(() => { hook.result.current.retryRoom(); hook.result.current.retryRoom(); });
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  expect(registerRoomPage).toHaveBeenCalledTimes(2);
});

it.each([false, true])('offers an explicit retry after the first read fails (stored ID: %s)', async stored => {
  if (stored) sessionStorage.setItem('active_room_id_for_ABC123', '1');
  vi.mocked(fetchRoomState).mockResolvedValueOnce(failure('Service unavailable', undefined, { status: 503 }));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.error).toBe('Service unavailable'));
  expect(hook.result.current.canRetry).toBe(true);
  vi.useFakeTimers();
  await act(async () => {
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(fetchRoomState).toHaveBeenCalledTimes(1);
  await act(async () => {
    hook.result.current.retryRoom();
    hook.result.current.retryRoom();
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(hook.result.current.room?.id).toBe(1);
  expect(hook.result.current.error).toBeNull();
  expect(fetchRoomState).toHaveBeenCalledTimes(2);
  expect(registerRoomPage).toHaveBeenCalledTimes(1);
  hook.unmount();
});

it.each([401, 403, 404, 410, 422])('does not offer retries for permanent first-read status %s', async status => {
  vi.mocked(fetchRoomState).mockResolvedValue(failure('Cannot read room', undefined, { status }));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.accessDenied ?? hook.result.current.error).toBe('Cannot read room'));
  if (status !== 422) expect(hook.result.current.pageRegistration).toBeNull();
  expect(hook.result.current.canRetry).toBe(false);
  await act(async () => {
    hook.result.current.retryRoom();
    await hook.result.current.refreshRoomData();
    window.dispatchEvent(new Event('online'));
  });
  expect(fetchRoomState).toHaveBeenCalledTimes(1);
});

it('does not rejoin a permanently denied room on retry or connectivity events', async () => {
  vi.mocked(registerRoomPage).mockResolvedValue(failure('Not allowed', undefined, { status: 403 }));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.error).toBe('Not allowed'));
  expect(hook.result.current.canRetry).toBe(false);
  act(() => { hook.result.current.retryRoom(); window.dispatchEvent(new Event('online')); });
  expect(registerRoomPage).toHaveBeenCalledTimes(1);
  expect(fetchRoomState).not.toHaveBeenCalled();
});

it('aborts the old initial snapshot on room change and never displays its late response', async () => {
  sessionStorage.setItem('active_room_id_for_ABC123', '1');
  sessionStorage.setItem('active_room_id_for_SECOND', '2');
  let oldSignal: AbortSignal | undefined;
  let finishOld!: (value: ReturnType<typeof success<GameRoom>>) => void;
  vi.mocked(fetchRoomState).mockImplementationOnce((_id, signal) => {
    oldSignal = signal;
    return new Promise(resolve => { finishOld = resolve; });
  }).mockResolvedValue(success({ ...room, id: 2, invite_code: 'SECOND' }));
  const hook = setup();
  await waitFor(() => expect(fetchRoomState).toHaveBeenCalledTimes(1));
  hook.rerender({ code: 'SECOND' });
  await waitFor(() => expect(hook.result.current.room?.id).toBe(2));
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => { finishOld(success(room)); });
  expect(hook.result.current.room?.id).toBe(2);
});

it('aborts an in-flight join on departure and ignores its late response', async () => {
  let signal: AbortSignal | undefined;
  let finish!: (value: ReturnType<typeof registration>) => void;
  vi.mocked(registerRoomPage).mockImplementationOnce((_code, requestSignal) => {
    signal = requestSignal;
    return new Promise(resolve => { finish = resolve; });
  });
  const hook = setup();
  await waitFor(() => expect(registerRoomPage).toHaveBeenCalledTimes(1));
  hook.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => { finish(registration(room)); });
  expect(fetchRoomState).not.toHaveBeenCalled();
});

it('waits for registration despite a stored ID and ignores an acknowledgement from the previous room', async () => {
  sessionStorage.setItem('active_room_id_for_ABC123', '1');
  let signal: AbortSignal | undefined;
  let finish!: (value: ReturnType<typeof registration>) => void;
  vi.mocked(registerRoomPage).mockImplementationOnce((_code, requestSignal) => {
    signal = requestSignal;
    return new Promise(resolve => { finish = resolve; });
  });
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...room, id: 2, invite_code: 'SECOND' }));
  const hook = setup();
  await waitFor(() => expect(registerRoomPage).toHaveBeenCalledTimes(1));
  expect(hook.result.current.pageRegistration).toBeNull();
  expect(fetchRoomState).not.toHaveBeenCalled();

  hook.rerender({ code: 'SECOND' });
  await waitFor(() => expect(hook.result.current.room?.id).toBe(2));
  expect(signal?.aborted).toBe(true);
  await act(async () => { finish(registration(room)); });
  expect(hook.result.current.pageRegistration?.room.id).toBe(2);
  expect(registerRoomPage).toHaveBeenCalledTimes(2);
  expect(fetchRoomState).toHaveBeenCalledExactlyOnceWith(2, expect.any(AbortSignal));
});
it('confirms an action rejection without clearing membership or refreshing unchanged state', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 0 }));
  await act(async () => {
    window.dispatchEvent(new CustomEvent('api:forbidden', {
      detail: { endpoint: '/rooms/1/inspect', method: 'POST', message: 'Point is locked.' },
    }));
  });
  expect(fetchRoomSync).toHaveBeenCalledOnce();
  expect(fetchRoomState).toHaveBeenCalledOnce();
  expect(hook.result.current.room?.id).toBe(1);
});

it('shares overlapping refreshes and aborts the request when leaving', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  let requestSignal: AbortSignal | undefined;
  vi.mocked(fetchRoomState).mockImplementation((_id, signal) => {
    requestSignal = signal;
    return new Promise(() => undefined);
  });
  const before = vi.mocked(fetchRoomState).mock.calls.length;
  act(() => {
    void hook.result.current.refreshRoomData();
    void hook.result.current.refreshRoomData();
    window.dispatchEvent(new Event('online'));
  });
  expect(fetchRoomState).toHaveBeenCalledTimes(before + 1);
  expect(requestSignal?.aborted).toBe(false);
  hook.unmount();
  expect(requestSignal?.aborted).toBe(true);
});

it('times out a hung refresh and remains recoverable without losing cached progress', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));
  vi.useFakeTimers();
  try {
    vi.mocked(fetchRoomState).mockImplementationOnce((_id, signal) => new Promise(resolve => {
      signal?.addEventListener('abort', () => resolve(failure('Timed out')), { once: true });
    }));
    act(() => { void hook.result.current.refreshRoomData(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(hook.result.current.room?.id).toBe(1);
    vi.mocked(fetchRoomState).mockResolvedValue(success({ ...room, management_trust: 90 }));
    await act(async () => { await hook.result.current.refreshRoomData(); await vi.advanceTimersByTimeAsync(1); });
    expect(hook.result.current.room?.management_trust).toBe(90);
    expect(hook.result.current.syncError).toBeNull();
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});

it('keeps the briefing while recovering with state-only reads', async () => {
  const pinned = {
    ...room, briefing_stamp: 'abcd',
    game_case: { id: room.case_id, title: 'Pinned briefing', story: 'Story', XP_on_solve: 10 },
  };
  vi.mocked(fetchRoomState).mockResolvedValueOnce(success(pinned));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.content?.readBriefing()?.title).toBe('Pinned briefing'));
  expect(fetchRoomState).toHaveBeenLastCalledWith(room.id, expect.any(AbortSignal));
  vi.mocked(fetchRoomState).mockResolvedValueOnce(success({
    ...pinned, game_case: undefined, released_evidence_ids: [4],
  }));
  await act(async () => { await hook.result.current.refreshRoomData(true); });
  expect(fetchRoomState).toHaveBeenLastCalledWith(room.id, expect.any(AbortSignal), true);
  expect(hook.result.current.content?.readBriefing()).toBe(pinned.game_case);
  await waitFor(() => expect(hook.result.current.room?.released_evidence_ids).toEqual([4]));
});

it('shares a trailing reconciliation and retains an inspection applied during a stale refresh', async () => {
  const initial = { ...room, inspections: [], released_points: [{ id: 3, question_id: 2 }],
    briefing_stamp: 'briefing', game_case: { id: 1, title: 'Case', story: 'Story', XP_on_solve: 10 } };
  vi.mocked(fetchRoomState).mockResolvedValueOnce(success(initial));
  const hook = setup();
  await waitFor(() => expect(hook.result.current.room?.id).toBe(1));

  let complete!: (result: ReturnType<typeof success<GameRoom>>) => void;
  vi.mocked(fetchRoomState).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValue(success({ ...initial, game_case: undefined, management_trust: 80 }));
  let refresh!: Promise<void>;
  act(() => { refresh = hook.result.current.refreshRoomData(); });
  const inspection = { id: 5, room_id: 1, choice_id: 3, is_dead_end: true };
  act(() => {
    hook.result.current.patchRoomData(state => recordRoomInspection(state, inspection));
    hook.result.current.patchRoomData(state => recordRoomInspection(state, { ...inspection }));
    void hook.result.current.refreshRoomData();
    void hook.result.current.refreshRoomData(true);
  });
  await waitFor(() => expect(hook.result.current.room?.inspections).toEqual([inspection]));
  const applied = hook.result.current.room?.inspections;

  await act(async () => {
    complete(success({ ...initial, game_case: undefined }));
    await refresh;
  });
  await waitFor(() => expect(hook.result.current.room?.management_trust).toBe(80));
  expect(hook.result.current.room?.inspections).toBe(applied);
  expect(hook.result.current.room?.released_points).toEqual(initial.released_points);
  expect(fetchRoomState).toHaveBeenCalledTimes(3);
});
