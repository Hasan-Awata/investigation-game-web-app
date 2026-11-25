import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as api from '@/services/adminApi';

export function useAdminCases() {
  const query = useInfiniteQuery({
    queryKey: ['adminCases'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api.fetchAdminCases(pageParam, signal),
    getNextPageParam: page => page.next_cursor,
    gcTime: 0,
  });
  return {
    ...query,
    data: query.data ? [...new Map(query.data.pages.flatMap(page => page.rows).map(row => [row.id, row])).values()] : undefined,
  };
}

type PageReader<T> = (cursor: string | null, signal: AbortSignal) => Promise<{ rows: T[]; next_cursor: string | null }>;

export function useAdminRows<T extends { id: number }>(name: string, parent: string, read: PageReader<T>, enabled = true) {
  return useQuery({
    queryKey: ['adminAuthoring', name, parent],
    enabled: Boolean(parent) && enabled,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const rows = new Map<number, T>();
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const page = await read(cursor, signal);
        for (const row of page.rows) rows.set(row.id, row);
        cursor = page.next_cursor;
        if (cursor !== null) {
          if (seen.has(cursor)) throw new Error('The server returned an invalid response.');
          seen.add(cursor);
        }
      } while (cursor !== null);
      return [...rows.values()];
    },
  });
}
