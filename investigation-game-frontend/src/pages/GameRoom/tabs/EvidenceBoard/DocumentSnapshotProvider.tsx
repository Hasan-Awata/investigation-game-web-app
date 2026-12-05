import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DocumentSnapshots, DocumentSnapshotsContext } from './documentSnapshots';

export default function DocumentSnapshotProvider({ children }: { children: ReactNode }) {
  const [cache] = useState(() => new DocumentSnapshots());
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) cache.clear();
      });
    };
  }, [cache]);
  return <DocumentSnapshotsContext value={cache}>{children}</DocumentSnapshotsContext>;
}
