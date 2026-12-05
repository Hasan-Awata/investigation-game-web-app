import { createContext } from 'react';
import type { DocEvidence } from '@/types/evidence';

const BYTE_LIMIT = 24 * 1024 * 1024;
const CAPTURE_TIMEOUT = 15_000;
const CAPTURE_QUIET_TIME = 200;
const CAPTURE_PAUSED = Symbol('preview capture paused');

export function documentSnapshotKey(evidence: DocEvidence, locale: 'ar' | 'en') {
  return JSON.stringify([evidence.id, evidence.updated_at, evidence.metadata, locale]);
}

type Capture = (signal: AbortSignal) => Promise<Blob[]>;
type Job = { element: HTMLElement; capture: Capture; near: boolean };
type Snapshot = { urls: string[]; bytes: number };

export class DocumentSnapshots {
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly failed = new Set<string>();
  private readonly jobs = new Map<string, Job>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly targets = new Map<Element, Job>();
  private observer?: IntersectionObserver;
  private active?: { key: string; controller: AbortController };
  private timer?: ReturnType<typeof setTimeout>;
  private paused = true;
  private quietAfter = 0;
  private bytes = 0;

  get(key: string) {
    return this.snapshots.get(key)?.urls;
  }

  subscribe(key: string, listener: () => void) {
    const listeners = this.listeners.get(key) ?? new Set();
    listeners.add(listener);
    this.listeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(key);
    };
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.active?.controller.abort(CAPTURE_PAUSED);
    else this.schedule();
  }

  deferCapture() {
    this.quietAfter = performance.now() + CAPTURE_QUIET_TIME;
  }

  isIdle() {
    return !this.paused && performance.now() >= this.quietAfter;
  }

  enqueue(key: string, element: HTMLElement, capture: Capture) {
    if (this.snapshots.has(key) || this.failed.has(key) || this.jobs.has(key)) return;
    const job = { element, capture, near: typeof IntersectionObserver === 'undefined' };
    this.jobs.set(key, job);
    this.targets.set(element, job);
    if (!job.near) {
      this.observer ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          const target = this.targets.get(entry.target);
          if (target) target.near = entry.isIntersecting;
        }
        this.schedule();
      }, 'scrollMargin' in IntersectionObserver.prototype
        ? { scrollMargin: '250px 0px' }
        : { rootMargin: '250px 0px' });
      this.observer.observe(element);
    }
    this.schedule();
    return () => {
      if (this.jobs.get(key) !== job) return;
      this.removeJob(key);
      if (this.active?.key === key) this.active.controller.abort();
    };
  }

  retain(keys: ReadonlySet<string>) {
    for (const key of this.jobs.keys()) {
      if (!keys.has(key)) this.removeJob(key);
    }
    if (this.active && !keys.has(this.active.key)) this.active.controller.abort();
    for (const key of this.failed) {
      if (!keys.has(key)) this.failed.delete(key);
    }
    for (const [key, snapshot] of this.snapshots) {
      if (keys.has(key)) continue;
      this.snapshots.delete(key);
      this.bytes -= snapshot.bytes;
      snapshot.urls.forEach(url => URL.revokeObjectURL(url));
      this.publish(key);
    }
  }

  clear() {
    this.setPaused(true);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.retain(new Set());
    this.observer?.disconnect();
    this.observer = undefined;
  }

  private publish(key: string) {
    this.listeners.get(key)?.forEach(listener => listener());
  }

  private removeJob(key: string) {
    const job = this.jobs.get(key);
    if (!job) return;
    this.jobs.delete(key);
    this.targets.delete(job.element);
    this.observer?.unobserve(job.element);
  }

  private schedule() {
    if (this.paused || this.active || this.timer !== undefined || !this.jobs.size) return;
    // Let the browser paint the live preview and service input before starting another job.
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.paused) return;
      if (!this.isIdle()) {
        this.schedule();
        return;
      }
      const next = this.nextJob();
      if (next) void this.capture(...next);
    }, Math.max(64, this.quietAfter - performance.now()));
  }

  private nextJob() {
    let best: [string, Job] | undefined;
    let nearest = Infinity;
    for (const entry of this.jobs) {
      const job = entry[1];
      if (!job.near || !job.element.isConnected) continue;
      const { top, bottom } = job.element.getBoundingClientRect();
      const viewport = job.element.closest('[data-room-media-viewport]')?.getBoundingClientRect();
      const distance = Math.max(0, top - Math.min(viewport?.bottom ?? Infinity, window.innerHeight),
        Math.max(0, viewport?.top ?? 0) - bottom);
      if (distance < nearest) {
        nearest = distance;
        best = entry;
        if (distance === 0) break;
      }
    }
    return best;
  }

  private async capture(key: string, job: Job) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new DOMException('Preview timed out', 'TimeoutError')), CAPTURE_TIMEOUT);
    this.active = { key, controller };
    try {
      if (this.bytes >= BYTE_LIMIT) {
        this.failed.add(key);
        return;
      }
      const blobs = await job.capture(controller.signal);
      controller.signal.throwIfAborted();
      const bytes = blobs.reduce((total, blob) => total + blob.size, 0);
      if (!bytes || this.bytes + bytes > BYTE_LIMIT) {
        this.failed.add(key);
        return;
      }
      this.snapshots.set(key, { urls: blobs.map(blob => URL.createObjectURL(blob)), bytes });
      this.bytes += bytes;
      this.publish(key);
    } catch {
      // The card retains its working live preview when capture is unsupported or incomplete.
      if (this.jobs.get(key) === job && controller.signal.reason !== CAPTURE_PAUSED) this.failed.add(key);
    } finally {
      clearTimeout(timeout);
      if (this.jobs.get(key) === job && controller.signal.reason !== CAPTURE_PAUSED) this.removeJob(key);
      this.active = undefined;
      this.schedule();
    }
  }
}

export const DocumentSnapshotsContext = createContext<DocumentSnapshots | null>(null);
