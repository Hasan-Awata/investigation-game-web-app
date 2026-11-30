import { getToken, requestBlob } from './request';

const MAX_IDLE_ENTRIES = 64;
const MAX_IDLE_BYTES = 64 * 1024 * 1024;
const isAudioEndpoint = (endpoint: string) => /\.(?:mp3|ogg|wav)$/.test(endpoint.split('?', 1)[0]);
const isAudioType = (type: string) => /^audio\/(?:mpeg|ogg|wav)$/.test(type);
const isImageType = (type: string) => /^image\/(?:jpeg|png|webp)$/.test(type);
const pending = { url: '', pending: true };
const unavailable = { url: '', pending: false };

interface Entry {
  controller: AbortController;
  listeners: Set<() => void>;
  snapshot: { url: string; pending: boolean };
  bytes: number;
}

export class RoomMediaCache {
  readonly roomId: number;
  private readonly token: string;
  private readonly entries = new Map<string, Entry>();
  private readonly idle = new Map<string, Entry>();
  private idleBytes = 0;
  private cleared = false;

  constructor(roomId: number, token: string) {
    this.roomId = roomId;
    this.token = token;
  }

  getSnapshot(endpoint: string) {
    if (this.cleared || this.token !== getToken()) return unavailable;
    return this.entries.get(endpoint)?.snapshot ?? pending;
  }

  subscribe(endpoint: string, listener: () => void) {
    if (this.cleared || this.token !== getToken()) return () => {};
    let entry = this.entries.get(endpoint);
    if (!entry) {
      entry = { controller: new AbortController(), listeners: new Set(), snapshot: pending, bytes: 0 };
      this.entries.set(endpoint, entry);
      void this.load(endpoint, entry);
    } else if (entry.snapshot === unavailable) {
      entry.controller = new AbortController();
      entry.snapshot = pending;
      void this.load(endpoint, entry);
      entry.listeners.forEach(notify => notify());
    }
    const subscribed = entry;
    if (this.idle.delete(endpoint)) this.idleBytes -= subscribed.bytes;
    subscribed.listeners.add(listener);

    return () => {
      subscribed.listeners.delete(listener);
      if (subscribed.listeners.size || this.entries.get(endpoint) !== subscribed) return;
      if (subscribed.snapshot === unavailable || subscribed.bytes > MAX_IDLE_BYTES) {
        this.remove(endpoint, subscribed);
        return;
      }
      this.idle.set(endpoint, subscribed);
      this.idleBytes += subscribed.bytes;
      this.trim();
    };
  }

  clear() {
    this.cleared = true;
    const entries = [...this.entries];
    for (const [endpoint, entry] of entries) this.remove(endpoint, entry);
    for (const [, entry] of entries) {
      entry.listeners.forEach(listener => listener());
      entry.listeners.clear();
    }
  }

  private async load(endpoint: string, entry: Entry) {
    const { signal } = entry.controller;
    const result = await requestBlob(endpoint, { signal }, isAudioEndpoint(endpoint) ? isAudioType : isImageType);
    if (signal.aborted || this.token !== getToken()) return;

    if (result.isSuccess) {
      if (!entry.listeners.size && result.value.size > MAX_IDLE_BYTES) {
        this.remove(endpoint, entry);
        return;
      }
      entry.snapshot = { url: URL.createObjectURL(result.value), pending: false };
      entry.bytes = result.value.size;
      if (this.idle.has(endpoint)) {
        this.idleBytes += entry.bytes;
        this.trim();
      }
    } else {
      entry.snapshot = unavailable;
      if (!entry.listeners.size) this.remove(endpoint, entry);
    }
    entry.listeners.forEach(listener => listener());
  }

  private trim() {
    for (const [endpoint, entry] of this.idle) {
      if (this.idle.size <= MAX_IDLE_ENTRIES && this.idleBytes <= MAX_IDLE_BYTES) break;
      this.remove(endpoint, entry);
    }
  }

  private remove(endpoint: string, entry: Entry) {
    this.entries.delete(endpoint);
    if (this.idle.delete(endpoint)) this.idleBytes -= entry.bytes;
    entry.controller.abort();
    if (entry.snapshot.url) URL.revokeObjectURL(entry.snapshot.url);
  }
}
