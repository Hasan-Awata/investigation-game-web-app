import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RoomMediaCache } from '@/services/roomMediaCache';
import { newlyReleasedPhotos, roomMediaSnapshot, type RoomMediaSnapshot } from '@/services/roomMediaSnapshot';
import type { GameRoom } from '@/types';
import { RoomMediaCacheContext } from './RoomMediaCacheContext';

type NetworkConnection = EventTarget & { saveData?: boolean; effectiveType?: string };

export default function RoomMediaCacheProvider({ roomId, token, room, children }: {
  roomId: number;
  token: string | null;
  room?: GameRoom;
  children: ReactNode;
}) {
  const [cache] = useState(() => token ? new RoomMediaCache(roomId, token) : null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Strict Mode reconnects effects in the same commit.
      queueMicrotask(() => {
        if (!mounted.current) cache?.clear();
      });
    };
  }, [cache]);

  useLayoutEffect(() => {
    if (!cache) return;
    const connection = (navigator as Navigator & { connection?: NetworkConnection }).connection;
    const sync = () => cache.setSpeculativePaused(document.hidden || Boolean(connection?.saveData) ||
      connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g');
    sync();
    document.addEventListener('visibilitychange', sync);
    connection?.addEventListener('change', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      connection?.removeEventListener('change', sync);
    };
  }, [cache]);

  const snapshot = useMemo(() => room && roomMediaSnapshot(room), [room]);
  const previous = useRef<RoomMediaSnapshot | undefined>(undefined);
  useLayoutEffect(() => {
    if (!cache || !snapshot || previous.current === snapshot) return;
    const before = previous.current;
    previous.current = snapshot;
    cache.update(snapshot.allowed,
      snapshot.cover !== before?.cover ? snapshot.cover : undefined,
      snapshot.map !== before?.map ? snapshot.map : undefined,
      before && newlyReleasedPhotos(before, snapshot));
  }, [cache, snapshot]);

  return <RoomMediaCacheContext value={cache}>{children}</RoomMediaCacheContext>;
}
