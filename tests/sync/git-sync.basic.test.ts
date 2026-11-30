import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { DataAdapter } from "obsidian";
import { makeTestRemote, testHttp, type TestRemote } from "../helpers/local-remote";
import { MemoryAdapter } from "../helpers/memory-adapter";
import { createFsAdapter } from "../../src/sync/fs-adapter";
import { GitSync, checkoutConflictPaths } from "../../src/sync/git-sync";

let remote: TestRemote | undefined;

afterEach(async () => {
  await remote?.close();
  remote = undefined;
});

describe("GitSync basic operations", () => {
  it("initAndPush creates the branch and pushes files", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    remote.write(work, "a.md", "hello");
    await sync.initAndPush(["a.md"]);

    const other = `${remote.root}/w2`;
    const cloner = remote.makeSync(other);
    expect(await cloner.clone()).toBe(true);
    expect(remote.read(other, "a.md")).toBe("hello");
  });

  it("clone of an empty remote returns false, then initAndPush succeeds", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    expect(await sync.clone()).toBe(false);

    remote.write(work, "a.md", "hi");
    await sync.initAndPush(["a.md"]);
    expect(await sync.hasLocalBranch()).toBe(true);
  });

  it("initAndPush is idempotent", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    const sync = remote.makeSync(work);
    remote.write(work, "a.md", "hi");
    await sync.initAndPush(["a.md"]);
    await sync.initAndPush(["a.md"]);
    expect(await sync.hasLocalBranch()).toBe(true);
  });

  it("hashes local files the way git does", async () => {
    remote = await makeTestRemote();
    const work = `${remote.root}/w1`;
    remote.write(work, "a.md", "hello\n");
    const sync = remote.makeSync(work);
    const hashes = await sync.localFileHashes(["a.md", "missing.md"]);
    expect([...hashes]).toEqual([["a.md", "ce013625030ba8dba906f756967f9e9ca394464a"]]);
  });

  it("hashes files when the vault has no base path (mobile)", async () => {
    const adapter = new MemoryAdapter();
    const fsLike = createFsAdapter(adapter as unknown as DataAdapter, "");
    await fsLike.promises.writeFile("a.md", "hello\n");
    const sync = new GitSync({
      adapter: adapter as unknown as DataAdapter,
      vaultPath: "",
      token: "x",
      username: "u",
      repoName: "r",
      fs: fsLike,
      http: testHttp,
    });
    expect((await sync.localFileHashes(["a.md"])).get("a.md")).toBe(
      "ce013625030ba8dba906f756967f9e9ca394464a"
    );
  });

  it("clones over unrelated local files and a later sync uploads them", async () => {
    remote = await makeTestRemote();
    const w1 = `${remote.root}/w1`;
    const s1 = remote.makeSync(w1);
    remote.write(w1, "a.md", "from-repo");
    await s1.initAndPush(["a.md"]);

    const w2 = `${remote.root}/w2`;
    remote.write(w2, "환영합니다.md", "welcome");
    const s2 = remote.makeSync(w2);
    expect(await s2.clone()).toBe(true);
    expect(remote.read(w2, "환영합니다.md")).toBe("welcome");
    expect((await s2.sync(["환영합니다.md"])).success).toBe(true);

    const w3 = `${remote.root}/w3`;
    await remote.makeSync(w3).clone();
    expect(remote.read(w3, "환영합니다.md")).toBe("welcome");
  });

  it("refuses to overwrite a differing local file and leaves no .git", async () => {
    remote = await makeTestRemote();
    const w1 = `${remote.root}/w1`;
    const s1 = remote.makeSync(w1);
    remote.write(w1, "a.md", "from-repo");
    await s1.initAndPush(["a.md"]);

    const w2 = `${remote.root}/w2`;
    remote.write(w2, "a.md", "local-edit");
    const s2 = remote.makeSync(w2);

    let paths: string[] | null = null;
    try {
      await s2.clone();
      throw new Error("clone should have refused");
    } catch (err) {
      paths = checkoutConflictPaths(err);
    }
    expect(paths).toEqual(["a.md"]);
    expect(remote.read(w2, "a.md")).toBe("local-edit");
    expect(fs.existsSync(path.join(w2, ".git"))).toBe(false);
  });

  it("leaves no .git behind after a refused clone through the vault adapter", async () => {
    // The plugin never clones with Node's fs: this pins the real bridge, whose
    // recursive rmdir runs a clone's own failure cleanup.
    remote = await makeTestRemote();
    const w1 = `${remote.root}/w1`;
    const s1 = remote.makeSync(w1);
    remote.write(w1, "a.md", "from-repo");
    await s1.initAndPush(["a.md"]);

    const adapter = new MemoryAdapter();
    const fsLike = createFsAdapter(adapter as unknown as DataAdapter, "");
    await adapter.write("a.md", "local-edit");
    const s2 = new GitSync({
      adapter: adapter as unknown as DataAdapter,
      vaultPath: "",
      token: "x",
      username: "u",
      repoName: "r",
      fs: fsLike,
      http: testHttp,
      remoteUrl: remote.url,
    });

    let paths: string[] | null = null;
    try {
      await s2.clone();
      throw new Error("clone should have refused");
    } catch (err) {
      paths = checkoutConflictPaths(err);
    }
    expect(paths).toEqual(["a.md"]);
    expect((await adapter.readBinary("a.md")).byteLength).toBeGreaterThan(0);
    expect(await adapter.stat(".git")).toBeNull();
  });
});
