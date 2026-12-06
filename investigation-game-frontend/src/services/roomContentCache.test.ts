/// <reference types="node" />
import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomContentCache, roomRecordKey } from './roomContentCache';

const recordsFor = (url: string) => ({
  records: new URL(url).searchParams.getAll('refs[]').map(reference => {
    const id = Number(reference.split(':')[1]);
    return { kind: 'dossier', id, payload: { id, statement: 'A witness statement.' } };
  }),
});

const stamp = (id: number, statement = 'A witness statement.') => createHash('sha256')
  .update(JSON.stringify({ id, statement })).digest('hex').slice(0, 16);
const stamps = Object.fromEntries(Array.from({ length: 52 }, (_, index) => [`dossier:${index + 1}`, stamp(index + 1)]));

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  localStorage.setItem('auth_token', 'room-content-test');
});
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
  cache.sync({ 'dossier:1': stamp(1, 'Edited statement.'), 'dossier:2': stamp(2) });
  expect(cache.read('dossier', 1)).toBeUndefined();
  expect(cache.read('dossier', 2)).toBeDefined();
  expect(cache.read('dossier', 3)).toBeUndefined();
  cache.ensure(keys);
  await vi.waitFor(() => expect(cache.error(keys[0])).toBe(true));
  expect(cache.read('dossier', 1)).toBeUndefined();
  fetch.mockResolvedValueOnce(Response.json({ records: [
    { kind: 'dossier', id: 1, payload: { id: 1, statement: 'Edited statement.' } },
  ] }));
  cache.ensure(keys, true);
  await vi.waitFor(() => expect(cache.read('dossier', 1)?.statement).toBe('Edited statement.'));

  expect(new URL(fetch.mock.calls[1][0]).searchParams.getAll('refs[]')).toEqual(['dossier:1']);
});

it('discards a response for a superseded stamp and keeps the remaining record identity', async () => {
  let complete!: (response: Response) => void;
  const fetch = vi.fn<(url: string) => Promise<Response>>()
    .mockImplementationOnce(async url => Response.json(recordsFor(url)))
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(Response.json({ records: [
      { kind: 'dossier', id: 2, payload: { id: 2, statement: 'Edited statement.' } },
    ] }));
  vi.stubGlobal('fetch', fetch);
  const cache = new RoomContentCache(1, 'room-content-test', stamps);
  const first = roomRecordKey('dossier', 1);
  const second = roomRecordKey('dossier', 2);
  cache.ensure([first]);
  await vi.waitFor(() => expect(cache.read('dossier', 1)).toBeDefined());
  const original = cache.read('dossier', 1);
  cache.ensure([second]);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  cache.sync({ ...stamps, [second]: stamp(2, 'Edited statement.') });
  complete(Response.json(recordsFor(fetch.mock.calls[1][0])));
  await vi.waitFor(() => {
    cache.ensure([second]);
    expect(cache.read('dossier', 2)?.statement).toBe('Edited statement.');
  });
  expect(cache.read('dossier', 1)).toBe(original);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('verifies the JSON bytes used by Laravel, including escaped characters inside payloads', async () => {
  const payload = '{"id":1,"statement":"\\u0645\\u0644\\u0641 \\/ { \\"payload\\": {} }"}';
  const stamp = createHash('sha256').update(payload).digest('hex').slice(0, 16);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    '{"records":[{"kind":"dossier","id":1,"payload":' + payload + '}]}',
  )));
  const cache = new RoomContentCache(1, 'room-content-test', { 'dossier:1': stamp });
  cache.ensure([roomRecordKey('dossier', 1)]);
  await vi.waitFor(() => expect(cache.read('dossier', 1)?.statement).toBe('ملف / { "payload": {} }'));
});
