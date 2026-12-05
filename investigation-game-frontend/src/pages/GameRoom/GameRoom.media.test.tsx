import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@/i18n';
import type { Character, DocEvidence, GameRoom as Room, MediaEvidence } from '@/types';
import { setToken } from '@/services/request';
import GameRoom from './GameRoom';

const state = vi.hoisted(() => ({ room: undefined as Room | undefined, denied: false }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ inviteCode: 'MEDIA' }) }));
vi.mock('./hooks/useRoomRealtime', () => ({ useRoomRealtime: () => {} }));
vi.mock('./GameRoomLayout', () => ({ default: () => <h1>Investigation room</h1> }));
vi.mock('@/hooks/useGameRoom', () => ({
  useGameRoom: (_inviteCode: string, token: string | null) => ({
    room: token && !state.denied ? state.room : undefined,
    isLoading: !state.room, accessDenied: state.denied ? 'Access ended' : null,
    accumulatedEvidences: state.room?.accumulated_evidences ?? [],
    accumulatedCharacters: state.room?.accumulated_characters ?? [],
  }),
}));

const source = (asset: string) => `/api/case-media/1/${asset.repeat(64)}.png`;
const photo = () => new Response('photo', { headers: { 'Content-Type': 'image/png' } });
const basicRoom: Room = {
  id: 7, case_id: 1, invite_code: 'MEDIA', host_user_id: 1, status: 'active', management_trust: 100,
  game_case: { id: 1, title: 'Case', story: 'Story', XP_on_solve: 10, img_url: source('a'), map_url: source('b') },
};
const evidence = (id: number, asset: string): MediaEvidence => ({
  id, case_id: 1, title: 'Photo', img_url: source(asset), evidence_type: 'image', is_initial: false,
});
const exhibit = (id: number, asset: string): DocEvidence => ({
  id, case_id: 1, title: 'Log', evidence_type: 'document', is_initial: false,
  metadata: { template: { id: 'evidence_log', version: 2, values: { exhibits: [{ photo: source(asset) }] } } },
});
const portrait = (id: number, asset: string): Character => ({
  id, case_id: 1, zone_id: 1, name: 'Witness', statement: '', is_unlocked: true,
  default_status: 'available', current_status: 'available', img_url: source(asset),
});

const fetchMedia = vi.fn<typeof fetch>();
const createUrl = vi.fn();
const revokeUrl = vi.fn();
const downloads: { url: string; options?: RequestInit; finish: (response: Response) => void }[] = [];
const requests = () => downloads.map(({ url }) => url.slice(url.indexOf('/api/case-media')));
const endpoint = (asset: string, room = 7, evidenceId?: number) =>
  `${source(asset)}?room=${room}${evidenceId ? `&evidence=${evidenceId}` : ''}`;

beforeEach(() => {
  localStorage.setItem('auth_token', 'media-token');
  state.room = undefined;
  state.denied = false;
  downloads.length = 0;
  let nextUrl = 0;
  createUrl.mockReset().mockImplementation(() => `blob:media-${++nextUrl}`);
  revokeUrl.mockReset();
  fetchMedia.mockReset().mockImplementation((url, options) => new Promise(resolve => {
    downloads.push({ url: String(url), options, finish: resolve });
  }));
  vi.stubGlobal('fetch', fetchMedia);
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl;
    static override revokeObjectURL = revokeUrl;
  });
});

afterEach(() => {
  localStorage.removeItem('auth_token');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountRoom() {
  const client = new QueryClient();
  const element = () => <QueryClientProvider client={client}><GameRoom accountId={1} verifiedToken="media-token" /></QueryClientProvider>;
  const view = render(element());
  return {
    ...view,
    update(room?: Room) {
      state.room = room;
      view.rerender(element());
    },
  };
}

it('starts the authorized cover and map while rendering the room, then drops the old room and clears on access loss', async () => {
  const view = mountRoom();
  expect(fetchMedia).not.toHaveBeenCalled();
  view.update({ ...basicRoom, accumulated_evidences: [evidence(1, 'c')] });
  expect(screen.getByRole('heading', { name: 'Investigation room' })).toBeVisible();
  expect(requests()).toEqual([endpoint('a'), endpoint('b')]);
  for (const { options } of downloads) {
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer media-token');
  }
  await act(async () => downloads[0].finish(photo()));
  expect(createUrl).toHaveBeenCalledOnce();

  view.update({ ...basicRoom, id: 13 });
  await waitFor(() => expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:media-1'));
  expect(requests()).toEqual([endpoint('a'), endpoint('b'), endpoint('a', 13), endpoint('b', 13)]);
  expect(downloads[1].options?.signal?.aborted).toBe(true);
  state.denied = true;
  view.update(basicRoom);
  expect(screen.queryByRole('heading', { name: 'Investigation room' })).toBeNull();
  await waitFor(() => expect(downloads[2].options?.signal?.aborted).toBe(true));
  expect(downloads[3].options?.signal?.aborted).toBe(true);
  await act(async () => downloads.slice(1).forEach(item => item.finish(photo())));
  expect(createUrl).toHaveBeenCalledOnce();
});

it('cancels room media when the verified session changes', async () => {
  state.room = basicRoom;
  mountRoom();
  expect(requests()).toEqual([endpoint('a'), endpoint('b')]);
  await act(async () => setToken('replacement-session'));
  expect(downloads.every(({ options }) => options?.signal?.aborted)).toBe(true);
  expect(screen.queryByRole('heading', { name: 'Investigation room' })).toBeNull();
});

it('orders newly released evidence ahead of portraits and reuses the exhibit authorization scope', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const view = mountRoom();
  view.update({ ...basicRoom, accumulated_evidences: [evidence(9, 'f')] });
  const update = {
    ...basicRoom,
    accumulated_evidences: [evidence(9, 'f'), exhibit(4, 'd'), evidence(2, 'c')],
    accumulated_characters: [portrait(1, 'e')],
  };
  view.update(update);
  expect(requests()).toEqual([endpoint('a'), endpoint('b'), endpoint('c')]);
  await act(async () => downloads[2].finish(photo()));
  expect(requests()).toEqual([endpoint('a'), endpoint('b'), endpoint('c'), endpoint('d', 7, 4)]);
  await act(async () => downloads[3].finish(photo()));
  view.update({ ...update });
  expect(downloads).toHaveLength(4);

  view.update({ ...update, accumulated_characters: [portrait(12, '9'), portrait(8, '8'), portrait(1, 'e')] });
  expect(requests().at(-1)).toBe(endpoint('8'));
  await act(async () => downloads[4].finish(photo()));
  expect(requests().at(-1)).toBe(endpoint('9'));
});

it.each(['hidden', 'saveData', 'slow-2g', '2g'] as const)('pauses speculative work for %s and resumes when the condition clears', async condition => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(condition === 'hidden');
  const connection: EventTarget & { saveData: boolean; effectiveType: string } =
    Object.assign(new EventTarget(), { saveData: condition === 'saveData', effectiveType: condition });
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { connection }));
  const view = mountRoom();
  view.update(basicRoom);
  view.update({ ...basicRoom, accumulated_evidences: [evidence(2, 'c')] });
  expect(requests()).toEqual([endpoint('a'), endpoint('b')]);

  act(() => {
    connection.saveData = false;
    connection.effectiveType = '4g';
    hidden.mockReturnValue(false);
    if (condition === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else connection.dispatchEvent(new Event('change'));
  });
  expect(requests().at(-1)).toBe(endpoint('c'));

  act(() => {
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(downloads[2].options?.signal?.aborted).toBe(true);
  expect(downloads.slice(0, 2).every(({ options }) => !options?.signal?.aborted)).toBe(true);
  await act(async () => downloads[2].finish(photo()));
  expect(downloads).toHaveLength(3);
  expect(createUrl).not.toHaveBeenCalled();
});
