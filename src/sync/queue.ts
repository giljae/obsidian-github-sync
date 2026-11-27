import type { SyncResult, SyncStatus } from "../types";

type SyncFn = (changed: string[]) => Promise<SyncResult>;

export interface SyncQueueOptions {
  debounceMs: number;
  onStatus: (status: SyncStatus, detail?: string) => void;
  now?: () => number;
}

/**
 * Serialises syncs. Changed paths are coalesced and debounced; only one sync
 * runs at a time, and a sync requested while one is running schedules exactly
 * one follow-up. A periodic timer provides full (path-less) syncs.
 */
export class SyncQueue {
  private pending = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private followUp = false;

  constructor(private sync: SyncFn, private opts: SyncQueueOptions) {}

  enqueue(path: string): void {
    this.pending.add(path);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.run(), this.opts.debounceMs);
  }

  /** Run now, skipping the debounce wait. */
  async flushNow(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    await this.run();
  }

  startPeriodic(intervalMs: number): void {
    this.clearPeriodic();
    if (intervalMs > 0) {
      this.periodicTimer = setInterval(() => void this.flushNow(), intervalMs);
    }
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.clearPeriodic();
  }

  private clearPeriodic(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  private async run(): Promise<void> {
    if (this.running) {
      this.followUp = true;
      return;
    }
    this.running = true;
    try {
      const changed = [...this.pending];
      this.pending.clear();

      this.opts.onStatus("pulling");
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
    } finally {
      this.running = false;
      if (this.followUp) {
        this.followUp = false;
        await this.run();
      }
    }
  }
}
