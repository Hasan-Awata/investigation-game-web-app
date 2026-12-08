import type { CharacterPoolId, CharacterPoolOrder } from './characterVerdict';

export interface BoardPlacement {
  pool: CharacterPoolId;
  order: number;
  unseen?: true;
}

export function isBoardId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

export function personalBoardPrefix(accountId: number, roomId: number) {
  return `inv_personal_board_v1:${accountId}:${roomId}:`;
}

function decodePlacement(raw: string | null): BoardPlacement | undefined {
  if (raw === null) return;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  if (value === null || typeof value !== 'object' || !('pool' in value) || !('order' in value)) return;
  if (value.pool !== 'guilty' && value.pool !== 'unassigned') return;
  if (!isBoardId(value.order)) return;
  const placement: BoardPlacement = { pool: value.pool, order: value.order };
  if ('unseen' in value && value.unseen === true) placement.unseen = true;
  return placement;
}

export function readPersonalBoard(prefix: string): Map<number, BoardPlacement> | null {
  try {
    const storage = window.localStorage;
    const placements = new Map<number, BoardPlacement>();
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const suffix = key.slice(prefix.length);
      const id = Number(suffix);
      if (!isBoardId(id) || String(id) !== suffix) continue;
      const placement = decodePlacement(storage.getItem(key));
      if (placement) placements.set(id, placement);
    }
    return placements;
  } catch {
    return null;
  }
}

export function readBoardPlacement(prefix: string, id: number) {
  try {
    return decodePlacement(window.localStorage.getItem(prefix + id));
  } catch {
    return null;
  }
}

export function writeBoardPlacement(prefix: string, id: number, placement: BoardPlacement | null) {
  try {
    if (placement) window.localStorage.setItem(prefix + id, JSON.stringify(placement));
    else window.localStorage.removeItem(prefix + id);
    return true;
  } catch {
    return false;
  }
}

export function selectBoardOrder(
  placements: ReadonlyMap<number, BoardPlacement>,
  releasedIds: ReadonlySet<number>,
): CharacterPoolOrder {
  const order = { unassigned: [] as number[], guilty: [] as number[] };
  const visible = [...placements].filter(([id]) => releasedIds.has(id));
  visible.sort(([leftId, left], [rightId, right]) => left.order - right.order || leftId - rightId);
  for (const [id, placement] of visible) order[placement.pool].push(id);
  return order;
}
