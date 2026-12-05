import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomContentCache, roomRecordKey } from './roomContentCache';

const recordsFor = (url: string) => ({
  records: new URL(url).searchParams.getAll('refs[]').map(reference => {
    const id = Number(reference.split(':')[1]);
    return { kind: 'dossier', id, payload: { id, statement: 'A witness statement.' } };
  }),
});

const stamps = Object.fromEntries(Array.from({ length: 52 }, (_, index) => [`dossier:${index + 1}`, 'original']));

beforeEach(() => localStorage.setItem('auth_token', 'room-content-test'));
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it('shares in-flight work, splits batches at 50, and only fetches missing records on reopen', async () => {
  const fetch = vi.fn(async (url: string) => Response.json(recordsFor(url)));
  vi.stubGlobal('fetch', fetch);
  const cache = new RoomContentCache(1, 'room-content-test', stamps);
  const refs = Array.from({ length: 51 }, (_, index) => roomRecordKey('dossier', index + 1));
  cache.ensure(refs.slice(0, 30));
  cache.ensure(refs);
  await vi.waitFor(() => expect(cache.read('dossier', 51)).toBeDefined());
  expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.getAll('refs[]').length)).toEqual([50, 1]);
  cache.ensure([refs[0], refs[50]]);
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(2);
  cache.ensure([refs[0], roomRecordKey('dossier', 52)]);
  await vi.waitFor(() => expect(cache.read('dossier', 52)).toBeDefined());
  expect(new URL(fetch.mock.calls[2][0]).searchParams.getAll('refs[]')).toEqual(['dossier:52']);
});

it('retries a bad response on demand and ignores a late response from a cleared visit', async () => {
  let complete!: (response: Response) => void;
  let inFlightUrl = '';
  let signal: AbortSignal | undefined;
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ records: [] }))
    .mockImplementationOnce((url: string, options: RequestInit) => {
      inFlightUrl = url;
      signal = options.signal ?? undefined;
      return new Promise<Response>(resolve => { complete = resolve; });
    });
  vi.stubGlobal('fetch', fetch);
  const cache = new RoomContentCache(1, 'room-content-test', stamps);
  const key = roomRecordKey('dossier', 1);
  cache.ensure([key]);
  await vi.waitFor(() => expect(cache.error(key)).toBe(true));
  expect(cache.read('dossier', 1)).toBeUndefined();
  cache.ensure([key], true);
  await vi.waitFor(() => expect(signal).toBeDefined());
  cache.clear();
  expect(signal?.aborted).toBe(true);
  complete(Response.json(recordsFor(inFlightUrl)));
  await Promise.resolve();
  expect(cache.read('dossier', 1)).toBeUndefined();
});

it('invalidates an edited or withdrawn record and keeps the remaining records', async () => {
  const fetch = vi.fn(async (url: string) => Response.json(recordsFor(url)));
  vi.stubGlobal('fetch', fetch);
  const cache = new RoomContentCache(1, 'room-content-test', stamps);
  const keys = [roomRecordKey('dossier', 1), roomRecordKey('dossier', 2), roomRecordKey('dossier', 3)];
  cache.ensure(keys);
  await vi.waitFor(() => expect(cache.read('dossier', 3)).toBeDefined());
  cache.sync({ 'dossier:1': 'edited', 'dossier:2': 'original' });
  expect(cache.read('dossier', 1)).toBeUndefined();
  expect(cache.read('dossier', 2)).toBeDefined();
  expect(cache.read('dossier', 3)).toBeUndefined();
  cache.ensure(keys);
  await vi.waitFor(() => expect(cache.read('dossier', 1)).toBeDefined());
  expect(new URL(fetch.mock.calls[1][0]).searchParams.getAll('refs[]')).toEqual(['dossier:1']);
});
