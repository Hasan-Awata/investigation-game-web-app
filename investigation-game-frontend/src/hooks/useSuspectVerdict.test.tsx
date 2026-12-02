import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { submitSuspectVerdict, type SubmitSuspectVerdictResponse } from '@/services/api';
import type { Character, GameRoom } from '@/types';
import { failure, success, type Result } from '@/utils/Result';
import { personalBoardPrefix } from '@/utils/personalBoardStorage';
import { usePersonalBoard } from './usePersonalBoard';
import { useSuspectVerdict } from './useSuspectVerdict';

vi.mock('@/services/api', () => ({ submitSuspectVerdict: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/context/RoomContext.shared', () => ({
  useRoomUI: () => ({ setGlobalFeedback: vi.fn(), addGlobalToast: vi.fn() }),
}));

const resultStats = { time_taken: '1 minute', xp_gained: 0, max_xp: 0, suspects_caught: 0, total_guilty: 0, innocents_accused: 0 };
const released = [1, 2, 3, 8, 9].map(id => ({ id, name: String(id) }) as Character);
const firstRoom: GameRoom = { id: 1, invite_code: 'FIRST', case_id: 1, host_user_id: 1, status: 'active', management_trust: 100, accumulated_characters: released };
const secondRoom = { ...firstRoom, id: 2, invite_code: 'SECOND' };
const boardKey = (id: number, room = firstRoom, accountId = 1) => personalBoardPrefix(accountId, room.id) + id;
const storageKey = (room = firstRoom) => `room_${room.invite_code}_guilty_characters`;
const unassignedStorageKey = (room = firstRoom) => `room_${room.invite_code}_unassigned_characters`;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(submitSuspectVerdict).mockReset();
  vi.mocked(submitSuspectVerdict).mockResolvedValue(success({ status: 'success', stats: resultStats, message: 'Closed' }));
});

function setup(room = firstRoom) {
  const refresh = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const gameOver = vi.fn();
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ room, accountId }) => {
    const board = usePersonalBoard(accountId, room, released);
    const verdict = useSuspectVerdict(room, refresh, gameOver, accountId, board.getGuiltyIds);
    return { ...verdict, ...board };
  }, { wrapper, initialProps: { room, accountId: 1 } });
  return { ...hook, refresh, gameOver };
}

function pendingResponse() {
  let resolve!: (result: Result<SubmitSuspectVerdictResponse>) => void;
  const promise = new Promise<Result<SubmitSuspectVerdictResponse>>(done => { resolve = done; });
  return { promise, resolve };
}

it('blocks submission before discovery and allows an empty guilty selection after discovery', async () => {
  const hook = setup({ ...firstRoom, accumulated_characters: [] });
  act(() => hook.result.current.submitVerdict());
  expect(submitSuspectVerdict).not.toHaveBeenCalled();
  expect(hook.result.current.isSubmitting).toBe(false);

  hook.rerender({ room: firstRoom, accountId: 1 });
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledExactlyOnceWith(1, []));
});

it('uses the newly assigned host’s own board and guards filing before transfer', async () => {
  const hook = setup();
  act(() => {
    hook.result.current.addSuspect(1);
    hook.result.current.moveSuspect(1, 'guilty');
  });
  hook.rerender({ room: firstRoom, accountId: 2 });
  expect(hook.result.current.canFile).toBe(false);
  act(() => {
    hook.result.current.addSuspect(2);
    hook.result.current.moveSuspect(2, 'guilty');
    hook.result.current.submitVerdict();
  });
  expect(submitSuspectVerdict).not.toHaveBeenCalled();
  hook.rerender({ room: { ...firstRoom, host_user_id: 2 }, accountId: 2 });
  expect(hook.result.current.canFile).toBe(true);
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledExactlyOnceWith(1, [2]));
});

it('locks duplicate submission synchronously and snapshots same-tick selections', async () => {
  const response = pendingResponse();
  vi.mocked(submitSuspectVerdict).mockReturnValue(response.promise);
  const hook = setup();
  act(() => {
    hook.result.current.addSuspect(1);
    hook.result.current.addSuspect(2);
    hook.result.current.moveSuspect(1, 'guilty');
    hook.result.current.moveSuspect(2, 'guilty');
    hook.result.current.submitVerdict();
    hook.result.current.submitVerdict();
    hook.result.current.moveSuspect(1, 'unassigned');
  });
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledExactlyOnceWith(1, [1, 2]));
  expect(hook.result.current.pools.guilty.map(character => character.id)).toEqual([2]);
  expect(hook.result.current.isSubmitting).toBe(true);
  await act(async () => response.resolve(failure('Offline')));
  expect(hook.result.current.isSubmitting).toBe(false);
});

it.each(['transport', 'assessment'])('retains selection after %s failure and permits acknowledgment and retry', async kind => {
  vi.mocked(submitSuspectVerdict).mockResolvedValueOnce(kind === 'transport'
    ? failure('Rejected') : success({ status: 'failed', management_trust: 75, trust_loss: 25, message: 'Rejected' }));
  const hook = setup();
  act(() => { hook.result.current.addSuspect(3); hook.result.current.moveSuspect(3, 'guilty'); hook.result.current.submitVerdict(); });
  await waitFor(() => expect(hook.result.current.feedback?.message).toBe(kind === 'transport' ? 'Rejected' : 'Rejected gameRoom.trustLoss.verdict'));
  expect(hook.result.current.isSubmitting).toBe(false);
  expect(hook.gameOver).not.toHaveBeenCalled();
  expect(hook.result.current.pools.guilty.map(character => character.id)).toEqual([3]);
  act(() => hook.result.current.clearFeedback());
  expect(hook.result.current.feedback).toBeNull();
  if (kind === 'assessment') await waitFor(() => expect(hook.refresh).toHaveBeenCalled());
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(hook.gameOver).toHaveBeenCalledWith('Closed', resultStats));
});

it('cleans transient state in the originating room and retains durable placements', async () => {
  sessionStorage.setItem(storageKey(secondRoom), '[9]');
  sessionStorage.setItem(unassignedStorageKey(secondRoom), '[10]');
  sessionStorage.setItem(storageKey(), '[8]');
  sessionStorage.setItem(unassignedStorageKey(), '[10]');
  const hook = setup();
  act(() => { hook.result.current.addSuspect(3); hook.result.current.moveSuspect(3, 'guilty'); hook.result.current.submitVerdict(); });
  await waitFor(() => expect(hook.gameOver).toHaveBeenCalledOnce());
  expect(sessionStorage.getItem(storageKey())).toBeNull();
  expect(sessionStorage.getItem(unassignedStorageKey())).toBeNull();
  expect(sessionStorage.getItem(storageKey(secondRoom))).toBe('[9]');
  expect(sessionStorage.getItem(unassignedStorageKey(secondRoom))).toBe('[10]');
  expect(JSON.parse(localStorage.getItem(boardKey(3))!)).toMatchObject({ pool: 'guilty' });
  expect(hook.result.current.isSubmitting).toBe(false);
  act(() => hook.result.current.submitVerdict());
  expect(submitSuspectVerdict).toHaveBeenCalledOnce();
});

it('does not present refresh rejection as verdict rejection', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const hook = setup();
  hook.refresh.mockRejectedValue(new Error('Refresh offline'));
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(warning).toHaveBeenCalled());
  expect(hook.gameOver).toHaveBeenCalledOnce();
  expect(hook.result.current.feedback).toBeNull();
});

it.each(['success', 'failure'])('ignores a late %s after switching rooms while the new submission is pending', async kind => {
  const oldResponse = pendingResponse();
  const newResponse = pendingResponse();
  vi.mocked(submitSuspectVerdict).mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(newResponse.promise);
  sessionStorage.setItem(storageKey(secondRoom), '[9]');
  const hook = setup();
  act(() => { hook.result.current.addSuspect(3); hook.result.current.moveSuspect(3, 'guilty'); hook.result.current.submitVerdict(); });
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledWith(1, [3]));
  localStorage.setItem(boardKey(9, secondRoom), JSON.stringify({ pool: 'guilty', order: 999 }));
  hook.rerender({ room: secondRoom, accountId: 1 });
  expect(hook.result.current.pools.guilty.map(character => character.id)).toEqual([9]);
  expect(hook.result.current.isSubmitting).toBe(false);
  expect(hook.result.current.feedback).toBeNull();
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledWith(2, [9]));
  await act(async () => oldResponse.resolve(kind === 'success'
    ? success({ status: 'success', stats: resultStats, message: 'Old result' }) : failure('Old error')));
  expect(hook.result.current.isSubmitting).toBe(true);
  expect(hook.result.current.feedback).toBeNull();
  expect(hook.gameOver).not.toHaveBeenCalled();
  expect(hook.refresh).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey(secondRoom))).toBe('[9]');
  await act(async () => newResponse.resolve(success({ status: 'success', stats: resultStats, message: 'New result' })));
  expect(hook.gameOver).toHaveBeenCalledExactlyOnceWith('New result', resultStats);
});

it('ignores a response after unmount', async () => {
  const response = pendingResponse();
  vi.mocked(submitSuspectVerdict).mockReturnValue(response.promise);
  const hook = setup();
  act(() => hook.result.current.submitVerdict());
  await waitFor(() => expect(submitSuspectVerdict).toHaveBeenCalledOnce());
  hook.unmount();
  await act(async () => response.resolve(success({ status: 'success', stats: resultStats, message: 'Closed' })));
  expect(hook.gameOver).not.toHaveBeenCalled();
  expect(hook.refresh).not.toHaveBeenCalled();
});
