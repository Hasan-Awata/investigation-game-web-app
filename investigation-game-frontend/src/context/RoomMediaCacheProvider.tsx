import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RoomMediaCache } from '@/services/roomMediaCache';
import { newlyReleasedPhotos, roomMediaSnapshot, type RoomMediaSnapshot } from '@/services/roomMediaSnapshot';
import type { GameRoom } from '@/types';
import { RoomContentContext } from './RoomContentContext';
import { RoomMediaCacheContext } from './RoomMediaCacheContext';

type NetworkConnection = EventTarget & { saveData?: boolean; effectiveType?: string };

export default function RoomMediaCacheProvider({ roomId, token, room, children }: {
  roomId: number;
  token: string | null;
  room?: GameRoom;
  children: ReactNode;
}) {
  const [cache] = useState(() => token ? new RoomMediaCache(roomId, token, !!room?.content_stamps) : null);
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

  const content = useContext(RoomContentContext);
  const previous = useRef<RoomMediaSnapshot | undefined>(undefined);

  useLayoutEffect(() => {
    if (!cache || !room) return;
    const sync = () => {
      // Read the mutable content cache inside its subscription, once per commit.
      const snapshot = roomMediaSnapshot(room, content ? {
        mapUrl: content.read('campaign', room.case_id)?.map_url,
        levels: content.all('level'),
        questions: content.all('question'),
        evidence: content.all('evidence'),
        characters: content.all('character'),
      } : undefined);
      const before = previous.current;
      previous.current = snapshot;
      cache.update(snapshot.allowed,
        snapshot.cover !== before?.cover ? snapshot.cover : undefined,
        snapshot.map !== before?.map ? snapshot.map : undefined,
        before && newlyReleasedPhotos(before, snapshot));
    };

    sync();
    return content?.subscribe(sync);
  }, [cache, content, room]);

  return <RoomMediaCacheContext value={cache}>{children}</RoomMediaCacheContext>;
}
