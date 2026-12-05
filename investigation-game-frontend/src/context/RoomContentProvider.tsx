import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RoomContentCache } from '@/services/roomContentCache';
import { RoomContentContext } from './RoomContentContext';

export default function RoomContentProvider({ roomId, stamps, token, children }: {
  roomId: number;
  stamps?: Record<string, string>;
  token: string | null;
  children: ReactNode;
}) {
  const [cache] = useState(() => token && stamps ? new RoomContentCache(roomId, token, stamps) : null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) cache?.clear();
      });
    };
  }, [cache]);

  useLayoutEffect(() => { if (stamps) cache?.sync(stamps); }, [cache, stamps]);

  return <RoomContentContext.Provider value={cache}>{children}</RoomContentContext.Provider>;
}
