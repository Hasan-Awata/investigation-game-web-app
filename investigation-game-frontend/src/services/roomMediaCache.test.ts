import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { RoomMediaCache } from './roomMediaCache';

const endpoint = (evidence: number) => `/case-media/1/${'a'.repeat(64)}.png?room=7&evidence=${evidence}`;
const audioEndpoint = (extension: string) => `/case-media/1/${'b'.repeat(64)}.${extension}?room=7`;
const photo = () => new Response('photo', { headers: { 'Content-Type': 'image/png' } });
const fetchMedia = vi.fn<typeof fetch>();
const createUrl = vi.fn();
const revokeUrl = vi.fn();
let cache: RoomMediaCache;

beforeEach(() => {
  localStorage.setItem('auth_token', 'test-session');
  fetchMedia.mockReset().mockImplementation(async () => photo());
  let nextUrl = 0;
  createUrl.mockReset().mockImplementation(() => `blob:photo-${++nextUrl}`);
  revokeUrl.mockReset();
  vi.stubGlobal('fetch', fetchMedia);
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl;
    static override revokeObjectURL = revokeUrl;
  });
  cache = new RoomMediaCache(7, 'test-session');
});

afterEach(() => {
  cache.clear();
  vi.unstubAllGlobals();
  localStorage.removeItem('auth_token');
});

async function waitForPhoto(evidence: number) {
  await waitFor(() => expect(cache.getSnapshot(endpoint(evidence)).url).toMatch(/^blob:/));
  return cache.getSnapshot(endpoint(evidence)).url;
}

it('shares concurrent loads, retains the released URL, and keeps evidence scopes distinct', async () => {
  const thumbnail = cache.subscribe(endpoint(1), vi.fn());
  const viewer = cache.subscribe(endpoint(1), vi.fn());
  expect(fetchMedia).toHaveBeenCalledOnce();
  expect(cache.getSnapshot(endpoint(1))).toEqual({ url: '', pending: true });
  const first = await waitForPhoto(1);
  expect(createUrl).toHaveBeenCalledOnce();
  thumbnail();
  viewer();
  const revisit = cache.subscribe(endpoint(1), vi.fn());
  expect(cache.getSnapshot(endpoint(1)).url).toBe(first);
  expect(fetchMedia).toHaveBeenCalledOnce();
  cache.subscribe(endpoint(2), vi.fn());
  expect(await waitForPhoto(2)).not.toBe(first);
  expect(fetchMedia.mock.calls.map(([url]) => String(url).split('?')[1]))
    .toEqual(['room=7&evidence=1', 'room=7&evidence=2']);
  revisit();
});

it('retries a failed download on a later subscription, including while the thumbnail is mounted', async () => {
  fetchMedia.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
  const thumbnail = vi.fn();
  cache.subscribe(endpoint(1), thumbnail);
  await waitFor(() => expect(cache.getSnapshot(endpoint(1))).toEqual({ url: '', pending: false }));
  cache.subscribe(endpoint(1), vi.fn());
  expect(cache.getSnapshot(endpoint(1)).pending).toBe(true);
  await waitForPhoto(1);
  expect(thumbnail).toHaveBeenCalledTimes(3);
  expect(fetchMedia).toHaveBeenCalledTimes(2);
});

it('evicts the least recently used idle image at the count limit and keeps active images', async () => {
  const release = Array.from({ length: 66 }, (_, index) => cache.subscribe(endpoint(index + 1), vi.fn()));
  await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(66));
  for (const unsubscribe of release.slice(0, 64)) unsubscribe();
  cache.subscribe(endpoint(1), vi.fn())();
  release[64]();
  expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:photo-2');
  expect(cache.getSnapshot(endpoint(2)).pending).toBe(true);
  expect(cache.getSnapshot(endpoint(1)).url).toBe('blob:photo-1');
  expect(cache.getSnapshot(endpoint(66)).url).toBe('blob:photo-66');
});

it('shares its byte budget across media and releases oversized entries without evicting smaller ones', async () => {
  function largeMedia(size: number, type: string) {
    const blob = new Blob(['media'], { type });
    Object.defineProperty(blob, 'size', { value: size });
    return { ok: true, blob: async () => blob } as Response;
  }
  fetchMedia.mockResolvedValueOnce(largeMedia(33 * 1024 * 1024, 'image/png'))
    .mockResolvedValueOnce(largeMedia(32 * 1024 * 1024, 'audio/ogg'))
    .mockResolvedValueOnce(largeMedia(65 * 1024 * 1024, 'audio/wav'))
    .mockResolvedValueOnce(largeMedia(65 * 1024 * 1024, 'audio/mpeg'));
  const first = cache.subscribe(endpoint(1), vi.fn());
  const second = cache.subscribe(audioEndpoint('ogg'), vi.fn());
  const oversized = cache.subscribe(audioEndpoint('wav'), vi.fn());
  await waitFor(() => expect(cache.getSnapshot(audioEndpoint('wav')).url).toBe('blob:photo-3'));
  first();
  second();
  expect(revokeUrl.mock.calls).toEqual([['blob:photo-1']]);
  oversized();
  cache.subscribe(audioEndpoint('mp3'), vi.fn())();
  const signal = fetchMedia.mock.calls[3][1]?.signal;
  await waitFor(() => expect(signal?.aborted).toBe(true));
  expect(createUrl).toHaveBeenCalledTimes(3);
  expect(revokeUrl.mock.calls).toEqual([['blob:photo-1'], ['blob:photo-3']]);
  expect(cache.getSnapshot(audioEndpoint('ogg')).url).toBe('blob:photo-2');
});

it('clears active and idle URLs, aborts pending requests, and ignores late results', async () => {
  let resolveLate!: (response: Response) => void;
  fetchMedia.mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }));
  cache.subscribe(audioEndpoint('ogg'), vi.fn());
  cache.subscribe(endpoint(2), vi.fn());
  const idle = cache.subscribe(endpoint(3), vi.fn());
  await waitForPhoto(3);
  idle();
  cache.clear();
  expect(fetchMedia.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(revokeUrl.mock.calls).toEqual([['blob:photo-1'], ['blob:photo-2']]);
  resolveLate(photo());
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(createUrl).toHaveBeenCalledTimes(2);
  expect(cache.getSnapshot(audioEndpoint('ogg'))).toEqual({ url: '', pending: false });
  cache.subscribe(audioEndpoint('ogg'), vi.fn());
  expect(fetchMedia).toHaveBeenCalledTimes(3);
});
