import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Character, GameRoom } from '@/types';
import { groupCharacters, type CharacterPoolId } from '@/utils/characterVerdict';
import {
  isBoardId, personalBoardPrefix, readBoardPlacement, readPersonalBoard, selectBoardOrder,
  writeBoardPlacement, type BoardPlacement,
} from '@/utils/personalBoardStorage';

interface BoardSnapshot {
  prefix: string;
  placements: ReadonlyMap<number, BoardPlacement>;
  hasPersistenceError: boolean;
}

interface BoardSession extends BoardSnapshot {
  unsaved: Map<number, BoardPlacement>;
}

const emptyPlacements: ReadonlyMap<number, BoardPlacement> = new Map();

export function usePersonalBoard(
  accountId: number | undefined,
  room: Pick<GameRoom, 'id' | 'status'>,
  released: readonly Character[],
  releaseReferences: readonly { id: number }[] = released,
) {
  const prefix = isBoardId(accountId) && isBoardId(room.id) ? personalBoardPrefix(accountId, room.id) : null;
  const sessionRef = useRef<BoardSession | null>(null);
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const releasedIds = useMemo(() => new Set(releaseReferences.map(character => character.id)), [releaseReferences]);

  useLayoutEffect(() => {
    if (prefix === null) return;
    const session: BoardSession = { prefix, placements: emptyPlacements, unsaved: new Map(), hasPersistenceError: false };
    sessionRef.current = session;
    const reconcile = () => {
      reconcileStorage(session);
      setSnapshot({ ...session });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) reconcile();
    };
    reconcile();
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', reconcile);
    return () => {
      sessionRef.current = null;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', reconcile);
    };
  }, [prefix]);

  const current = snapshot?.prefix === prefix ? snapshot : null;
  const placements = current?.placements ?? emptyPlacements;
  const characterOrder = useMemo(() => selectBoardOrder(placements, releasedIds), [placements, releasedIds]);
  const pools = useMemo(() => groupCharacters(released, characterOrder), [released, characterOrder]);
  const cards = useMemo(() => [...pools.unassigned, ...pools.guilty], [pools]);
  const placedIds = useMemo(() => [...characterOrder.unassigned, ...characterOrder.guilty], [characterOrder]);
  const selectableIds = useMemo(() => new Set(placedIds), [placedIds]);

  const changePlacement = (id: number, pool?: CharacterPoolId) => {
    const session = sessionRef.current;
    if (!session || session.prefix !== prefix || room.status !== 'active' || !releasedIds.has(id)) return;
    const saved = readBoardPlacement(session.prefix, id);
    const displayed = session.placements.get(id);
    const existing = session.unsaved.get(id) ?? (saved === null ? displayed : saved);
    if (!pool && existing) {
      if (existing.pool !== displayed?.pool || existing.order !== displayed.order) {
        reconcileStorage(session);
        setSnapshot({ ...session });
      }
      return;
    }
    if (pool && !existing) return;
    let order = Date.now();
    for (const placement of session.placements.values()) {
      order = Math.max(order, Math.min(placement.order + 1, Number.MAX_SAFE_INTEGER));
    }
    const placement = { pool: pool ?? 'unassigned', order };
    const next = new Map(session.placements);
    next.set(id, placement);
    session.placements = next;
    if (writeBoardPlacement(session.prefix, id, placement)) {
      session.unsaved.delete(id);
    } else {
      session.unsaved.set(id, placement);
    }
    session.hasPersistenceError = session.unsaved.size > 0;
    setSnapshot({ ...session });
  };

  return {
    pools,
    cards,
    selectableIds,
    placedIds,
    hasPersistenceError: current?.hasPersistenceError ?? false,
    addSuspect: (id: number) => changePlacement(id),
    moveSuspect: (id: number, pool: CharacterPoolId) => changePlacement(id, pool),
    getGuiltyIds: () => {
      const session = sessionRef.current;
      if (!session || session.prefix !== prefix) return [];
      reconcileStorage(session);
      setSnapshot({ ...session });
      return selectBoardOrder(session.placements, releasedIds).guilty;
    },
  };
}

function reconcileStorage(session: BoardSession) {
  const saved = readPersonalBoard(session.prefix);
  if (saved) {
    for (const [id, placement] of session.unsaved) saved.set(id, placement);
    session.placements = saved;
  }
  session.hasPersistenceError = saved === null || session.unsaved.size > 0;
}
