import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { RoomMediaCache } from './roomMediaCache';
import { getToken } from './request';
import { roomImageKey } from './caseMediaEndpoint';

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
  cache.setImageDimensions(endpoint(2), 'blob:photo-2', { width: 720, height: 960 });
  for (const unsubscribe of release.slice(0, 64)) unsubscribe();
  cache.subscribe(endpoint(1), vi.fn())();
  release[64]();
  expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:photo-2');
  expect(cache.getSnapshot(endpoint(2)).pending).toBe(true);
  expect(cache.getSnapshot(endpoint(2)).dimensions).toBeUndefined();
  cache.subscribe(endpoint(2), vi.fn());
  const replacement = await waitForPhoto(2);
  cache.setImageDimensions(endpoint(2), 'blob:photo-2', { width: 250, height: 250 });
  expect(cache.getSnapshot(endpoint(2))).toEqual({ url: replacement, pending: false });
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

function holdDownloads() {
  const started: { endpoint: string; signal?: AbortSignal | null; finish: (response: Response) => void }[] = [];
  fetchMedia.mockImplementation((url, options) => new Promise(resolve => {
    started.push({ endpoint: String(url).slice(String(url).indexOf('/case-media/')), signal: options?.signal, finish: resolve });
  }));
  return started;
}

it('keeps four slots, starts the cover before the map, and gives queued viewers priority', async () => {
  const downloads = holdDownloads();
  const [cover, map, first, second, third, fourth, fifth, speculative] = Array.from({ length: 8 }, (_, index) => endpoint(index + 1));
  const allowed = new Set([cover, map, first, second, third, fourth, fifth, speculative]);
  cache.update(allowed, cover);
  for (const viewer of [first, second, third]) cache.subscribe(viewer, vi.fn());
  cache.update(allowed, undefined, map, [speculative]);
  cache.subscribe(fourth, vi.fn());
  cache.subscribe(fifth, vi.fn());
  expect(downloads.map(item => item.endpoint)).toEqual([cover, first, second, third]);

  downloads[0].finish(photo());
  await waitFor(() => expect(downloads[4]?.endpoint).toBe(fourth));
  downloads[1].finish(photo());
  await waitFor(() => expect(downloads[5]?.endpoint).toBe(fifth));
  downloads[2].finish(photo());
  await waitFor(() => expect(downloads[6]?.endpoint).toBe(map));
  downloads[3].finish(photo());
  await waitFor(() => expect(downloads[7]?.endpoint).toBe(speculative));
});

it('bounds each unlock update, deduplicates waiting requests, and starts only one speculative download', async () => {
  const downloads = holdDownloads();
  const allowed = new Set(Array.from({ length: 9 }, (_, index) => endpoint(index + 1)));
  cache.update(allowed, undefined, undefined, [endpoint(1), endpoint(2), endpoint(9)]);
  cache.update(allowed, undefined, undefined, [endpoint(2), endpoint(3), endpoint(4)]);
  cache.update(allowed, undefined, undefined, [endpoint(4), endpoint(5), endpoint(6)]);
  cache.update(allowed, undefined, undefined, [endpoint(7), endpoint(8)]);
  expect(downloads.map(item => item.endpoint)).toEqual([endpoint(1)]);
  for (let index = 0; index < 5; index++) {
    const request = downloads[index];
    expect(request.endpoint).toBe(endpoint(index + 1));
    request.finish(photo());
    await waitFor(() => expect(cache.getSnapshot(request.endpoint).pending).toBe(false));
    expect(downloads).toHaveLength(Math.min(index + 2, 5));
  }
});

it('preempts an unobserved prefetch for a viewer and promotes a viewer of an in-flight photo without duplication', async () => {
  const downloads = holdDownloads();
  const allowed = new Set(Array.from({ length: 7 }, (_, index) => endpoint(index + 1)));
  cache.update(allowed, undefined, undefined, [endpoint(1), endpoint(2)]);
  for (let id = 4; id < 8; id++) cache.subscribe(endpoint(id), vi.fn());
  expect(downloads[0].signal?.aborted).toBe(true);
  expect(downloads.map(item => item.endpoint)).toEqual([endpoint(1), endpoint(4), endpoint(5), endpoint(6)]);
  downloads[0].finish(photo());
  await waitFor(() => expect(downloads[4]?.endpoint).toBe(endpoint(7)));
  expect(createUrl).not.toHaveBeenCalled();

  downloads[1].finish(photo());
  await waitFor(() => expect(downloads[5]?.endpoint).toBe(endpoint(1)));
  cache.subscribe(endpoint(1), vi.fn());
  cache.setSpeculativePaused(true);
  expect(downloads[5].signal?.aborted).toBe(false);
  expect(downloads).toHaveLength(6);
  downloads[5].finish(photo());
  expect(await waitForPhoto(1)).toMatch(/^blob:/);
});

it('revokes withdrawn URLs, aborts replaced requests, and ignores stale denied responses', async () => {
  const downloads = holdDownloads();
  const allowed = new Set([endpoint(1), endpoint(2)]);
  cache.update(allowed, endpoint(1), endpoint(2));
  downloads[0].finish(photo());
  const loaded = await waitForPhoto(1);
  const oldMap = downloads[1];
  cache.update(new Set([endpoint(3)]), undefined, endpoint(3));
  expect(revokeUrl).toHaveBeenCalledExactlyOnceWith(loaded);
  expect(oldMap.signal?.aborted).toBe(true);
  expect(cache.getSnapshot(endpoint(2))).toEqual({ url: '', pending: false });
  oldMap.finish(new Response(null, { status: 401 }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(getToken()).toBe('test-session');
  expect(createUrl).toHaveBeenCalledOnce();
  downloads[2].finish(photo());
  await waitForPhoto(3);
});

it('rejects a wrong MIME type and leaves the viewer able to retry', async () => {
  fetchMedia.mockResolvedValueOnce(new Response('recording', { headers: { 'Content-Type': 'audio/ogg' } }));
  cache.subscribe(endpoint(1), vi.fn());
  await waitFor(() => expect(cache.getSnapshot(endpoint(1))).toEqual({ url: '', pending: false }));
  expect(createUrl).not.toHaveBeenCalled();
  cache.subscribe(endpoint(1), vi.fn());
  await waitForPhoto(1);
  expect(fetchMedia).toHaveBeenCalledTimes(2);
});

it('loads legacy browser images through the same scheduler without sending a bearer token', async () => {
  const nativeImages: { src: string; onload?: () => void; onerror?: () => void }[] = [];
  vi.stubGlobal('Image', class {
    src = '';
    onload?: () => void;
    onerror?: () => void;
    constructor() { nativeImages.push(this); }
    removeAttribute() { this.src = ''; }
  });
  const url = '/assets/cover.jpg';
  const cover = roomImageKey(url, 7)!;
  const map = roomImageKey('https://assets.example.test/map.png', 7)!;
  cache.update(new Set([cover, map]), cover, map);
  cache.subscribe(cover, vi.fn());
  expect(nativeImages.map(image => image.src)).toEqual([url, 'https://assets.example.test/map.png']);
  nativeImages[0].onload?.();
  await waitFor(() => expect(cache.getSnapshot(cover)).toEqual({ url, pending: false }));
  expect(fetchMedia).not.toHaveBeenCalled();
  cache.clear();
  expect(nativeImages[1].src).toBe('');
  expect(revokeUrl).not.toHaveBeenCalled();
});

it('keeps mounted viewers waiting for their deferred media allowance', async () => {
  const map = endpoint(1);
  const image = endpoint(2);
  const onMap = vi.fn(() => cache.getSnapshot(map));
  const onImage = vi.fn(() => cache.getSnapshot(image));
  cache.update(new Set());
  cache.subscribe(map, onMap);
  cache.subscribe(image, onImage);

  // The new content and the media allowlist commit separately.
  cache.update(new Set());
  expect(fetchMedia).not.toHaveBeenCalled();
  cache.update(new Set([map, image]));

  await waitForPhoto(1);
  await waitForPhoto(2);
  expect(onMap.mock.results.map(result => result.value)).toContainEqual({ url: '', pending: true });
  expect(onImage.mock.results.at(-1)?.value).toEqual({ url: 'blob:photo-2', pending: false });
  expect(fetchMedia).toHaveBeenCalledTimes(2);
});

it('resumes a mounted viewer after an in-flight asset is withdrawn and released again', async () => {
  const downloads = holdDownloads();
  const image = endpoint(1);
  cache.update(new Set([image]));
  const onImage = vi.fn(() => cache.getSnapshot(image));
  cache.subscribe(image, onImage);

  cache.update(new Set());
  expect(downloads[0].signal?.aborted).toBe(true);
  expect(onImage.mock.results.at(-1)?.value).toEqual({ url: '', pending: false });
  cache.update(new Set([image]));
  expect(onImage.mock.results.at(-1)?.value).toEqual({ url: '', pending: true });
  downloads[0].finish(photo());
  await waitFor(() => expect(downloads).toHaveLength(2));
  expect(createUrl).not.toHaveBeenCalled();

  downloads[1].finish(photo());
  await waitForPhoto(1);
  expect(onImage.mock.results.at(-1)?.value).toEqual({ url: 'blob:photo-1', pending: false });
});
