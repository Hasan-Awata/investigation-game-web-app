import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { roomRecordKey, type RoomContentCache } from '@/services/roomContentCache';
import type { RoomRecordKind, RoomRecordPayload } from '@/services/roomContract';

export const RoomContentContext = createContext<RoomContentCache | null>(null);
const noopSubscribe = () => () => {};
const missingBriefing = () => undefined;

export function useRoomBriefing() {
  const cache = useContext(RoomContentContext);
  return useSyncExternalStore(cache?.subscribe ?? noopSubscribe, cache?.readBriefing ?? missingBriefing);
}

export function useRoomRecords<K extends RoomRecordKind>(kind: K, ids: readonly number[], enabled = true) {
  const cache = useContext(RoomContentContext);
  const idList = ids.join(',');
  const requested = useMemo(() => idList ? idList.split(',').map(Number) : [], [idList]);
  const keys = useMemo(() => requested.map(id => roomRecordKey(kind, id)), [kind, requested]);

  const snapshot = useMemo(() => recordSelectionSnapshot(cache, kind, requested, keys, enabled),
    [cache, enabled, keys, kind, requested]);
  const result = useSyncExternalStore(cache?.subscribe ?? noopSubscribe, snapshot);

  useEffect(() => {
    if (!enabled || !cache) return;
    const ensure = () => cache.ensure(keys);
    ensure();
    return cache.subscribe(ensure);
  }, [cache, enabled, keys]);

  return result;
}

function recordSelectionSnapshot<K extends RoomRecordKind>(
  cache: RoomContentCache | null, kind: K, requested: number[], keys: ReturnType<typeof roomRecordKey>[], enabled: boolean,
) {
  let current: { records: RoomRecordPayload<K>[]; error: boolean; pending: boolean; retry: () => void } | undefined;
  const retry = () => cache?.ensure(keys, true);
  return () => {
    const records = requested.flatMap(id => {
      const record = cache?.read(kind, id);
      return record ? [record] : [];
    });
    const error = enabled && keys.some(key => cache?.error(key) === true);
    const pending = !!cache && enabled && !error && records.length < requested.length;
    if (!current || current.pending !== pending || current.error !== error ||
      records.length !== current.records.length || records.some((record, i) => record !== current?.records[i])) {
      current = { records, error, pending, retry };
    }
    return current;
  };
}
