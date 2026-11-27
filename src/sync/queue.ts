import type { SyncResult, SyncStatus } from "../types";

type SyncFn = (changed: string[]) => Promise<SyncResult>;

export interface SyncQueueOptions {
  debounceMs: number;
  onStatus: (status: SyncStatus, detail?: string) => void;
  now?: () => number;
}

/**
 * Serialises every git operation. Changed paths are coalesced and debounced;
 * runs are chained so only one happens at a time, and `runExclusive` lets other
 * operations (a pull on focus/open) share the same lock instead of racing a sync.
 */
export class SyncQueue {
  private pending = new Set<string>();
  private debounceTimer: number | null = null;
  private periodicTimer: number | null = null;
  private tail: Promise<void> = Promise.resolve();

  constructor(private sync: SyncFn, private opts: SyncQueueOptions) {}

  enqueue(path: string): void {
    this.pending.add(path);
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => void this.run(), this.opts.debounceMs);
  }

  /** Run now, skipping the debounce wait. */
  flushNow(): Promise<void> {
    return this.run();
  }

  /** Run `task` after any queued or in-flight run, sharing the same lock. */
  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    return this.chain(task);
  }

  startPeriodic(intervalMs: number): void {
    this.clearPeriodic();
    if (intervalMs > 0) {
      this.periodicTimer = window.setInterval(() => void this.flushNow(), intervalMs);
    }
  }

  stop(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.clearPeriodic();
  }

  private clearPeriodic(): void {
    if (this.periodicTimer !== null) {
      window.clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  private chain<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private run(): Promise<void> {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    return this.chain(() => this.runBody());
  }

  private async runBody(): Promise<void> {
    const changed = [...this.pending];
    this.pending.clear();

    this.opts.onStatus("pulling");
    try {
      const result = await this.sync(changed);
      if (result.conflictFiles.length > 0) {
        this.opts.onStatus("conflict");
      } else if (result.success) {
        this.opts.onStatus("idle");
      } else {
        this.opts.onStatus("error", result.error);
      }
    } catch (err) {
      this.opts.onStatus("error", err instanceof Error ? err.message : String(err));
    }
  }
}
