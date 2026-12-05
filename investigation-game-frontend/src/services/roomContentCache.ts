import { roomContentResponse, type RoomRecord, type RoomRecordKind, type RoomRecordPayload } from './roomContract';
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
  private revision = 0;
  private running = false;

  private readonly roomId: number;
  private stamps: Readonly<Record<string, string>>;
  private readonly token: string;

  constructor(roomId: number, token: string, stamps: Readonly<Record<string, string>>) {
    this.roomId = roomId;
    this.stamps = stamps;
    this.token = token;
  }

  sync(stamps: Readonly<Record<string, string>>) {
    if (stamps === this.stamps) return;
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

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.revision;

  read<K extends RoomRecordKind>(kind: K, id: number): RoomRecordPayload<K> | undefined {
    return this.records.get(roomRecordKey(kind, id))?.payload as RoomRecordPayload<K> | undefined;
  }

  all<K extends RoomRecordKind>(kind: K): RoomRecordPayload<K>[] {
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
    this.publish();
    this.listeners.clear();
  }

  private isCurrent() {
    return !this.controller.signal.aborted && getToken() === this.token;
  }

  private publish() {
    this.revision++;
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
        const result = await request(`/rooms/${this.roomId}/content?${query}`, roomContentResponse, { signal });
        if (!this.isCurrent()) return;
        const returned = result.isSuccess ? result.value.records : [];
        const payloads = new Map(returned.map(record => [roomRecordKey(record.kind, record.id), record]));
        const valid = returned.length === expected.size && payloads.size === expected.size
          && batch.every(key => payloads.has(key));

        for (const key of batch) {
          this.loading.delete(key);
          if (!this.stamps[key] || this.stamps[key] !== expected.get(key)) continue;
          const record = valid ? payloads.get(key) : undefined;
          if (record) this.records.set(key, record);
          else this.failed.add(key);
        }
        this.publish();
      }
    } finally {
      this.running = false;
    }
  }
}
