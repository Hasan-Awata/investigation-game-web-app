import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectionStatus } from 'laravel-echo';
import GameRoom from './GameRoom';
import fixture from '@/services/fixtures/player-contract.json';
import { fetchRoomChanges, fetchRoomState, fetchRoomSync, registerRoomPage } from '@/services/api';
import { roomSnapshot, roomUpdate, type RoomUpdate } from '@/services/roomContract';
import { setToken } from '@/services/request';
import { failure, success } from '@/utils/Result';
import type { RoomState } from '@/types';

const mocks = vi.hoisted(() => ({ apply: undefined as import('@/context/RoomContext.shared').RoomDataState | undefined, toast: vi.fn() }));
const createRoomEcho = vi.hoisted(() => vi.fn());
vi.mock('./hooks/createRoomEcho', () => ({ createRoomEcho }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ inviteCode: 'FIX123' }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/services/api', () => ({ registerRoomPage: vi.fn(), fetchRoomChanges: vi.fn(), fetchRoomState: vi.fn(), fetchRoomSync: vi.fn() }));
vi.mock('@/hooks/useRoomNotifications', () => ({
  useRoomNotifications: () => ({ toasts: [], addGlobalToast: mocks.toast, dismiss: vi.fn(), onPauseChange: vi.fn() }),
}));
vi.mock('./GameRoomLayout', async () => {
  const { useRoomData } = await import('@/context/RoomContext.shared');
  return { default: function Layout() {
    mocks.apply = useRoomData();
    return <p>Room visible</p>;
  } };
});

const initial = roomSnapshot(fixture.active).room;
const terminal = roomSnapshot(fixture.terminal).room;

function socket() {
  const handlers = new Map<string, (payload: unknown) => void>();
  let subscribed = () => {};
  let connection: (status: ConnectionStatus) => void = () => {};
  const unsubscribe = vi.fn();
  const echo = {
    private: vi.fn(() => ({
      listen: (name: string, handler: (payload: unknown) => void) => handlers.set(name, handler),
      subscribed: (handler: () => void) => { subscribed = handler; },
      error: vi.fn(),
    })),
    connector: { onConnectionChange: (callback: typeof connection) => { connection = callback; return unsubscribe; } },
    leave: vi.fn(), disconnect: vi.fn(),
  };
  return {
    echo, unsubscribe,
    subscribed: () => subscribed(),
    connection: (status: ConnectionStatus) => connection(status),
    send: (name: string, payload: unknown) => handlers.get(name)?.(payload),
  };
}

function mount(accountId = 1) {
  const client = new QueryClient();
  const view = render(<QueryClientProvider client={client}><GameRoom accountId={accountId} verifiedToken="room-token" /></QueryClientProvider>);
  return { ...view, room: () => client.getQueriesData<RoomState>({ queryKey: ['gameRoom', 'FIX123'] })[0]?.[1] };
}

beforeEach(() => {
  setToken('room-token');
  vi.mocked(registerRoomPage).mockResolvedValue(success({ room: initial, departure_generation: 'generation' }));
  vi.mocked(fetchRoomState).mockResolvedValue(success(initial));
  vi.mocked(fetchRoomChanges).mockResolvedValue(failure('Snapshot required', undefined, { status: 409 }));
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 0 }));
  createRoomEcho.mockReturnValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  localStorage.removeItem('auth_token');
});

it('applies the action response and matching broadcast through one updater in two clients', async () => {
  const hostSocket = socket();
  const guestSocket = socket();
  createRoomEcho.mockReturnValueOnce(hostSocket.echo).mockReturnValueOnce(guestSocket.echo);
  const host = mount();
  await waitFor(() => expect(hostSocket.echo.private).toHaveBeenCalled());
  const action = mocks.apply?.applyRoomUpdate;
  const guestMember = { id: 2, room_id: 1, user_id: 2, role: 'participant' as const,
    user: { id: 2, name: 'Guest' } };
  vi.mocked(fetchRoomState).mockResolvedValueOnce(success({
    ...initial, membership_id: 2, users: [...initial.users, guestMember], realtime_channel: 'room.1.member.2.token.2',
  }));
  const guest = mount(2);
  await waitFor(() => expect(guestSocket.echo.private).toHaveBeenCalled());
  const broadcast = (update: unknown) => {
    hostSocket.send('RoomUpdated', update);
    guestSocket.send('RoomUpdated', update);
  };

  act(() => {
    action?.(roomUpdate(fixture.inspection.update));
    broadcast(fixture.inspectionEvent);
    broadcast(fixture.inspectionEvent);
    broadcast(fixture.unlock);
    broadcast(fixture.trust);
  });
  act(() => broadcast({ room_id: 1, case_id: 1, room_revision: 4, patch: { users: [...initial.users, guestMember] } }));
  for (const client of [host, guest]) expect(client.room()?.users).toHaveLength(2);
  // The departed host's private subscription receives only the access-loss notice.
  act(() => {
    hostSocket.send('RoomParticipantRemoved', { room_id: 1 });
    guestSocket.send('RoomUpdated', { room_id: 1, case_id: 1, room_revision: 5, patch: {
      users: [{ ...guestMember, role: 'host' }], host_user_id: 2, released_characters: [
        { id: 1, zone_id: 1, current_status: 'deceased' },
      ],
    } });
    guestSocket.send('RoomUpdated', { ...fixture.transition, patch: { ...fixture.transition.patch, users: undefined } });
  });
  expect(guest.room()).toMatchObject({ host_user_id: 2, room_revision: 6, status: 'failed' });
  expect(host.room()).toBeUndefined();
  expect(fetchRoomState).toHaveBeenCalledTimes(2);
  expect(mocks.toast.mock.calls.filter(([toast]) => toast.icon === 'evidenceRecovered')).toHaveLength(2);
});

it('makes no recurring checks through healthy renewals and falls back once for an expired cursor', async () => {
  vi.useFakeTimers();
  const realtime = socket();
  createRoomEcho.mockReturnValue(realtime.echo);
  const client = mount();
  const elapse = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  await elapse(5);
  await elapse(5);
  expect(realtime.echo.private).toHaveBeenCalled();
  await act(async () => { realtime.subscribed(); });
  expect(fetchRoomSync).toHaveBeenCalledTimes(1);
  for (let renewal = 0; renewal < 3; renewal++) {
    await elapse(60_000);
    act(() => realtime.send('.RoomAccessRenewed', { room_id: 1, room_revision: 0 }));
  }
  expect(fetchRoomSync).toHaveBeenCalledTimes(1);
  expect(fetchRoomState).toHaveBeenCalledTimes(1);

  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...terminal, game_case: undefined }));
  await act(async () => {
    realtime.send('RoomUpdated', fixture.transition);
    realtime.send('RoomUpdated', fixture.transition);
    realtime.send('RoomUpdated', fixture.inspectionEvent);
    realtime.send('.RoomAccessRenewed', { room_id: 1, room_revision: 6 });
  });
  await elapse(10);
  expect(client.room()).toMatchObject({ room_revision: 6, status: 'failed' });
  expect(fetchRoomState).toHaveBeenCalledTimes(2);
  expect(fetchRoomState).toHaveBeenLastCalledWith(1, expect.any(AbortSignal), true);
  expect(fetchRoomChanges).toHaveBeenCalledExactlyOnceWith(1, 0, expect.any(AbortSignal));
  act(() => realtime.send('RoomUpdated', fixture.trust));
  expect(client.room()?.management_trust).toBe(0);
  act(() => realtime.connection('disconnected'));
  await elapse(15_000);
  expect(fetchRoomSync).toHaveBeenCalledTimes(2);
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 6 }));
  await act(async () => { realtime.subscribed(); });
  expect(fetchRoomSync).toHaveBeenCalledTimes(3);
  client.unmount();
  expect(realtime.unsubscribe).toHaveBeenCalledOnce();
  expect(realtime.echo.leave).toHaveBeenCalledWith(initial.realtime_channel);
  expect(realtime.echo.disconnect).toHaveBeenCalledOnce();
});

it('recovers a skipped update and multiple pages while an action response advances local state', async () => {
  const realtime = socket();
  createRoomEcho.mockReturnValue(realtime.echo);
  const client = mount();
  await waitFor(() => expect(realtime.echo.private).toHaveBeenCalled());

  const inspection = roomUpdate(fixture.inspectionEvent);
  const unlock = roomUpdate(fixture.unlock);
  vi.mocked(fetchRoomChanges).mockResolvedValueOnce(success({
    membership_id: 1, room_revision: 2, next_cursor: 2, changes: [inspection, unlock],
  }));
  await act(async () => { realtime.send('RoomUpdated', unlock); });
  expect(client.room()).toMatchObject({ room_revision: 2 });
  expect(mocks.toast).not.toHaveBeenCalled();

  const changes = Array.from({ length: 101 }, (_, index): RoomUpdate => ({
    room_id: 1, case_id: 1, room_revision: index + 3, patch: { management_trust: 99 - index % 20 },
  }));
  changes[100] = {
    ...roomUpdate(fixture.transition), room_revision: 103, notice: undefined,
    patch: { status: 'solved', final_stats: { ...terminal.final_stats!, xp_gained: 10, xp_awards: { 1: 10 } },
      users: initial.users.map(member => ({ ...member, user: { ...member.user, XP: 10 } })) },
  };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(fetchRoomChanges).mockImplementation(async (_room, after) => {
    if (after === 2) await pending;
    const page = changes.filter(change => change.room_revision > after).slice(0, 50);
    return success({ membership_id: 1, room_revision: 103, next_cursor: after + page.length, changes: page });
  });
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 103 }));
  await act(async () => { realtime.subscribed(); });
  act(() => {
    mocks.apply?.applyRoomUpdate?.(changes[0]);
    realtime.send('RoomUpdated', inspection);
    realtime.send('RoomUpdated', changes[100]);
    realtime.send('.RoomAccessRenewed', { room_id: 1, room_revision: 103 });
  });
  expect(client.room()).toMatchObject({ room_revision: 3 });
  await act(async () => { release(); });
  expect(client.room()).toMatchObject({ room_revision: 103, status: 'solved', final_stats: { xp_awards: { 1: 10 } },
    users: [{ user: { XP: 10 } }] });
  expect(vi.mocked(fetchRoomChanges).mock.calls.map(([, after]) => after)).toEqual([0, 2, 52, 102]);
  expect(fetchRoomState).toHaveBeenCalledOnce();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it('rejects a page with invalid state before applying any of its changes', async () => {
  const realtime = socket();
  createRoomEcho.mockReturnValue(realtime.echo);
  const client = mount();
  await waitFor(() => expect(realtime.echo.private).toHaveBeenCalled());

  vi.mocked(fetchRoomChanges).mockResolvedValueOnce(success({
    membership_id: 1, room_revision: 2, next_cursor: 2, changes: [
      { room_id: 1, case_id: 1, room_revision: 1, patch: { management_trust: 30 } },
      { room_id: 1, case_id: 1, room_revision: 2, patch: { released_points: [{ id: 2, question_id: 999 }] } },
    ],
  }));
  vi.mocked(fetchRoomState).mockImplementationOnce(async () => {
    expect(client.room()).toMatchObject({ room_revision: 0, management_trust: 100 });
    return success({ ...initial, room_revision: 2, management_trust: 80, game_case: undefined });
  });
  await act(async () => { realtime.send('.RoomAccessRenewed', { room_id: 1, room_revision: 2 }); });
  expect(client.room()).toMatchObject({ room_revision: 2, management_trust: 80 });
  expect(fetchRoomState).toHaveBeenCalledTimes(2);
  expect(fetchRoomState).toHaveBeenLastCalledWith(1, expect.any(AbortSignal), true);
});

it('retries a transient replay failure and aborts the pending request on access loss', async () => {
  vi.useFakeTimers();
  const realtime = socket();
  createRoomEcho.mockReturnValue(realtime.echo);
  const client = mount();
  const elapse = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  await elapse(5);
  await elapse(5);
  expect(realtime.echo.private).toHaveBeenCalled();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(fetchRoomChanges).mockResolvedValueOnce(failure('Unavailable', undefined, { status: 503 }))
    .mockImplementationOnce(async () => {
      await pending;
      return success({ membership_id: 1, room_revision: 1, next_cursor: 1, changes: [roomUpdate(fixture.inspectionEvent)] });
    });

  await act(async () => { realtime.send('.RoomAccessRenewed', { room_id: 1, room_revision: 1 }); });
  await elapse(14_999);
  expect(fetchRoomChanges).toHaveBeenCalledOnce();
  await elapse(1);
  expect(fetchRoomChanges).toHaveBeenCalledTimes(2);
  const signal = vi.mocked(fetchRoomChanges).mock.calls[1][2];
  act(() => realtime.send('RoomParticipantRemoved', { room_id: 1 }));
  expect(signal.aborted).toBe(true);
  await act(async () => { release(); });
  expect(client.room()).toBeUndefined();
  expect(fetchRoomState).toHaveBeenCalledOnce();
});

it('backs off after missing renewals, hides expired content and resumes on verification', async () => {
  vi.useFakeTimers();
  const realtime = socket();
  createRoomEcho.mockReturnValue(realtime.echo);
  const client = mount();
  const elapse = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  await elapse(5);
  await elapse(5);
  await act(async () => { realtime.subscribed(); });
  vi.mocked(fetchRoomSync).mockResolvedValue(failure('Unavailable'));
  await elapse(90_001);
  expect(client.queryByText('Room visible')).not.toBeInTheDocument();
  expect(fetchRoomSync).toHaveBeenCalledTimes(2);
  await elapse(15_000);
  expect(fetchRoomSync).toHaveBeenCalledTimes(2);
  vi.mocked(fetchRoomSync).mockResolvedValue(success({ membership_id: 1, room_revision: 0 }));
  await elapse(15_000);
  expect(client.queryByText('Room visible')).toBeInTheDocument();
  expect(fetchRoomSync).toHaveBeenCalledTimes(3);
  expect(fetchRoomState).toHaveBeenCalledTimes(1);
});
