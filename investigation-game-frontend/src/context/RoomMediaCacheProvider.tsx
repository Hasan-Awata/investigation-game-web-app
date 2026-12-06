import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { roomRecordKey } from '@/services/roomContentCache';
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
  const content = useContext(RoomContentContext);
  const [cache] = useState(() => token ? new RoomMediaCache(roomId, token, !!content || !!room?.content_stamps) : null);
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

  const briefing = content?.readBriefing();
  const caseId = briefing?.id ?? room?.case_id;
  const mapRecord = caseId && roomRecordKey('campaign', caseId);
  useEffect(() => {
    if (!content || !mapRecord) return;
    const warmMap = () => content.ensure([mapRecord]);
    warmMap();
    return content.subscribe(warmMap);
  }, [content, mapRecord]);

  const previous = useRef<RoomMediaSnapshot | undefined>(undefined);

  useLayoutEffect(() => {
    if (!cache || (!room && !content)) return;
    const sync = () => {
      // Read the mutable content cache inside its subscription, once per commit.
      const snapshot = roomMediaSnapshot(content ? { id: roomId, game_case: content.readBriefing() } : (room ?? { id: roomId }), content ? {
        mapUrl: caseId ? content.read('campaign', caseId)?.map_url : undefined,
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
  }, [cache, caseId, content, room, roomId]);

  return <RoomMediaCacheContext value={cache}>{children}</RoomMediaCacheContext>;
}
