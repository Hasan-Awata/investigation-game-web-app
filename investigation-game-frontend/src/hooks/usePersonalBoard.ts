import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  unsaved: Map<number, BoardPlacement | null>;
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
  const unseenIds = useMemo(() => new Set(placedIds.filter(id => placements.get(id)?.unseen)), [placedIds, placements]);

  const updatePlacement = useCallback((session: BoardSession, id: number, placement: BoardPlacement | null) => {
    const next = new Map(session.placements);
    if (placement) next.set(id, placement);
    else next.delete(id);
    session.placements = next;
    if (writeBoardPlacement(session.prefix, id, placement)) {
      session.unsaved.delete(id);
    } else {
      session.unsaved.set(id, placement);
    }
    session.hasPersistenceError = session.unsaved.size > 0;
    setSnapshot({ ...session });
  }, []);

  const markSeen = useCallback((id: number) => {
    const session = sessionRef.current;
    if (!session || session.prefix !== prefix || !releasedIds.has(id) || !session.placements.get(id)?.unseen) return;
    const unsaved = session.unsaved.get(id);
    const saved = readBoardPlacement(session.prefix, id);
    const placement = unsaved === undefined ? (saved === null ? session.placements.get(id) : saved) : unsaved;
    if (!placement?.unseen) {
      reconcileStorage(session);
      setSnapshot({ ...session });
      return;
    }
    updatePlacement(session, id, { pool: placement.pool, order: placement.order });
  }, [prefix, releasedIds, updatePlacement]);

  const changePlacement = (id: number, pool?: CharacterPoolId | null) => {
    const session = sessionRef.current;
    if (!session || session.prefix !== prefix || room.status !== 'active' || !releasedIds.has(id)) return false;
    const saved = readBoardPlacement(session.prefix, id);
    const displayed = session.placements.get(id);
    const unsaved = session.unsaved.get(id);
    const existing = unsaved === undefined ? (saved === null ? displayed : saved) : unsaved;
    if (pool === undefined && existing) {
      if (existing.pool !== displayed?.pool || existing.order !== displayed.order || existing.unseen !== displayed.unseen) {
        reconcileStorage(session);
        setSnapshot({ ...session });
      }
      return false;
    }
    if (pool && !existing) return false;
    let placement: BoardPlacement | null = null;
    if (pool !== null) {
      let order = Date.now();
      for (const previous of session.placements.values()) {
        order = Math.max(order, Math.min(previous.order + 1, Number.MAX_SAFE_INTEGER));
      }
      placement = { pool: pool ?? 'unassigned', order };
      if (pool === undefined || existing?.unseen) placement.unseen = true;
    }
    updatePlacement(session, id, placement);
    return true;
  };

  return {
    pools,
    cards,
    selectableIds,
    placedIds,
    unseenIds,
    markSeen,
    hasPersistenceError: current?.hasPersistenceError ?? false,
    addSuspect: (id: number) => changePlacement(id),
    removeSuspect: (id: number) => changePlacement(id, null),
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
    for (const [id, placement] of session.unsaved) {
      if (placement) saved.set(id, placement);
      else saved.delete(id);
    }
    session.placements = saved;
  }
  session.hasPersistenceError = saved === null || session.unsaved.size > 0;
}
