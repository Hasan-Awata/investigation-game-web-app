import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocEvidence } from '@/types/evidence';
import { documentSnapshotKey, DocumentSnapshots } from './documentSnapshots';

const preview = new Blob(['preview'], { type: 'image/png' });
const evidence = { id: 1, updated_at: 'revision-one' } as DocEvidence;
const key = documentSnapshotKey(evidence, 'en');

describe('room document snapshots', () => {
  const createUrl = vi.fn(() => 'blob:preview');
  const revokeUrl = vi.fn();
  let cache: DocumentSnapshots;
  let element: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: createUrl,
      revokeObjectURL: revokeUrl,
    }));
    cache = new DocumentSnapshots();
    element = document.createElement('div');
    document.body.append(element);
  });

  afterEach(() => {
    cache.clear();
    element.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('pauses new captures, deduplicates jobs, and reuses an image after the board is shown again', async () => {
    const capture = vi.fn().mockResolvedValue([preview]);
    cache.enqueue(key, element, capture);
    cache.enqueue(key, element, capture);
    await vi.advanceTimersByTimeAsync(100);
    expect(capture).not.toHaveBeenCalled();

    cache.setPaused(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(cache.get(key)).toEqual(['blob:preview']);
    cache.setPaused(true);
    cache.enqueue(key, element, capture);
    cache.setPaused(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(createUrl).toHaveBeenCalledTimes(1);
  });

  it('keeps locale variants separate and revokes older revisions and room-exit URLs', async () => {
    const arabicKey = documentSnapshotKey(evidence, 'ar');
    const revisedKey = documentSnapshotKey({ ...evidence, updated_at: 'revision-two' }, 'en');
    expect(new Set([key, arabicKey, revisedKey]).size).toBe(3);
    cache.setPaused(false);
    cache.enqueue(key, element, async () => [preview]);
    await vi.advanceTimersByTimeAsync(100);
    cache.enqueue(arabicKey, element, async () => [preview]);
    await vi.advanceTimersByTimeAsync(100);
    expect(cache.get(arabicKey)).toEqual(['blob:preview']);
    cache.retain(new Set([revisedKey]));
    expect(cache.get(key)).toBeUndefined();
    expect(cache.get(arabicKey)).toBeUndefined();
    expect(revokeUrl).toHaveBeenCalledTimes(2);
    cache.enqueue(revisedKey, element, async () => [preview]);
    await vi.advanceTimersByTimeAsync(100);
    cache.clear();
    expect(revokeUrl).toHaveBeenCalledTimes(3);
  });

  it('lets scrolling settle before starting a capture', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const capture = vi.fn().mockResolvedValue([preview]);
    cache.setPaused(false);
    cache.enqueue(key, element, capture);
    cache.deferCapture();
    await vi.advanceTimersByTimeAsync(150);
    cache.deferCapture();
    await vi.advanceTimersByTimeAsync(150);
    expect(capture).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('can resume a capture interrupted by hiding the board', async () => {
    const capture = vi.fn<(signal: AbortSignal) => Promise<Blob[]>>()
      .mockImplementationOnce(signal => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }))
      .mockResolvedValueOnce([preview]);
    cache.setPaused(false);
    cache.enqueue(key, element, capture);
    await vi.advanceTimersByTimeAsync(100);
    cache.setPaused(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(cache.get(key)).toBeUndefined();
    expect(capture).toHaveBeenCalledTimes(1);
    cache.setPaused(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(cache.get(key)).toEqual(['blob:preview']);
  });

  it('discards late results for invalidated jobs and stays serial after cancellation', async () => {
    let finish!: (blobs: Blob[]) => void;
    const revisedKey = documentSnapshotKey({ ...evidence, updated_at: 'revision-two' }, 'en');
    const oldCapture = vi.fn<(signal: AbortSignal) => Promise<Blob[]>>(
      () => new Promise(resolve => { finish = resolve; }),
    );
    const newCapture = vi.fn().mockResolvedValue([preview]);
    cache.setPaused(false);
    cache.enqueue(key, element, oldCapture);
    await vi.advanceTimersByTimeAsync(100);
    cache.retain(new Set([revisedKey]));
    expect(oldCapture.mock.calls[0][0].aborted).toBe(true);
    cache.enqueue(revisedKey, element, newCapture);
    expect(newCapture).not.toHaveBeenCalled();
    finish([preview]);
    await vi.advanceTimersByTimeAsync(100);
    expect(cache.get(key)).toBeUndefined();
    expect(cache.get(revisedKey)).toEqual(['blob:preview']);
  });

  it('leaves capture failures uncached and suppresses retries for the same key', async () => {
    const capture = vi.fn().mockRejectedValue(new Error('Unsupported asset'));
    cache.setPaused(false);
    cache.enqueue(key, element, capture);
    await vi.advanceTimersByTimeAsync(100);
    cache.enqueue(key, element, capture);
    await vi.advanceTimersByTimeAsync(100);
    expect(cache.get(key)).toBeUndefined();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(createUrl).not.toHaveBeenCalled();
  });
});
