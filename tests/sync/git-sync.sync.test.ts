import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as git from "isomorphic-git";
import { makeTestRemote, testHttp, type TestRemote } from "../helpers/local-remote";
import type { HttpClient } from "../../src/sync/git-sync";

let remote: TestRemote | undefined;

afterEach(async () => {
  await remote?.close();
  remote = undefined;
});

it("removes a locally deleted file from the remote", async () => {
  remote = await makeTestRemote();
  const w1 = `${remote.root}/w1`;
  const sync = remote.makeSync(w1);
  remote.write(w1, "a.md", "a");
  remote.write(w1, "b.md", "b");
  await sync.initAndPush(["a.md", "b.md"]);

  fs.rmSync(path.join(w1, "b.md"));
  expect((await sync.sync(["b.md"])).success).toBe(true);

  const w2 = `${remote.root}/w2`;
  expect(await remote.makeSync(w2).clone()).toBe(true);
  expect(remote.exists(w2, "a.md")).toBe(true);
  expect(remote.exists(w2, "b.md")).toBe(false);
});

it("applies a rename as an add plus a delete", async () => {
  remote = await makeTestRemote();
  const w1 = `${remote.root}/w1`;
  const sync = remote.makeSync(w1);
  remote.write(w1, "a.md", "x");
  await sync.initAndPush(["a.md"]);

  fs.rmSync(path.join(w1, "a.md"));
  remote.write(w1, "c.md", "x");
  expect((await sync.sync(["a.md", "c.md"])).success).toBe(true);

  const w2 = `${remote.root}/w2`;
  await remote.makeSync(w2).clone();
  expect(remote.exists(w2, "c.md")).toBe(true);
  expect(remote.exists(w2, "a.md")).toBe(false);
});

it("reports conflicts, persists state, and resolves them", async () => {
  remote = await makeTestRemote();
  const w1 = `${remote.root}/w1`;
  const w2 = `${remote.root}/w2`;
  const s1 = remote.makeSync(w1);
  remote.write(w1, "a.md", "base");
  await s1.initAndPush(["a.md"]);

  const s2 = remote.makeSync(w2);
  await s2.clone();

  remote.write(w1, "a.md", "from-device-1");
  expect((await s1.sync(["a.md"])).success).toBe(true);

  remote.write(w2, "a.md", "from-device-2");
  const res = await s2.sync(["a.md"]);
  expect(res.success).toBe(false);
  expect(res.conflictFiles.map((c) => c.path)).toEqual(["a.md"]);
  expect(res.conflictFiles[0].ours).toBe("from-device-2");
  expect(res.conflictFiles[0].theirs).toBe("from-device-1");
  expect(fs.existsSync(path.join(w2, ".git", "MERGE_STATE.json"))).toBe(true);

  const again = await s2.sync([]);
  expect(again.conflictFiles.map((c) => c.path)).toEqual(["a.md"]);

  expect(await s2.resolveConflict("a.md", "resolved")).toBe(0);
  expect(fs.existsSync(path.join(w2, ".git", "MERGE_STATE.json"))).toBe(false);
  expect((await s2.sync([])).success).toBe(true);
});

it("retries when another device pushes during a sync", async () => {
  remote = await makeTestRemote();
  const wA = `${remote.root}/a`;
  const wB = `${remote.root}/b`;
  const sA = remote.makeSync(wA);
  remote.write(wA, "a.md", "a");
  await sA.initAndPush(["a.md"]);

  const sB = remote.makeSync(wB);
  await sB.clone();

  let advanced = false;
  const wrapper: HttpClient = {
    async request(args) {
      if (args.url.includes("git-receive-pack") && !advanced) {
        advanced = true;
        remote!.write(wA, "extra.md", "x");
        await git.add({ fs, dir: wA, filepath: "extra.md" });
        await git.commit({
          fs,
          dir: wA,
          message: "extra",
          author: { name: "a", email: "a@a" },
        });
        await git.push({ fs, dir: wA, url: remote!.url, ref: "main", http: testHttp });
      }
      return testHttp.request(args);
    },
  };

  const sBWrapped = remote.makeSync(wB, { http: wrapper });
  remote.write(wB, "b.md", "b");
  const res = await sBWrapped.sync(["b.md"]);
  expect(res.success).toBe(true);

  const wC = `${remote.root}/c`;
  await remote.makeSync(wC).clone();
  expect(remote.exists(wC, "a.md")).toBe(true);
  expect(remote.exists(wC, "extra.md")).toBe(true);
  expect(remote.exists(wC, "b.md")).toBe(true);
});

it("skips unsafe paths without aborting the sync", async () => {
  remote = await makeTestRemote();
  const w1 = `${remote.root}/w1`;
  const skipped: string[] = [];
  const sync = remote.makeSync(w1, {
    onSkip: (unsafe) => skipped.push(...unsafe.map((u) => u.path)),
  });
  remote.write(w1, "ok.md", "ok");
  await sync.initAndPush(["ok.md"]);

  remote.write(w1, "another.md", "more");
  const res = await sync.sync(["Note.md", "note.md", "another.md"]);
  expect(res.success).toBe(true);
  expect(skipped).toContain("Note.md");

  const w2 = `${remote.root}/w2`;
  await remote.makeSync(w2).clone();
  expect(remote.exists(w2, "another.md")).toBe(true);
  expect(remote.exists(w2, "Note.md")).toBe(false);
});
