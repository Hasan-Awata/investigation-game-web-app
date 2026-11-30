import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RoomMediaCache } from '@/services/roomMediaCache';
import { RoomMediaCacheContext } from './RoomMediaCacheContext';

export default function RoomMediaCacheProvider({ roomId, token, children }: {
  roomId: number;
  token: string | null;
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

  return <RoomMediaCacheContext value={cache}>{children}</RoomMediaCacheContext>;
}
