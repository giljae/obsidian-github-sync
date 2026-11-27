import { describe, it, expect } from "vitest";
import { SyncQueue } from "../../src/sync/queue";
import type { SyncResult } from "../../src/types";

const ok: SyncResult = { success: true, conflictFiles: [] };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("coalesces paths within the debounce window into one sync", async () => {
  const calls: string[][] = [];
  const queue = new SyncQueue(
    async (changed) => {
      calls.push(changed);
      return ok;
    },
    { debounceMs: 10, onStatus: () => {} }
  );

  queue.enqueue("a.md");
  queue.enqueue("b.md");
  queue.enqueue("c.md");
  await wait(40);

  expect(calls).toEqual([["a.md", "b.md", "c.md"]]);
});

it("runs exactly one follow-up for requests during an in-flight sync", async () => {
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const calls: string[][] = [];
  let run = 0;

  const queue = new SyncQueue(
    async (changed) => {
      calls.push(changed);
      if (run++ === 0) await first;
      return ok;
    },
    { debounceMs: 10, onStatus: () => {} }
  );

  queue.enqueue("a.md");
  await wait(25);
  queue.enqueue("b.md");
  queue.enqueue("c.md");
  await wait(25);
  releaseFirst();
  await wait(50);

  expect(calls.length).toBe(2);
  expect(calls[0]).toEqual(["a.md"]);
  expect(calls[1]).toEqual(["b.md", "c.md"]);
});

it("flushNow runs immediately", async () => {
  const calls: string[][] = [];
  const queue = new SyncQueue(
    async (changed) => {
      calls.push(changed);
      return ok;
    },
    { debounceMs: 10000, onStatus: () => {} }
  );

  queue.enqueue("a.md");
  await queue.flushNow();

  expect(calls).toEqual([["a.md"]]);
});

it("reports pulling then the outcome around a run", async () => {
  const statuses: string[] = [];
  const queue = new SyncQueue(
    async () => ({ success: false, conflictFiles: [], error: "boom" }),
    { debounceMs: 5, onStatus: (status, detail) => statuses.push(detail ? `${status}:${detail}` : status) }
  );

  queue.enqueue("a.md");
  await wait(25);

  expect(statuses).toEqual(["pulling", "error:boom"]);
});

it("startPeriodic fires full syncs and stop cancels them", async () => {
  const calls: string[][] = [];
  const queue = new SyncQueue(
    async (changed) => {
      calls.push(changed);
      return ok;
    },
    { debounceMs: 10000, onStatus: () => {} }
  );

  queue.startPeriodic(15);
  await wait(45);
  expect(calls.length).toBeGreaterThanOrEqual(2);
  expect(calls[0]).toEqual([]);

  queue.stop();
  const after = calls.length;
  await wait(45);
  expect(calls.length).toBe(after);
});

it("runExclusive waits for an in-flight sync", async () => {
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const order: string[] = [];

  const queue = new SyncQueue(
    async () => {
      order.push("sync-start");
      await first;
      order.push("sync-end");
      return ok;
    },
    { debounceMs: 5, onStatus: () => {} }
  );

  queue.enqueue("a.md");
  await wait(15);

  const exclusive = queue.runExclusive(async () => {
    order.push("exclusive");
  });
  await wait(15);
  releaseFirst();
  await exclusive;

  expect(order).toEqual(["sync-start", "sync-end", "exclusive"]);
});
