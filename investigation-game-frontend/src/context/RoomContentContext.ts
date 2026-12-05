import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { roomRecordKey, type RoomContentCache } from '@/services/roomContentCache';
import type { RoomRecordKind } from '@/services/roomContract';

export const RoomContentContext = createContext<RoomContentCache | null>(null);
const noopSubscribe = () => () => {};
const zero = () => 0;

export function useRoomContentCache() {
  const cache = useContext(RoomContentContext);
  const revision = useSyncExternalStore(cache?.subscribe ?? noopSubscribe, cache?.snapshot ?? zero);
  return { cache, revision };
}

export function useRoomRecords<K extends RoomRecordKind>(kind: K, ids: readonly number[], enabled = true) {
  const { cache, revision } = useRoomContentCache();
  const idList = ids.join(',');
  const requested = useMemo(() => idList ? idList.split(',').map(Number) : [], [idList]);
  const keys = useMemo(() => requested.map(id => roomRecordKey(kind, id)), [kind, requested]);

  useEffect(() => {
    if (enabled) cache?.ensure(keys);
  }, [cache, enabled, keys, revision]);

  return useMemo(() => {
    // The revision is read through useSyncExternalStore so each render observes a committed batch.
    const records = requested.flatMap(id => {
      const record = revision ? cache?.read(kind, id) : undefined;
      return record ? [record] : [];
    });
    const error = enabled && keys.some(key => cache?.error(key) === true);
    return {
      records,
      error,
      pending: !!cache && enabled && !error && records.length < requested.length,
      retry: () => cache?.ensure(keys, true),
    };
  }, [cache, enabled, keys, kind, requested, revision]);
}
