import { getToken, requestBlob } from './request';
import { browserImageSource, isImageEndpoint } from './caseMediaEndpoint';

const MAX_IDLE_ENTRIES = 64;
const MAX_IDLE_BYTES = 64 * 1024 * 1024;
const MAX_DOWNLOADS = 4;
const MAX_WAITING_SPECULATIVE = 4;

const isAudioType = (type: string) => /^audio\/(?:mpeg|ogg|wav)$/.test(type);
const isImageType = (type: string) => /^image\/(?:jpeg|png|webp)$/.test(type);
const pending = { url: '', pending: true };
const unavailable = { url: '', pending: false };

type Prefetch = 'cover' | 'map' | 'speculative';
export type ImageDimensions = { width: number; height: number };
export type RoomMediaState = { url: string; pending: boolean; dimensions?: ImageDimensions };
interface Entry {
  controller?: AbortController;
  prefetch?: Prefetch;
  listeners: Set<() => void>;
  snapshot: RoomMediaState;
  bytes: number;
}

function loadBrowserImage(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const image = new Image();
    const finish = (loaded: boolean) => {
      signal.removeEventListener('abort', abort);
      image.onload = null;
      image.onerror = null;
      resolve(loaded);
    };
    const abort = () => {
      finish(false);
      image.removeAttribute('src');
    };
    signal.addEventListener('abort', abort, { once: true });
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

export class RoomMediaCache {
  readonly roomId: number;
  private readonly token: string;
  private readonly retainForVisit: boolean;
  private readonly entries = new Map<string, Entry>();
  private readonly idle = new Map<string, Entry>();
  private readonly active = new Set<Entry>();
  private allowed?: ReadonlySet<string>;
  private idleBytes = 0;
  private cleared = false;
  private speculativePaused = false;

  constructor(roomId: number, token: string, retainForVisit = false) {
    this.roomId = roomId;
    this.token = token;
    this.retainForVisit = retainForVisit;
  }

  private key(endpoint: string) {
    return this.retainForVisit && endpoint.startsWith('/case-media/')
      ? endpoint.replace(/&evidence=\d+$/, '') : endpoint;
  }

  private accepts(endpoint: string) {
    return !this.cleared && this.token === getToken() && (!this.allowed || this.allowed.has(endpoint));
  }

  getSnapshot(endpoint: string): RoomMediaState {
    endpoint = this.key(endpoint);
    if (!this.accepts(endpoint)) return unavailable;
    return this.entries.get(endpoint)?.snapshot ?? pending;
  }

  setImageDimensions(endpoint: string, url: string, dimensions?: ImageDimensions) {
    endpoint = this.key(endpoint);
    if (!url || !this.accepts(endpoint)) return;
    const entry = this.entries.get(endpoint);
    if (!entry || entry.snapshot.url !== url) return;
    if (dimensions && !(dimensions.width > 0 && dimensions.height > 0)) return;
    const current = entry.snapshot.dimensions;
    if (current?.width === dimensions?.width && current?.height === dimensions?.height) return;
    entry.snapshot = { ...entry.snapshot, dimensions };
    entry.listeners.forEach(notify => notify());
  }

  subscribe(endpoint: string, listener: () => void) {
    endpoint = this.key(endpoint);
    if (this.cleared || this.token !== getToken()) return () => {};
    const entry = this.entries.get(endpoint) ?? this.add(endpoint);
    const retry = entry.snapshot === unavailable;
    if (retry) {
      entry.snapshot = pending;
      entry.listeners.forEach(notify => notify());
    }
    if (this.idle.delete(endpoint)) this.idleBytes -= entry.bytes;
    entry.listeners.add(listener);
    if (entry.prefetch === 'speculative') entry.prefetch = undefined;
    this.drain();

    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size || this.entries.get(endpoint) !== entry) return;
      if (entry.snapshot === pending && !entry.controller && !entry.prefetch) {
        this.remove(endpoint, entry);
      } else if (entry.snapshot !== pending) {
        this.retainIdle(endpoint, entry);
      }
    };
  }

  update(allowed: ReadonlySet<string>, cover?: string, map?: string, released: Iterable<string> = []) {
    const previous = this.allowed;
    this.allowed = new Set([...allowed].map(endpoint => this.key(endpoint)));
    for (const [endpoint, entry] of this.entries) {
      const wasAllowed = !previous || previous.has(endpoint);
      const isAllowed = this.allowed.has(endpoint);
      if (!isAllowed) {
        const retain = this.retainForVisit && !!entry.snapshot.url;
        if (!entry.listeners.size) {
          if (!retain) this.remove(endpoint, entry);
          continue;
        }

        // A viewer can subscribe before its deferred record reaches the allowlist.
        // Keep the subscription while preventing any unauthorized download or display.
        entry.prefetch = undefined;
        entry.controller?.abort();
        if (!retain) {
          this.revokeUrl(endpoint, entry);
          entry.snapshot = pending;
          entry.bytes = 0;
        }
      }
      if (wasAllowed !== isAllowed) entry.listeners.forEach(notify => notify());
    }
    if (cover) this.prefetch(cover, 'cover');
    if (map) this.prefetch(map, 'map');
    this.drain();

    let accepted = 0;
    for (const endpoint of released) {
      if (accepted === 2 || this.waitingSpeculative() >= MAX_WAITING_SPECULATIVE) break;
      if (this.prefetch(endpoint, 'speculative')) {
        accepted++;
        this.drain();
      }
    }
  }

  setSpeculativePaused(paused: boolean) {
    this.speculativePaused = paused;
    if (paused) this.interruptSpeculative();
    this.drain();
  }

  clear() {
    this.cleared = true;
    for (const [endpoint, entry] of this.entries) this.remove(endpoint, entry);
  }

  private add(endpoint: string, prefetch?: Prefetch) {
    const entry: Entry = { prefetch, listeners: new Set(), snapshot: pending, bytes: 0 };
    this.entries.set(endpoint, entry);
    return entry;
  }

  private prefetch(endpoint: string, priority: Prefetch) {
    endpoint = this.key(endpoint);
    if (!this.accepts(endpoint)) return false;
    const existing = this.entries.get(endpoint);
    if (existing) {
      if (existing.snapshot === pending && (priority === 'cover' ||
        (priority === 'map' && existing.prefetch !== 'cover'))) existing.prefetch = priority;
      return false;
    }
    this.add(endpoint, priority);
    return true;
  }

  private waitingSpeculative() {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.prefetch === 'speculative' && !entry.listeners.size && entry.snapshot === pending
        && (!entry.controller || entry.controller.signal.aborted)) count++;
    }
    return count;
  }

  private interruptSpeculative() {
    for (const [endpoint, entry] of this.entries) {
      if (entry.prefetch !== 'speculative' || entry.listeners.size || !entry.controller || entry.controller.signal.aborted) continue;
      if (this.waitingSpeculative() >= MAX_WAITING_SPECULATIVE) this.remove(endpoint, entry);
      else entry.controller.abort();
      return;
    }
  }

  private drain() {
    if (this.cleared || this.token !== getToken()) return;
    if (this.active.size === MAX_DOWNLOADS && [...this.entries].some(([endpoint, entry]) =>
      this.accepts(endpoint) && entry.snapshot === pending && !entry.controller && (entry.listeners.size || entry.prefetch === 'cover'))) {
      this.interruptSpeculative();
      return;
    }
    let speculativeActive = [...this.active].some(entry => entry.prefetch === 'speculative' && !entry.listeners.size);
    while (this.active.size < MAX_DOWNLOADS) {
      const priorities = [
        (entry: Entry) => entry.prefetch === 'cover',
        (entry: Entry) => entry.listeners.size > 0,
        (entry: Entry) => entry.prefetch === 'map',
        (entry: Entry) => !this.speculativePaused && !speculativeActive && entry.prefetch === 'speculative',
      ];
      const queued = [...this.entries].filter(([endpoint, entry]) => this.accepts(endpoint) && entry.snapshot === pending && !entry.controller);
      let next: [string, Entry] | undefined;
      for (const matches of priorities) {
        next = queued.find(([, entry]) => matches(entry));
        if (next) break;
      }
      if (!next) return;
      const [endpoint, entry] = next;
      if (entry.prefetch === 'speculative' && !entry.listeners.size) speculativeActive = true;
      // A viewer that takes over an in-flight prefetch owns that download.
      if (entry.listeners.size) entry.prefetch = undefined;
      void this.load(endpoint, entry);
    }
  }

  private async load(endpoint: string, entry: Entry) {
    const controller = new AbortController();
    entry.controller = controller;
    this.active.add(entry);
    try {
      const source = browserImageSource(endpoint);
      const result = source
        ? await loadBrowserImage(source, controller.signal)
        : await requestBlob(endpoint, { signal: controller.signal }, isImageEndpoint(endpoint) ? isImageType : isAudioType);
      if (controller.signal.aborted || this.entries.get(endpoint) !== entry || !this.accepts(endpoint)) return;

      if (typeof result === 'boolean') {
        entry.snapshot = result && source ? { url: source, pending: false } : unavailable;
      } else if (result.isSuccess && (this.retainForVisit || entry.listeners.size || result.value.size <= MAX_IDLE_BYTES)) {
        entry.snapshot = { url: URL.createObjectURL(result.value), pending: false };
        entry.bytes = result.value.size;
      } else {
        entry.snapshot = unavailable;
      }
      entry.prefetch = undefined;
      if (!entry.listeners.size) this.retainIdle(endpoint, entry);
      entry.listeners.forEach(notify => notify());
    } finally {
      entry.controller = undefined;
      this.active.delete(entry);
      this.drain();
    }
  }

  private retainIdle(endpoint: string, entry: Entry) {
    if (this.retainForVisit && entry.snapshot !== unavailable) return;
    if (entry.snapshot === unavailable || entry.bytes > MAX_IDLE_BYTES) {
      this.remove(endpoint, entry);
      return;
    }
    this.idle.set(endpoint, entry);
    this.idleBytes += entry.bytes;
    for (const [key, idle] of this.idle) {
      if (this.idle.size <= MAX_IDLE_ENTRIES && this.idleBytes <= MAX_IDLE_BYTES) break;
      this.remove(key, idle);
    }
  }

  private remove(endpoint: string, entry: Entry) {
    this.entries.delete(endpoint);
    if (this.idle.delete(endpoint)) this.idleBytes -= entry.bytes;
    entry.controller?.abort();
    this.revokeUrl(endpoint, entry);
    entry.listeners.forEach(notify => notify());
    entry.listeners.clear();
  }

  private revokeUrl(endpoint: string, entry: Entry) {
    if (entry.snapshot.url && !browserImageSource(endpoint)) URL.revokeObjectURL(entry.snapshot.url);
  }
}
