import { render, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import GameRoom from './GameRoom';
import type { ConnectionStatus } from 'laravel-echo';
import type { GameRoom as GameRoomState } from '@/types';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), patch: vi.fn(), toast: vi.fn() }));
const createRoomEcho = vi.hoisted(() => vi.fn());
vi.mock('./hooks/createRoomEcho', () => ({ createRoomEcho }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ inviteCode: 'ABC123' }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/hooks/useGameRoom', () => ({ useGameRoom: () => ({
  room: { id: 1, invite_code: 'ABC123', status: 'active', realtime_channel: 'room.1.member.2.token.3' },
  refreshRoomData: mocks.refresh, patchRoomData: mocks.patch,
}) }));
vi.mock('@/hooks/useViewedItems', () => ({ useViewedItems: () => ({ viewedItems: new Set(), markItemAsViewed: vi.fn() }) }));
vi.mock('@/hooks/useRoomNotifications', () => ({ useRoomNotifications: () => ({
  toasts: [], addGlobalToast: mocks.toast, dismiss: vi.fn(), onPauseChange: vi.fn(),
}) }));
vi.mock('./GameRoomLayout', () => ({ default: () => null }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.removeItem('auth_token'); });

const renderRoom = () => render(<QueryClientProvider client={new QueryClient()}><GameRoom verifiedToken={null} /></QueryClientProvider>);

it('refreshes once per visible socket reconnection and removes connection and room listeners', () => {
  let connectionChanged: (status: ConnectionStatus) => void = () => undefined;
  const unsubscribe = vi.fn();
  const events = new Map<string, (event: unknown) => void>();
  const channel = { listen: vi.fn((name: string, callback: (event: unknown) => void) => { events.set(name, callback); }), stopListening: vi.fn() };
  const leave = vi.fn();
  const disconnect = vi.fn();
  const subscribe = vi.fn(() => channel);
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected',
    connector: { onConnectionChange: (callback: typeof connectionChanged) => { connectionChanged = callback; return unsubscribe; } },
    private: subscribe, leave, disconnect,
  });
  const view = renderRoom();
  expect(subscribe).toHaveBeenCalledExactlyOnceWith('room.1.member.2.token.3');
  act(() => {
    connectionChanged('disconnected');
    connectionChanged('connected');
    connectionChanged('connected');
  });
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  act(() => events.get('LevelTransitioned')?.({ status: 'solved' }));
  expect(mocks.refresh).toHaveBeenCalledTimes(2);
  act(() => events.get('EncounterGroupUpdated')?.({ room_id: 1, status: 'completed', members: [], required_voter_ids: [] }));
  expect(mocks.refresh).toHaveBeenCalledTimes(3);
  act(() => events.get('RoomParticipantRemoved')?.({ room_id: 1 }));
  expect(mocks.refresh).toHaveBeenCalledTimes(4);
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(leave).toHaveBeenCalledWith('room.1.member.2.token.3');
  expect(new Set(channel.stopListening.mock.calls.map(([event]) => event))).toEqual(new Set(events.keys()));
});

it('reconciles an unknown character delta before adding it to the roster and announces a reveal once', () => {
  const events = new Map<string, (event: unknown) => void>();
  const channel = { listen: (name: string, callback: (event: unknown) => void) => { events.set(name, callback); }, stopListening: vi.fn() };
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected', connector: { onConnectionChange: () => vi.fn() },
    private: () => channel, leave: vi.fn(), disconnect: vi.fn(),
  });
  let room: GameRoomState = { id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100 };
  mocks.patch.mockImplementation((update: (state: GameRoomState) => GameRoomState) => { room = update(room); });
  renderRoom();
  const empty = { unlocked_levels: [], unlocked_evidences: [], unlocked_location_point_ids: [], character_updates: [] };
  act(() => events.get('ItemsUnlocked')?.({ ...empty, character_updates: [{ id: 9, status: 'deceased' }] }));
  expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith(true);
  expect(room.accumulated_characters).toEqual([]);
  expect(mocks.toast).not.toHaveBeenCalled();
  const reveal = { ...empty, character_updates: [{ id: 9, status: 'deceased', is_unlocked: true }] };
  act(() => { events.get('ItemsUnlocked')?.(reveal); events.get('ItemsUnlocked')?.(reveal); });
  expect(mocks.refresh).toHaveBeenCalledTimes(3);
  expect(room.accumulated_characters).toEqual([]);
  expect(mocks.toast.mock.calls.map(([toast]) => toast.icon)).toEqual(['personOfInterest', 'casualtyIdentified']);
});

it('merges request approvals idempotently and refreshes request availability when a level is discovered', () => {
  const events = new Map<string, (event: unknown) => void>();
  const channel = { listen: vi.fn((name: string, callback: (event: unknown) => void) => { events.set(name, callback); }), stopListening: vi.fn() };
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected', connector: { onConnectionChange: () => vi.fn() },
    private: () => channel, leave: vi.fn(), disconnect: vi.fn(),
  });
  let state: GameRoomState = { id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100 };
  mocks.patch.mockImplementation((update: (room: GameRoomState) => GameRoomState) => { state = update(state); });
  renderRoom();
  const approval = { request_id: 10, filed_request: { id: 4, room_id: 1, request_type: 'search_warrant', evidence_ids: [1, 2], character_ids: [], created_at: new Date().toISOString() } };
  act(() => { events.get('RequestFiled')?.(approval); events.get('RequestFiled')?.(approval); });
  expect(state.completed_requests).toEqual([{ id: 10 }]);
  expect(state.filed_requests).toHaveLength(1);
  expect(mocks.refresh).toHaveBeenCalledOnce();
  mocks.refresh.mockImplementationOnce(async () => {
    state = { ...state, accumulated_characters: [{
      id: 9, name: 'Avery', case_id: 1, zone_id: 7, statement: 'I heard the bell.',
      default_status: 'available', current_status: 'deceased', is_unlocked: true,
    }] };
  });
  act(() => events.get('ItemsUnlocked')?.({ unlocked_levels: [{ id: 5 }], unlocked_evidences: [], character_updates: [], unlocked_location_point_ids: [] }));
  expect(state.unlocked_levels?.map(level => level.id)).toEqual([5]);
  expect(state.accumulated_characters?.[0]).toMatchObject({ zone_id: 7, statement: 'I heard the bell.', current_status: 'deceased' });
  expect(mocks.refresh).toHaveBeenLastCalledWith(true);
  expect(mocks.refresh).toHaveBeenCalledTimes(2);
  const stable = state;
  act(() => events.get('ItemsUnlocked')?.({
    unlocked_levels: [{ id: 6 }], unlocked_evidences: [],
    character_updates: [{ id: 9, status: 'unexpected' }], unlocked_location_point_ids: [],
  }));
  expect(state).toBe(stable);
  expect(mocks.refresh).toHaveBeenCalledTimes(3);
  localStorage.setItem('auth_token', 'another-session');
  act(() => events.get('RoomParticipantRemoved')?.({ room_id: 1 }));
  expect(mocks.refresh).toHaveBeenCalledTimes(3);
});
