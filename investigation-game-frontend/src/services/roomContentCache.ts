import { roomContentResponse, type RoomRecord, type RoomRecordKind, type RoomRecordPayload } from './roomContract';
import { invalid } from './decode';
import type { GameCase } from '@/types';
import { getToken, request } from './request';

type RecordKey = `${RoomRecordKind}:${number}`;
export const roomRecordKey = (kind: RoomRecordKind, id: number): RecordKey => `${kind}:${id}`;

export class RoomContentCache {
  private readonly records = new Map<RecordKey, RoomRecord>();
  private readonly waiting = new Set<RecordKey>();
  private readonly loading = new Set<RecordKey>();
  private readonly failed = new Set<RecordKey>();
  private readonly listeners = new Set<() => void>();
  private readonly controller = new AbortController();
  private running = false;

  private readonly roomId: number;
  private stamps: Readonly<Record<string, string>>;
  private readonly token: string;
  private briefing?: GameCase;
  private stamp?: string;

  constructor(roomId: number, token: string, stamps: Readonly<Record<string, string>>,
    briefing?: GameCase, briefingStamp?: string) {
    this.roomId = roomId;
    this.stamps = stamps;
    this.token = token;
    this.briefing = briefing;
    this.stamp = briefingStamp;
  }

  sync(stamps: Readonly<Record<string, string>>, briefing?: GameCase, briefingStamp?: string) {
    const changedBriefing = !!briefing && briefingStamp !== this.stamp;
    if (changedBriefing) {
      this.briefing = briefing;
      this.stamp = briefingStamp;
    }
    const changedStamps = Object.keys(stamps).length !== Object.keys(this.stamps).length
      || Object.keys(stamps).some(key => stamps[key] !== this.stamps[key]);
    if (!changedStamps && !changedBriefing) return;
    const keys = new Set([...this.records.keys(), ...this.failed, ...this.waiting]);
    for (const key of keys) {
      if (stamps[key] === this.stamps[key]) continue;
      this.records.delete(key);
      this.failed.delete(key);
      this.waiting.delete(key);
    }
    this.stamps = stamps;
    this.publish();
  }

  get briefingStamp() { return this.stamp; }

  readBriefing = () => this.isCurrent() ? this.briefing : undefined;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  read<K extends RoomRecordKind>(kind: K, id: number): RoomRecordPayload<K> | undefined {
    return this.isCurrent() ? this.records.get(roomRecordKey(kind, id))?.payload as RoomRecordPayload<K> | undefined : undefined;
  }

  all<K extends RoomRecordKind>(kind: K): RoomRecordPayload<K>[] {
    if (!this.isCurrent()) return [];
    return [...this.records.values()].filter(record => record.kind === kind)
      .map(record => record.payload as RoomRecordPayload<K>);
  }

  error(key: RecordKey) {
    return this.failed.has(key);
  }

  ensure(keys: readonly RecordKey[], retry = false) {
    if (!this.isCurrent()) return;
    let clearedError = false;
    for (const key of keys) {
      if (!this.stamps[key]) continue;
      if (retry && this.failed.delete(key)) clearedError = true;
      if (!this.records.has(key) && !this.loading.has(key) && !this.failed.has(key)) this.waiting.add(key);
    }
    if (clearedError) this.publish();
    if (this.waiting.size && !this.running) {
      this.running = true;
      queueMicrotask(() => { void this.flush(); });
    }
  }

  clear() {
    this.controller.abort();
    this.waiting.clear();
    this.loading.clear();
    this.failed.clear();
    this.records.clear();
    this.briefing = undefined;
    this.publish();
    this.listeners.clear();
  }

  private isCurrent() {
    return !this.controller.signal.aborted && getToken() === this.token;
  }

  private publish() {
    this.listeners.forEach(listener => listener());
  }

  private async flush() {
    try {
      while (this.waiting.size && this.isCurrent()) {
        const batch = [...this.waiting].slice(0, 50);
        const expected = new Map(batch.map(key => [key, this.stamps[key]]));
        const query = new URLSearchParams();
        for (const key of batch) {
          this.waiting.delete(key);
          this.loading.add(key);
          query.append('refs[]', key);
        }
        const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(15_000)]);
        const result = await request(`/rooms/${this.roomId}/content?${query}`, decodeVersionedRecords, { signal });
        if (!this.isCurrent()) return;
        const returned = result.isSuccess ? result.value : [];
        const payloads = new Map(returned.map(item => [roomRecordKey(item.record.kind, item.record.id), item]));
        const valid = returned.length === expected.size && payloads.size === expected.size
          && batch.every(key => payloads.has(key));

        for (const key of batch) {
          this.loading.delete(key);
          if (!this.stamps[key] || this.stamps[key] !== expected.get(key)) continue;
          const item = valid ? payloads.get(key) : undefined;
          if (item && item.stamp === expected.get(key)) this.records.set(key, item.record);
          else this.failed.add(key);
        }
        this.publish();
      }
    } finally {
      this.running = false;
    }
  }
}

// RoomContent::stamp hashes the exact PHP JSON encoding of each payload.
// Keep its source bytes, including escaped characters and number formatting.
async function decodeVersionedRecords(value: unknown, source: string) {
  const { records } = roomContentResponse(value);
  const payloads: string[] = [];
  let depth = 0;
  let start: number | undefined;
  for (const match of source.matchAll(/"payload"\s*:\s*(?=\{)|"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
    const [token] = match;
    if (depth === 3 && token.startsWith('"payload"') && token.includes(':')) {
      start = match.index + token.length;
    } else if (token === '{' || token === '[') {
      depth++;
    } else if (token === '}' || token === ']') {
      depth--;
      if (depth === 3 && start !== undefined) {
        payloads.push(source.slice(start, match.index + 1));
        start = undefined;
      }
    }
  }
  if (payloads.length !== records.length) return invalid();

  const encoder = new TextEncoder();
  return Promise.all(records.map(async (record, index) => {
    const hash = await crypto.subtle.digest('SHA-256', encoder.encode(payloads[index]));
    const stamp = Array.from(new Uint8Array(hash, 0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
    return { record, stamp };
  }));
}
