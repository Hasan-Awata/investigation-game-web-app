import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GameRoom from './GameRoom';
import { fetchRoomState, registerRoomPage } from '@/services/api';
import { handleUnauthorized, setToken } from '@/services/request';
import { success, failure } from '@/utils/Result';
import type { FinalStats, GameRoom as Room } from '@/types';

const route = vi.hoisted(() => ({ inviteCode: 'ABC123' }));
const createRoomEcho = vi.hoisted(() => vi.fn());
vi.mock('./hooks/createRoomEcho', () => ({ createRoomEcho }));
vi.mock('react-router-dom', () => ({ useParams: () => route, useNavigate: () => vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/services/api', () => ({ fetchRoomState: vi.fn(), registerRoomPage: vi.fn() }));
vi.mock('@/utils/userState', () => ({ getLocalUser: () => ({ id: 2 }) }));
vi.mock('./GameRoomLayout', async () => {
  const { useRoomSelection, useRoomUI } = await import('@/context/RoomContext.shared');
  const { useRoomBriefing } = await import('@/context/RoomContentContext');
  const { useCaseMedia } = await import('@/hooks/useCaseMedia');
  const { default: GameEndOverlay } = await import('./components/GameEffects/GameEndOverlay');
  return { default: function ResultLayout(props: { resolutionMessage: string | null; finalStats: FinalStats | null }) {
    const room = useRoomSelection(state => state);
    const { setGameOverData } = useRoomUI();
    const photo = useCaseMedia(useRoomBriefing()?.img_url);
    return <>
      <p>Room {room.id}: {room.status}</p>
      {photo && <img src={photo} alt="Room photo" />}
      <button onClick={() => setGameOverData('First room result', room.final_stats ?? undefined)}>Result callback</button>
      <GameEndOverlay status={room.status} {...props} />
    </>;
  } };
});

const active: Room = {
  id: 1, invite_code: 'ABC123', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100,
  realtime_channel: 'room.1.member.2.token.3',
};
const stats: FinalStats = {
  time_taken: '12 minutes', xp_gained: 900, max_xp: 900,
  suspects_caught: 6, total_guilty: 6, innocents_accused: 0, xp_awards: { 1: 900, 2: 0 },
};
beforeEach(() => {
  route.inviteCode = 'ABC123';
  sessionStorage.clear();
  setToken('first-session');
  vi.mocked(registerRoomPage).mockReset().mockImplementation(async code => success({
    room: { id: code === 'SECOND' ? 2 : 1, invite_code: code }, departure_generation: 'generation',
  }));
  vi.mocked(fetchRoomState).mockReset().mockResolvedValue(success(active));
  createRoomEcho.mockReturnValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('auth_token');
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><GameRoom verifiedToken="first-session" accountId={2} /></QueryClientProvider>);
  return { ...view, client, rerenderRoom: () => view.rerender(<QueryClientProvider client={client}><GameRoom verifiedToken="first-session" accountId={2} /></QueryClientProvider>) };
}

function protectedRoom() {
  const img_url = `/api/case-media/1/${'a'.repeat(64)}.png`;
  const game_case = { id: 1, title: 'Case', story: 'Briefing', XP_on_solve: 100, img_url };
  return { ...active, game_case };
}

function stubMedia() {
  setToken('first-session');
  const create = vi.fn().mockReturnValue('blob:room-photo');
  const revoke = vi.fn();
  const fetchPhoto = vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response('photo', { headers: { 'Content-Type': 'image/png' } }));
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = create;
    static override revokeObjectURL = revoke;
  });
  vi.stubGlobal('fetch', fetchPhoto);
  vi.mocked(fetchRoomState).mockResolvedValue(success(protectedRoom()));
  return { fetchPhoto, revoke };
}

it('retains room photos through outages and other removals, then clears them on confirmed denial', async () => {
  const { fetchPhoto, revoke } = stubMedia();
  const events = new Map<string, (event: unknown) => void>();
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected', connector: { onConnectionChange: () => vi.fn() },
    private: () => ({
      listen: (event: string, listener: (payload: unknown) => void) => { events.set(event, listener); },
      stopListening: vi.fn(),
    }),
    leave: vi.fn(), disconnect: vi.fn(),
  });
  const view = setup();
  const photo = await screen.findByRole('img', { name: 'Room photo' });
  const notice = { room_id: 1 };
  const notifyRemoval = () => act(() => events.get('RoomParticipantRemoved')?.(notice));
  notifyRemoval();
  await waitFor(() => expect(fetchRoomState).toHaveBeenCalledTimes(2));
  expect(revoke).not.toHaveBeenCalled();

  vi.mocked(fetchRoomState).mockResolvedValue(failure('Offline', undefined, { status: 503 }));
  act(() => window.dispatchEvent(new Event('online')));
  await screen.findByRole('status');
  expect(photo).toBeVisible();
  expect(fetchPhoto).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();

  vi.mocked(fetchRoomState).mockResolvedValue(failure('Room access ended', undefined, { status: 404 }));
  notifyRemoval();
  await screen.findByText('Room access ended');
  expect(photo).not.toBeInTheDocument();
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:room-photo');
  view.unmount();
});

it.each(['leave', 'room change', 'logout', 'session replacement'])('releases room photos on %s', async action => {
  const { revoke } = stubMedia();
  const view = setup();
  const photo = await screen.findByRole('img', { name: 'Room photo' });
  vi.mocked(fetchRoomState).mockImplementation(() => new Promise(() => {}));
  if (action === 'leave') view.unmount();
  if (action === 'room change') {
    route.inviteCode = 'SECOND';
    sessionStorage.setItem('active_room_id_for_SECOND', '2');
    view.rerenderRoom();
  }
  if (action === 'logout') act(() => handleUnauthorized());
  if (action === 'session replacement') act(() => setToken('replacement-session'));
  await waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:room-photo'));
  expect(photo).not.toBeInTheDocument();
});

it('renders a usable first-load Retry control and recovers without rejoining', async () => {
  vi.mocked(fetchRoomState).mockResolvedValueOnce(failure('HTTP unavailable', undefined, { status: 503 }));
  const view = setup();
  await screen.findByText('HTTP unavailable');
  expect(screen.getByRole('alert')).toHaveTextContent('HTTP unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'pages.gameRoom.retry' }));
  await screen.findByText('Room 1: active');
  expect(registerRoomPage).toHaveBeenCalledTimes(1);
  view.unmount();
});

it.each(['solved', 'failed'] as const)('renders persisted %s statistics after HTTP-only recovery and reload', async status => {
  const view = setup();
  await screen.findByText('Room 1: active');
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...active, status, final_stats: stats }));
  await act(async () => { await view.client.refetchQueries({ queryKey: ['gameRoom', 'ABC123'] }); });
  expect(await screen.findByText('12 minutes')).toBeInTheDocument();
  expect(screen.getByText('pages.gameRoom.gameEndOverlay.xpGranted').parentElement).toHaveTextContent('0 / 900');
  const title = status === 'solved' ? 'caseClosed' : 'mandateRevoked';
  expect(screen.getByRole('heading', { name: `pages.gameRoom.gameEndOverlay.${title}` })).toBeInTheDocument();
  view.unmount();
  const revisited = setup();
  expect(await screen.findByText('12 minutes')).toBeInTheDocument();
  expect(screen.getByText('pages.gameRoom.gameEndOverlay.xpGranted').parentElement).toHaveTextContent('0 / 900');
  // Each document registers once, including a resumed terminal room.
  expect(registerRoomPage).toHaveBeenCalledTimes(2);
  revisited.unmount();
  sessionStorage.clear();
  const reopened = setup();
  expect(await screen.findByText('12 minutes')).toBeInTheDocument();
  expect(screen.getByText('pages.gameRoom.gameEndOverlay.xpGranted').parentElement).toHaveTextContent('0 / 900');
  expect(registerRoomPage).toHaveBeenCalledTimes(3);
  reopened.unmount();
});

it('does not carry callback messages or statistics into another room', async () => {
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...active, status: 'solved', final_stats: stats }));
  const view = setup();
  await screen.findByText('12 minutes');
  fireEvent.click(screen.getByRole('button', { name: 'Result callback' }));
  expect(screen.getByText('First room result')).toBeInTheDocument();
  route.inviteCode = 'SECOND';
  sessionStorage.setItem('active_room_id_for_SECOND', '2');
  vi.mocked(fetchRoomState).mockResolvedValue(success({
    ...active, id: 2, invite_code: 'SECOND', status: 'failed', final_stats: null,
    realtime_channel: 'room.2.member.4.token.3',
  }));
  view.rerenderRoom();
  await screen.findByText('Room 2: failed');
  expect(screen.queryByText('12 minutes')).not.toBeInTheDocument();
  expect(screen.queryByText('First room result')).not.toBeInTheDocument();
  expect(screen.getByText('pages.gameRoom.gameEndOverlay.mandateRevokedFallback')).toBeInTheDocument();
  await waitFor(() => expect(fetchRoomState).toHaveBeenLastCalledWith(2, expect.any(AbortSignal)));
});

it('reconciles realtime terminal statistics with the authoritative HTTP snapshot', async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const channel = {
    listen: (name: string, callback: (event: unknown) => void) => { handlers.set(name, callback); },
    stopListening: vi.fn(),
  };
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected',
    connector: { onConnectionChange: () => vi.fn() },
    private: () => channel, leave: vi.fn(), disconnect: vi.fn(),
  });
  const view = setup();
  await screen.findByText('Room 1: active');
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...active, status: 'solved', final_stats: stats }));
  await act(async () => {
    handlers.get('LevelTransitioned')?.({
      room_id: 1, status: 'solved', message: 'Realtime result', room_patch: { status: 'solved' },
      stats: { ...stats, time_taken: 'Broadcast time', xp_awards: { 2: 900 } },
    });
  });
  await screen.findByText('12 minutes');
  expect(screen.getByText('Realtime result')).toBeInTheDocument();
  expect(screen.queryByText('Broadcast time')).not.toBeInTheDocument();
  expect(screen.getByText('pages.gameRoom.gameEndOverlay.xpGranted').parentElement).toHaveTextContent('0 / 900');
  view.unmount();
});

it.each([
  ['delayed higher value', { management_trust: 95 }, 90],
  ['zero', { management_trust: 0 }, 0],
  ['lower value', { management_trust: 85 }, 85],
] as const)('applies %s trust updates without raising the cached value', async (_label, patch, expected) => {
  const handlers = new Map<string, (event: unknown) => void>();
  createRoomEcho.mockReturnValue({
    connectionStatus: () => 'connected',
    connector: { onConnectionChange: () => vi.fn() },
    private: () => ({
      listen: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
      stopListening: vi.fn(),
    }),
    leave: vi.fn(), disconnect: vi.fn(),
  });
  vi.mocked(fetchRoomState).mockResolvedValue(success({ ...active, management_trust: 90 }));
  const view = setup();
  await screen.findByText('Room 1: active');
  await waitFor(() => expect(handlers.has('ManagementTrustChanged')).toBe(true));

  const event = { reason: 'verdict', trust_loss: 25, ...patch };
  await act(async () => { handlers.get('ManagementTrustChanged')!(event); handlers.get('ManagementTrustChanged')!(event); });

  expect(view.client.getQueriesData<Room>({ queryKey: ['gameRoom', 'ABC123'] })[0]?.[1]?.management_trust).toBe(expected);
  view.unmount();
});
