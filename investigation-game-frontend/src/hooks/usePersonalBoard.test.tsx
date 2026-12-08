import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Character, GameRoom } from '@/types';
import { personalBoardPrefix } from '@/utils/personalBoardStorage';
import { usePersonalBoard } from './usePersonalBoard';

const released = [3, 5, 7].map(id => ({
  id, case_id: 1, zone_id: 2, name: String(id), statement: 'Private dossier',
  default_status: 'available', current_status: 'available', is_unlocked: true,
} satisfies Character));

interface BoardProps {
  accountId?: number;
  room: Pick<GameRoom, 'id' | 'status'>;
  characters: readonly Character[];
}

const scope: BoardProps = { accountId: 1, room: { id: 2, status: 'active' }, characters: released };
const prefix = personalBoardPrefix(1, 2);
const ids = (cards: readonly Character[]) => cards.map(character => character.id);
const setup = (initialProps = scope) => renderHook(
  ({ accountId, room, characters }: BoardProps) => usePersonalBoard(accountId, room, characters), { initialProps },
);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it('keeps independent account and room boards and restores pool order across reentry', () => {
  const first = setup();
  const guest = setup({ ...scope, accountId: 2 });
  expect(first.result.current.cards).toEqual([]);
  expect(guest.result.current.cards).toEqual([]);
  act(() => {
    expect(first.result.current.addSuspect(7)).toBe(true);
    first.result.current.addSuspect(3);
    first.result.current.addSuspect(5);
    first.result.current.moveSuspect(7, 'guilty');
    first.result.current.moveSuspect(5, 'guilty');
    first.result.current.markSeen(7);
    expect(first.result.current.addSuspect(7)).toBe(false);
    guest.result.current.addSuspect(5);
  });
  expect(ids(guest.result.current.cards)).toEqual([5]);
  expect(ids(first.result.current.pools.guilty)).toEqual([7, 5]);
  expect(JSON.parse(localStorage.getItem(prefix + 7)!)).toEqual({ pool: 'guilty', order: expect.any(Number) });

  first.unmount();
  sessionStorage.clear();
  const restored = setup({ ...scope, accountId: undefined });
  expect(restored.result.current.cards).toEqual([]);
  restored.rerender(scope);
  expect(ids(restored.result.current.pools.unassigned)).toEqual([3]);
  expect(ids(restored.result.current.pools.guilty)).toEqual([7, 5]);
  expect(restored.result.current.unseenIds).toEqual(new Set([3, 5]));
  restored.rerender({ ...scope, room: { ...scope.room, id: 3 } });
  expect(restored.result.current.cards).toEqual([]);
  restored.rerender({ ...scope, accountId: 2 });
  expect(ids(restored.result.current.cards)).toEqual([5]);
});

it('ignores malformed and stale records without pruning IDs during delayed snapshots', () => {
  localStorage.setItem(prefix + '3', '{"pool":"guilty","order":1}');
  localStorage.setItem(prefix + '5', '{"pool":"guilty","order":"2"}');
  localStorage.setItem(prefix + '7', 'broken');
  localStorage.setItem(prefix + '03', '{"pool":"unassigned","order":3}');
  localStorage.setItem(prefix + '99', '{"pool":"guilty","order":4}');
  sessionStorage.setItem('room_ABC_guilty_characters', '[5,7]');
  const hook = setup({ ...scope, characters: [] });
  expect(hook.result.current.cards).toEqual([]);
  expect(localStorage.getItem(prefix + '3')).toBe('{"pool":"guilty","order":1}');
  hook.rerender(scope);
  expect(ids(hook.result.current.cards)).toEqual([3]);
  expect(hook.result.current.unseenIds.size).toBe(0);
  act(() => {
    hook.result.current.moveSuspect(5, 'guilty');
    expect(hook.result.current.addSuspect(99)).toBe(false);
    expect(hook.result.current.getGuiltyIds()).toEqual([3]);
  });
  expect(ids(hook.result.current.cards)).toEqual([3]);
});

it('merges different additions between same-account tabs before either sees a storage event', () => {
  const first = setup();
  const second = setup();
  act(() => {
    first.result.current.addSuspect(3);
    first.result.current.moveSuspect(3, 'guilty');
    second.result.current.addSuspect(5);
    second.result.current.addSuspect(3);
  });
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: prefix + '5', storageArea: localStorage })));
  for (const hook of [first, second]) {
    expect(ids(hook.result.current.pools.guilty)).toEqual([3]);
    expect(ids(hook.result.current.pools.unassigned)).toEqual([5]);
  }
  const oldAction = first.result.current.addSuspect;
  first.rerender({ ...scope, accountId: 2 });
  act(() => {
    oldAction(7);
    window.dispatchEvent(new StorageEvent('storage', { key: prefix + '3', storageArea: localStorage }));
  });
  expect(localStorage.getItem(prefix + '7')).toBeNull();
  expect(first.result.current.cards).toEqual([]);
  second.unmount();
  first.unmount();
});

it('keeps memory-only progress visible and usable on a failed storage write', () => {
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota'); });
  try {
    const hook = setup();
    act(() => {
      hook.result.current.addSuspect(3);
      hook.result.current.moveSuspect(3, 'guilty');
      hook.result.current.markSeen(3);
      expect(hook.result.current.getGuiltyIds()).toEqual([3]);
    });
    expect(hook.result.current.hasPersistenceError).toBe(true);
    expect(ids(hook.result.current.pools.guilty)).toEqual([3]);
    expect(hook.result.current.unseenIds.size).toBe(0);
    expect(localStorage.getItem(prefix + '3')).toBeNull();
  } finally {
    storage.mockRestore();
  }
});

it('marks a pin seen without overwriting a move or reviving an unpin from another tab', () => {
  const first = setup();
  act(() => {
    first.result.current.addSuspect(3);
    first.result.current.addSuspect(5);
  });
  const second = setup();
  act(() => {
    second.result.current.moveSuspect(3, 'guilty');
    second.result.current.removeSuspect(5);
    first.result.current.markSeen(3);
    first.result.current.markSeen(5);
  });
  expect(ids(first.result.current.pools.guilty)).toEqual([3]);
  expect(first.result.current.unseenIds.size).toBe(0);
  expect(localStorage.getItem(prefix + 5)).toBeNull();
});

it('removes pinned characters from the board and verdict across reentry', () => {
  const hook = setup();
  act(() => {
    hook.result.current.addSuspect(3);
    hook.result.current.addSuspect(5);
    hook.result.current.moveSuspect(3, 'guilty');
    hook.result.current.removeSuspect(3);
  });
  expect(ids(hook.result.current.cards)).toEqual([5]);
  expect(hook.result.current.selectableIds.has(3)).toBe(false);
  expect(localStorage.getItem(prefix + '3')).toBeNull();
  hook.unmount();
  expect(ids(setup().result.current.cards)).toEqual([5]);
});

it('keeps a failed removal effective when reconciling the stored board', () => {
  const hook = setup();
  act(() => {
    hook.result.current.addSuspect(3);
    hook.result.current.moveSuspect(3, 'guilty');
  });
  const storage = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('Unavailable'); });
  try {
    act(() => {
      hook.result.current.removeSuspect(3);
      expect(hook.result.current.getGuiltyIds()).toEqual([]);
    });
    expect(hook.result.current.cards).toEqual([]);
    expect(hook.result.current.hasPersistenceError).toBe(true);
  } finally {
    storage.mockRestore();
  }
});
