# Adopting an Existing Repository — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the first sync against a populated GitHub repository succeed whenever no path holds different content on both sides, upload vault-only files (Obsidian's start note) afterwards, and explain a refusal by path — plus separate "use an existing repository" from "create a new repository" in the settings row and picker.

**Architecture:** Four small units: `util/adopt.ts` (pure collision rule), `github/api.ts#listRepoFiles` (remote blob listing), `sync/git-sync.ts#localFileHashes` (local blob OIDs), and `util/reconcile.ts` (three-way first-sync decision). `main.ts#initializeRepo` composes them and returns a typed outcome; `applyRepoChoice` renders it (blocked modal) or restores the previous selection. UI changes are confined to `repo-row.ts`, `settings-tab.ts`, `repo-picker-modal.ts`, and a new `reconcile-modal.ts`.

**Tech Stack:** TypeScript, Obsidian Plugin API, `isomorphic-git`, Vitest (`node` env), esbuild.

**Spec:** `docs/superpowers/specs/2026-11-30-adopt-existing-repo-design.md`

## Global Constraints

- Commands: `npm test` (vitest run), `npm run typecheck` (`tsc --noEmit`), `npm run build` (esbuild). All three must pass at the end of every code task.
- No new runtime or dev dependencies.
- UI copy is English; the blocked modal must not name a locale-specific "start note" file.
- Tests run in the `node` environment with `tests/mocks/obsidian.ts` aliased to `obsidian`; no DOM. Pure logic and plugin orchestration are unit-tested; DOM modals are verified manually (project convention: `repo-picker-modal.ts` and `conflict-modal.ts` have no DOM tests).
- Never delete, rename, or overwrite a user file. The only destructive git operation allowed is `git.clone` into paths that do not exist locally; identical content is fine, different content is a refusal.
- Existing CSS class names (`github-repo-sync-repo-list`, `-row`, `-title`, `-badge`) are kept.
- Git blob OIDs are SHA-1 (`git.hashBlob`), matching GitHub's tree `sha` for blobs.

## Review Focus

- **A repository whose default branch is not `main`.** The listing and the clone must both use the branch stored in settings (`trunk`, `master`), or adoption reads the wrong tree. Test in Task 4.
- **Same path, different bytes, identical meaning** (line endings, a `.gitattributes` normalisation). The rule compares OIDs, so this blocks rather than overwrites. Test in Task 1.
- **Remote changes between the listing and the clone.** `CheckoutConflictError` must become a `collisions` outcome with its file paths, never a silent overwrite or a crash. Tests in Task 3 (engine) and Task 4 (mapping).
- **Perf on a large vault.** Only paths present on both sides may be hashed, never the whole vault. Test in Task 4 (argument assertion).
- **Mobile, where `vaultPath` is `""`.** Hashing must work with base-less paths. Test in Task 3.
- **A failed clone must not leave `.git` behind**, or the next attempt reads `alreadyInitialized`. `fs-adapter.rmdir` must honour `{ recursive: true }`. Tests in Tasks 3.

---

### Task 1: Collision rule

**Files:**
- Create: `src/util/adopt.ts`
- Test: `tests/util/adopt.test.ts`

**Interfaces:**
- Produces:
  - `type AdoptionPlan = { action: "clone" } | { action: "block"; reason: "collisions"; paths: string[] } | { action: "block"; reason: "unverifiable" }`
  - `interface AdoptionInput { remote: Map<string, string>; local: Map<string, string>; truncated: boolean }`
  - `planAdoption(input: AdoptionInput): AdoptionPlan`

- [ ] **Step 1: Write the failing test**

```ts
// tests/util/adopt.test.ts
import { describe, it, expect } from "vitest";
import { planAdoption } from "../../src/util/adopt";

describe("planAdoption", () => {
  it("clones when the vault only has files the repository lacks", () => {
    expect(
      planAdoption({ remote: new Map([["a.md", "r1"]]), local: new Map(), truncated: false })
    ).toEqual({ action: "clone" });
  });

  it("clones when a shared path holds identical content", () => {
    expect(
      planAdoption({ remote: new Map([["a.md", "same"]]), local: new Map([["a.md", "same"]]), truncated: false })
    ).toEqual({ action: "clone" });
  });

  it("blocks with the path when a shared path holds different content", () => {
    expect(
      planAdoption({ remote: new Map([["a.md", "remote-oid"]]), local: new Map([["a.md", "local-oid"]]), truncated: false })
    ).toEqual({ action: "block", reason: "collisions", paths: ["a.md"] });
  });

  it("lists every colliding path in sorted order", () => {
    expect(
      planAdoption({
        remote: new Map([["b.md", "r"], ["a.md", "r"], ["safe.md", "same"]]),
        local: new Map([["b.md", "l"], ["a.md", "l"], ["safe.md", "same"]]),
        truncated: false,
      })
    ).toEqual({ action: "block", reason: "collisions", paths: ["a.md", "b.md"] });
  });

  it("blocks as unverifiable when GitHub truncated the listing", () => {
    expect(
      planAdoption({ remote: new Map([["a.md", "r"]]), local: new Map([["a.md", "r"]]), truncated: true })
    ).toEqual({ action: "block", reason: "unverifiable" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/adopt.test.ts`
Expected: FAIL — cannot resolve `../../src/util/adopt`.

- [ ] **Step 3: Implement `planAdoption` in `src/util/adopt.ts`**

Rule: truncated listing wins (cannot promise a full check); then every shared path whose OID differs is a collision; no collisions means clone.

```ts
export type AdoptionPlan =
  | { action: "clone" }
  | { action: "block"; reason: "collisions"; paths: string[] }
  | { action: "block"; reason: "unverifiable" };

export interface AdoptionInput {
  /** Remote path → blob OID, from the GitHub tree listing. */
  remote: Map<string, string>;
  /** Local path → blob OID, only for paths the repository also has. */
  local: Map<string, string>;
  /** GitHub truncated the tree listing, so it may be incomplete. */
  truncated: boolean;
}

export function planAdoption(input: AdoptionInput): AdoptionPlan { /* as tested */ }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/adopt.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/util/adopt.ts tests/util/adopt.test.ts
git commit -m "feat(adopt): decide clone vs block from path fingerprints"
```

---

### Task 2: Remote blob listing

**Files:**
- Modify: `src/github/api.ts`
- Test: `tests/github/api.test.ts`

**Interfaces:**
- Consumes: `ghFetch` (module-private), `GITHUB_API_BASE`.
- Produces: `interface RepoTree { files: Map<string, string>; truncated: boolean }`, `listRepoFiles(token: string, owner: string, name: string, branch: string): Promise<RepoTree>`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/github/api.test.ts` (add `listRepoFiles` to the existing import):

```ts
it("listRepoFiles resolves the branch then reads the recursive tree", async () => {
  __setRequestUrlHandler((p) => {
    calls.push(p);
    if (p.url.includes("/git/ref/heads/")) return res(200, { object: { sha: "commit1", type: "commit" } });
    return res(200, {
      truncated: false,
      tree: [
        { path: "a.md", mode: "100644", type: "blob", sha: "blob-a" },
        { path: "notes", mode: "040000", type: "tree", sha: "tree-1" },
        { path: "vendor", mode: "160000", type: "commit", sha: "sub" },
      ],
    });
  });

  const tree = await listRepoFiles("tok", "me", "notes", "trunk");

  expect(calls[0].url).toBe("https://api.github.com/repos/me/notes/git/ref/heads/trunk");
  expect(calls[1].url).toBe("https://api.github.com/repos/me/notes/git/trees/commit1?recursive=1");
  expect([...tree.files]).toEqual([["a.md", "blob-a"]]);
  expect(tree.truncated).toBe(false);
});

it("listRepoFiles reports a truncated tree", async () => {
  __setRequestUrlHandler((p) =>
    p.url.includes("/git/ref/")
      ? res(200, { object: { sha: "c" } })
      : res(200, { truncated: true, tree: [] })
  );
  expect((await listRepoFiles("tok", "me", "notes", "main")).truncated).toBe(true);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/github/api.test.ts`
Expected: FAIL — `listRepoFiles` is not exported.

- [ ] **Step 3: Implement `listRepoFiles` in `src/github/api.ts`**

Two requests: resolve the branch ref to a commit (`/repos/{owner}/{name}/git/ref/heads/{branch}`), then read `/repos/{owner}/{name}/git/trees/{commit}?recursive=1`. Keep only `type === "blob"` entries (skip `tree` and submodule `commit` entries). A failed lookup lets `ghFetch` throw, so the caller's error path reports a vanished branch.

```ts
interface GitRefResponse { object: { sha: string; type: string } }
interface GitTreeNode { path: string; mode: string; type: string; sha: string; size?: number }
interface GitTreeResponse { sha: string; tree: GitTreeNode[]; truncated?: boolean }

export interface RepoTree { files: Map<string, string>; truncated: boolean }

export async function listRepoFiles(
  token: string,
  owner: string,
  name: string,
  branch: string
): Promise<RepoTree> { /* as tested */ }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/github/api.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/github/api.ts tests/github/api.test.ts
git commit -m "feat(api): list a branch's blobs and OIDs via the git-tree API"
```

---

### Task 3: Local fingerprints and reliable cleanup

**Files:**
- Modify: `src/sync/git-sync.ts`
- Modify: `src/sync/fs-adapter.ts`
- Modify: `tests/helpers/memory-adapter.ts`
- Test: `tests/sync/fs-adapter.test.ts`, `tests/sync/git-sync.basic.test.ts`

**Interfaces:**
- Consumes: `this.fs.promises.readFile`, `this.dir`, `git.hashBlob`.
- Produces:
  - `GitSync.localFileHashes(paths: string[]): Promise<Map<string, string>>` (path → blob OID; unreadable paths omitted)
  - `checkoutConflictPaths(err: unknown): string[] | null` exported from `src/sync/git-sync.ts`
  - `FsPromises.rmdir(path: string, opts?: { recursive?: boolean }): Promise<void>` (was `rmdir(): Promise<void>`)

- [ ] **Step 1: Write the failing fs-adapter test**

Append to `tests/sync/fs-adapter.test.ts`:

```ts
it("rmdir removes a folder and its contents when recursive", async () => {
  const fs = make("/vault");
  await fs.promises.writeFile("/vault/.git/config", "x");
  await fs.promises.writeFile("/vault/.git/refs/heads/main", "y");
  await fs.promises.rmdir("/vault/.git", { recursive: true });
  await expect(fs.promises.stat("/vault/.git")).rejects.toMatchObject({ code: "ENOENT" });
});
```

Add `rmdir(path: string, recursive = false): Promise<void>` to `tests/helpers/memory-adapter.ts` — delete `path` and every key starting with `path + "/"` (the existing `remove` already does this; delegate to it and let non-recursive behave the same).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/fs-adapter.test.ts`
Expected: FAIL — `rmdir` exists but deletes nothing, so `stat` resolves instead of rejecting.

- [ ] **Step 3: Implement `rmdir` in `src/sync/fs-adapter.ts`**

```ts
async rmdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
  try {
    await this.adapter.rmdir(this.relative(path), opts?.recursive === true);
  } catch {
    /* already gone */
  }
}
```

Update `FsPromises.rmdir` in the same file to `rmdir(path: string, opts?: { recursive?: boolean }): Promise<void>`. This is what lets isomorphic-git's own clone-failure handler (`fs.rmdir(gitdir, { recursive: true })`) remove a half-written `.git`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/fs-adapter.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Write the failing git-sync tests**

Append to `tests/sync/git-sync.basic.test.ts` (add imports: `fs` from `node:fs`, `path` from `node:path`, `createFsAdapter` from `../../src/sync/fs-adapter`, `MemoryAdapter` from `../helpers/memory-adapter`, `GitSync, checkoutConflictPaths` from `../../src/sync/git-sync`, `testHttp` from `../helpers/local-remote`, `type DataAdapter` from `obsidian`):

```ts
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
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run tests/sync/git-sync.basic.test.ts`
Expected: FAIL — `localFileHashes` and `checkoutConflictPaths` are not exported.

- [ ] **Step 7: Implement `localFileHashes` and `checkoutConflictPaths` in `src/sync/git-sync.ts`**

`localFileHashes` reads `${this.dir}/${path}`, wraps the bytes in `new Uint8Array(...)`, and calls `git.hashBlob({ object })`; a read failure (permission, vanished file) is skipped so the path simply is not compared. `checkoutConflictPaths` returns `err.data.filepaths` when `err.code === "CheckoutConflictError"`, else `null`.

```ts
export function checkoutConflictPaths(err: unknown): string[] | null {
  if ((err as { code?: string } | null)?.code !== "CheckoutConflictError") return null;
  const paths = (err as { data?: { filepaths?: string[] } }).data?.filepaths;
  return Array.isArray(paths) ? paths : [];
}
```

- [ ] **Step 8: Run the suites to verify they pass**

Run: `npx vitest run tests/sync`
Expected: PASS — 4 new tests plus the existing 8, no warnings.

- [ ] **Step 9: Commit**

```bash
git add src/sync/git-sync.ts src/sync/fs-adapter.ts tests/helpers/memory-adapter.ts tests/sync/fs-adapter.test.ts tests/sync/git-sync.basic.test.ts
git commit -m "feat(sync): hash local blobs and honour recursive rmdir"
```

---

### Task 4: Three-way first-sync decision, wired end to end

**Files:**
- Modify: `src/util/reconcile.ts`
- Create: `src/ui/reconcile-modal.ts`
- Modify: `src/main.ts`
- Modify: `styles.css`
- Test: `tests/util/reconcile.test.ts`, `tests/main-adopt.test.ts` (create), `tests/main-repo-choice.test.ts`

**Interfaces:**
- Consumes: `planAdoption` (Task 1), `listRepoFiles` (Task 2), `GitSync.localFileHashes` + `checkoutConflictPaths` (Task 3).
- Produces:
  - `type ReconcileAction = "init-push" | "adopt" | "reconnect"`
  - `interface ReconcileInput { alreadyInitialized: boolean; repoHasBranch: boolean }`
  - `type RepoSetupResult = { ok: true } | { ok: false; reason: "collisions"; paths: string[] } | { ok: false; reason: "unverifiable" }`
  - `ReconcileBlockedModal` with `ReconcileBlockedInfo { repo: string; reason: "collisions" | "unverifiable"; paths: string[]; onChooseAnother: () => void }`
  - `GithubRepoSyncPlugin#initializeRepo(): Promise<RepoSetupResult>`

- [ ] **Step 1: Replace `tests/util/reconcile.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { decideReconcileAction } from "../../src/util/reconcile";

describe("decideReconcileAction", () => {
  it("reconnects when already initialised", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: true, repoHasBranch: true })
    ).toBe("reconnect");
  });
  it("pushes the vault when the repository has no branch yet", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: false, repoHasBranch: false })
    ).toBe("init-push");
  });
  it("adopts a populated repository", () => {
    expect(
      decideReconcileAction({ alreadyInitialized: false, repoHasBranch: true })
    ).toBe("adopt");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/util/reconcile.test.ts`
Expected: FAIL — the old implementation has no `adopt` action and ignores `repoHasBranch`.

- [ ] **Step 3: Rewrite `src/util/reconcile.ts`**

```ts
export type ReconcileAction = "init-push" | "adopt" | "reconnect";

export interface ReconcileInput {
  alreadyInitialized: boolean;
  repoHasBranch: boolean;
}

export type RepoSetupResult =
  | { ok: true }
  | { ok: false; reason: "collisions"; paths: string[] }
  | { ok: false; reason: "unverifiable" };

export function decideReconcileAction(opts: ReconcileInput): ReconcileAction {
  if (opts.alreadyInitialized) return "reconnect";
  if (!opts.repoHasBranch) return "init-push";
  return "adopt";
}
```

Update the doc comment: the vault's contents no longer decide anything — `util/adopt.ts` compares paths.

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run tests/util/reconcile.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Write the failing plugin-level tests**

```ts
// tests/main-adopt.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import GithubRepoSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";
import { __notices, __resetObsidian, __setRequestUrlHandler } from "./mocks/obsidian";

const CONFLICT = Object.assign(new Error("Your local changes to the following files would be overwritten by checkout: a.md"), {
  code: "CheckoutConflictError",
  data: { filepaths: ["a.md"] },
});

function treeHandler(files: Array<[string, string]>, truncated = false) {
  __setRequestUrlHandler((p) =>
    p.url.includes("/git/ref/")
      ? { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: { object: { sha: "c" } } }
      : {
          status: 200,
          headers: {},
          arrayBuffer: new ArrayBuffer(0),
          text: "",
          json: { truncated, tree: files.map(([path, sha]) => ({ path, mode: "100644", type: "blob", sha })) },
        }
  );
}

function makePlugin(opts: {
  files: string[];
  sync: Record<string, unknown>;
}) {
  const plugin = new GithubRepoSyncPlugin({} as any, {} as any);
  plugin.settings = {
    ...DEFAULT_SETTINGS,
    githubToken: "tok",
    githubUsername: "me",
    repoOwner: "me",
    repoName: "notes",
    branch: "trunk",
  };
  (plugin as any).app = {
    vault: { configDir: ".obsidian", getFiles: () => opts.files.map((path) => ({ path })) },
  };
  (plugin as any).setStatus = () => {};
  (plugin as any).makeGitSync = () => ({
    isInitialized: async () => false,
    hasLocalBranch: async () => false,
    hasRemoteBranch: async () => true,
    clone: async () => true,
    initAndPush: async () => {},
    localFileHashes: async () => new Map(),
    ...opts.sync,
  });
  (plugin as any).bootSyncEngine = async () => {};
  (plugin as any).runFullSync = async () => {};
  return plugin;
}

beforeEach(() => __resetObsidian());

describe("initializeRepo", () => {
  it("clones and then syncs when the vault only has the start note", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    let hashed: string[] | null = null;
    let synced = 0;
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      sync: {
        clone: async () => { cloned += 1; return true; },
        localFileHashes: async (paths: string[]) => { hashed = paths; return new Map(); },
      },
    });
    (plugin as any).runFullSync = async () => { synced += 1; };

    expect(await plugin["initializeRepo"]()).toEqual({ ok: true });
    expect(cloned).toBe(1);
    expect(synced).toBe(1);
    expect(hashed).toEqual([]);
    expect(__notices.join(" ")).toContain("uploaded 1 local file");
  });

  it("hashes only the paths the repository also has", async () => {
    treeHandler([["shared.md", "same"], ["only-remote.md", "x"]]);
    let hashed: string[] | null = null;
    const plugin = makePlugin({
      files: ["shared.md", "환영합니다.md"],
      sync: {
        localFileHashes: async (paths: string[]) => { hashed = paths; return new Map([["shared.md", "same"]]); },
      },
    });

    expect(await plugin["initializeRepo"]()).toEqual({ ok: true });
    expect(hashed).toEqual(["shared.md"]);
  });

  it("blocks with the differing paths and does not clone", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let cloned = 0;
    const plugin = makePlugin({
      files: ["a.md"],
      sync: {
        clone: async () => { cloned += 1; return true; },
        localFileHashes: async () => new Map([["a.md", "local-oid"]]),
      },
    });

    expect(await plugin["initializeRepo"]()).toEqual({ ok: false, reason: "collisions", paths: ["a.md"] });
    expect(cloned).toBe(0);
  });

  it("blocks as unverifiable when GitHub truncated the tree", async () => {
    treeHandler([["a.md", "repo-oid"]], true);
    const plugin = makePlugin({ files: ["a.md"], sync: {} });
    expect(await plugin["initializeRepo"]()).toEqual({ ok: false, reason: "unverifiable" });
  });

  it("reports a checkout conflict during clone as collisions", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    const plugin = makePlugin({
      files: ["환영합니다.md"],
      sync: { clone: async () => { throw CONFLICT; } },
    });
    expect(await plugin["initializeRepo"]()).toEqual({ ok: false, reason: "collisions", paths: ["a.md"] });
  });

  it("reconnects without touching the network when already initialised", async () => {
    __setRequestUrlHandler(() => { throw new Error("no network expected"); });
    let booted = 0;
    const plugin = makePlugin({
      files: [],
      sync: { isInitialized: async () => true, hasLocalBranch: async () => true },
    });
    (plugin as any).bootSyncEngine = async () => { booted += 1; };
    expect(await plugin["initializeRepo"]()).toEqual({ ok: true });
    expect(booted).toBe(1);
  });

  it("stops the previous sync engine only when setup succeeds", async () => {
    treeHandler([["a.md", "repo-oid"]]);
    let stopped = 0;
    const okPlugin = makePlugin({ files: ["환영합니다.md"], sync: {} });
    (okPlugin as any).syncQueue = { stop: () => { stopped += 1; }, flushNow: async () => {} };
    await okPlugin["initializeRepo"]();
    expect(stopped).toBe(1);

    stopped = 0;
    const blockedPlugin = makePlugin({
      files: ["a.md"],
      sync: { localFileHashes: async () => new Map([["a.md", "local-oid"]]) },
    });
    treeHandler([["a.md", "repo-oid"]]);
    (blockedPlugin as any).syncQueue = { stop: () => { stopped += 1; }, flushNow: async () => {} };
    await blockedPlugin["initializeRepo"]();
    expect(stopped).toBe(0);
  });
});
```

Also update `tests/main-repo-choice.test.ts`: the three `initializeRepo` stubs return `{ ok: true }` / `{ ok: false, reason: "collisions", paths: ["a.md"] }` instead of booleans, and add:

```ts
it("refuses an existing repository that GitHub cannot find", async () => {
  const plugin = makePlugin();
  plugin.settings.repoOwner = "me";
  plugin.settings.repoName = "old";
  let saved = 0;
  plugin.saveSettings = async () => { saved += 1; };
  (plugin as any).settingsTab = { update: () => {} };
  __setRequestUrlHandler(() => ({
    status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: { message: "Not Found" },
  }));

  await plugin.applyRepoChoice({ kind: "existing", owner: "me", name: "ghost", branch: "main" });

  expect(plugin.settings.repoName).toBe("old");
  expect(saved).toBe(0);
  expect(__notices.join(" ")).toContain("not found");
});
```

- [ ] **Step 6: Run them to verify they fail**

Run: `npx vitest run tests/main-adopt.test.ts tests/main-repo-choice.test.ts`
Expected: FAIL — `initializeRepo` still returns a boolean, `applyRepoChoice` accepts a 404, and no `adopt` path exists.

- [ ] **Step 7: Implement `initializeRepo` and `applyRepoChoice` in `src/main.ts`**

Replace the whole `initializeRepo` with the three-way version; add `resetSyncEngine()`; extract the blocked UI into a private method.

```ts
private async initializeRepo(): Promise<RepoSetupResult> {
  if (!this.isConnected()) throw new Error("Connect your GitHub account first.");

  this.setStatus("connecting");
  const sync = this.makeGitSync();
  const files = this.syncableFiles();
  const alreadyInitialized = (await sync.isInitialized()) && (await sync.hasLocalBranch());
  const action = decideReconcileAction({
    alreadyInitialized,
    repoHasBranch: await sync.hasRemoteBranch(),
  });

  if (action === "reconnect") {
    await this.rebootSyncEngine();
    return { ok: true };
  }

  if (action === "init-push") {
    await sync.initAndPush(files);
    new Notice(`Initialised ${this.settings.repoOwner}/${this.settings.repoName}.`);
    await this.rebootSyncEngine();
    return { ok: true };
  }

  return await this.adoptRepository(sync, files);
}
```

`adoptRepository(sync, files)`:
1. `const remote = await listRepoFiles(token, owner, name, this.settings.branch)` — the branch from settings, never a literal `main`.
2. `const shared = files.filter((path) => remote.files.has(path))` — hash only shared paths.
3. `const local = await sync.localFileHashes(shared)`.
4. `const plan = planAdoption({ remote: remote.files, local, truncated: remote.truncated })`.
5. `plan.action === "block"` → `this.setStatus("error", plan.reason === "collisions" ? "files differ" : "unverifiable")` and return the mapped `RepoSetupResult`.
6. Clone in a `try`: `checkoutConflictPaths(err)` non-null → same `collisions` result with those paths; otherwise rethrow.
7. `cloned === false` (branch vanished) → `initAndPush(files)` + `Initialised …` notice.
8. `cloned === true` → `rebootSyncEngine()`, then `if (localOnly.length > 0) await this.runFullSync()`. Notice: `` `Cloned ${owner}/${name} and uploaded ${n} local file(s).` `` when `n > 0`, else `` `Cloned ${owner}/${name}.` ``. `localOnly = files.filter((path) => !remote.files.has(path))`.
9. `this.setStatus("idle"); return { ok: true };`

`rebootSyncEngine()` = `this.resetSyncEngine(); await this.bootSyncEngine(); this.setStatus("idle")`, where

```ts
private resetSyncEngine(): void {
  this.syncQueue?.stop();
  this.syncQueue = null;
  this.gitSync = null;
}
```

`disconnect()` calls `this.resetSyncEngine()` instead of its inline stop/null lines.

`applyRepoChoice` changes: after `getRepo`, `if (!repo) throw new Error(\`Repository ${owner}/${name} was not found, or you do not have access to it.\`)`; then

```ts
const result = await this.initializeRepo();
if (result.ok) {
  await this.saveSettings();
} else {
  Object.assign(this.settings, previous);
  this.showBlocked(result, `${selection.repoOwner}/${selection.repoName}`);
}
```

The `catch` keeps restoring `previous` and showing the Notice; `finally` keeps `refreshSettingsTab()`.

`showBlocked(result, repo)` opens `new ReconcileBlockedModal(this.app, { repo, reason: result.reason, paths: result.reason === "collisions" ? result.paths : [], onChooseAnother: () => this.openRepoPicker() })`.

- [ ] **Step 8: Create `src/ui/reconcile-modal.ts`**

`onOpen` renders: heading `Cannot merge this repository`; for `collisions`, a paragraph `` `These paths have different content here and in ${repo}:` `` then a `ul` (class `github-repo-sync-blocked-paths`) with the first 50 paths and a `…and N more` line; for `unverifiable`, `` `GitHub reports a truncated file listing for ${repo}, so the plugin cannot check every path safely.` ``. Then, in both cases, `Nothing was changed.` and `Files that exist only in your vault — including the note Obsidian creates for a new vault — are not a problem: they are uploaded after a clone.` and one CTA button `Choose another repository` that closes the modal and calls `onChooseAnother`.

- [ ] **Step 9: Add the blocked-path style**

In `styles.css` under `/* Repo picker */`:

```css
.github-repo-sync-blocked-paths {
  max-height: 30vh;
  overflow: auto;
  font-family: var(--font-monospace);
}
```

- [ ] **Step 10: Run the suites, typecheck, and build**

Run: `npm test && npm run typecheck && npm run build`
Expected: all pass — 8 tests in `tests/main-adopt.test.ts`, existing suites green.

- [ ] **Step 11: Manual check (blocked modal, welcome note)**

In Obsidian: create a vault (so `Welcome.md` exists), pick an existing repository whose only file is `README.md`. Expected: it clones, then uploads `Welcome.md`; the repository shows both files. Then rename a repository file to collide with a vault note and pick it again: the modal lists the colliding path, the previous repository stays selected, and nothing is written.

- [ ] **Step 12: Commit**

```bash
git add src/util/reconcile.ts src/ui/reconcile-modal.ts src/main.ts styles.css tests/util/reconcile.test.ts tests/main-adopt.test.ts tests/main-repo-choice.test.ts
git commit -m "feat(adopt): clone populated repos when no path collides"
```

---

### Task 5: Settings actions and picker affordances

**Files:**
- Modify: `src/ui/repo-row.ts`
- Modify: `src/ui/settings-tab.ts`
- Modify: `src/ui/repo-picker-modal.ts`
- Modify: `src/main.ts` (one line: `openRepoPicker` signature)
- Modify: `styles.css`
- Test: `tests/ui/repo-row.test.ts`

**Interfaces:**
- Consumes: `RepoPickerView`, `DEFAULT_REPO_PICKER_VIEW` from `./repo-picker-state`; `RepoSetupResult` (Task 4).
- Produces:
  - `interface RepositoryRowAction { label: string; view: RepoPickerView }`
  - `repositoryRow(settings): { description: string; actions: RepositoryRowAction[] }` (replaces `buttonLabel`)
  - `GithubRepoSyncPlugin#openRepoPicker(view?: RepoPickerView)`
  - `RepoPickerModal` constructor third argument `initialView: RepoPickerView = DEFAULT_REPO_PICKER_VIEW`

- [ ] **Step 1: Replace `tests/ui/repo-row.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { repositoryRow } from "../../src/ui/repo-row";

describe("repositoryRow", () => {
  it("offers the two ways to get a repository when none is chosen", () => {
    expect(repositoryRow({ repoOwner: "", repoName: "", branch: "main" })).toEqual({
      description: "No repository selected yet. Reuse one you already have, or create a new one.",
      actions: [
        { label: "Use an existing repository", view: "existing" },
        { label: "Create a new repository", view: "create" },
      ],
    });
  });

  it("shows the repo and a change action when one is chosen", () => {
    expect(repositoryRow({ repoOwner: "me", repoName: "notes", branch: "main" })).toEqual({
      description: "github.com/me/notes (branch: main)",
      actions: [{ label: "Change repository", view: "existing" }],
    });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/ui/repo-row.test.ts`
Expected: FAIL — the returned object still has `buttonLabel`.

- [ ] **Step 3: Rewrite `src/ui/repo-row.ts`**

Keep the signature and the `chosen` check; return the `actions` array exactly as tested.

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run tests/ui/repo-row.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Render the actions in `src/ui/settings-tab.ts`**

Replace the single `addButton` with a loop over `repoRow.actions`; the first action gets `.setCta()` when no repository is chosen (compute `const chosen = Boolean(s.repoOwner && s.repoName)`). Each button calls `this.plugin.openRepoPicker(action.view)`.

- [ ] **Step 6: Wire the view through `src/main.ts` and the modal**

`openRepoPicker(view: RepoPickerView = DEFAULT_REPO_PICKER_VIEW)` passes `view` as the modal's third argument; `RepoPickerModal` stores it and uses it to seed `this.view` in `onOpen` (`private view: RepoPickerView = DEFAULT_REPO_PICKER_VIEW` stays as the field default, assigned from the constructor argument). Update the settings description paragraph to say the vault maps to the repository root and files that exist only in the vault are uploaded.

- [ ] **Step 7: Add the row action and manual entry to `src/ui/repo-picker-modal.ts`**

Row: keep the whole-row click; put the title + branch text inside a `div.github-repo-sync-repo-main`, then append a `button` with text `Use this repository` (class `github-repo-sync-repo-action`) whose click calls `stopPropagation()` then `void this.choose(item)`.

Existing panel: below the search setting add

```ts
new Setting(container)
  .setName("Use a repository not listed")
  .setDesc("Type the owner and repository name.")
  .addText((text) => text.setPlaceholder("owner").onChange((v) => { owner = v.trim(); }))
  .addText((text) => text.setPlaceholder("repository").onChange((v) => { name = v.trim(); }))
  .addButton((button) =>
    button.setButtonText("Use").onClick(() => {
      if (!owner || !name) return;
      void this.chooseManual(owner, name);
    })
  );
```

with `private async chooseManual(owner: string, name: string)` calling `this.opts.onChoose({ kind: "existing", owner, name, branch: "main" })` then `this.close()` (the real default branch overwrites `"main"` in `applyRepoChoice`).

- [ ] **Step 8: Lay the row out and style the action**

In `styles.css`, extend the repo row rules:

```css
.github-repo-sync-repo-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.github-repo-sync-repo-main {
  flex: 1 1 auto;
  min-width: 0;
}
```

(drop the old `padding`/`border-radius`/`cursor` declarations from the duplicate rule; keep one `.github-repo-sync-repo-row` block).

- [ ] **Step 9: Run everything**

Run: `npm test && npm run typecheck && npm run build`
Expected: all pass.

- [ ] **Step 10: Manual check (the two decisions are visible)**

In Obsidian with no repository selected: the Repository row shows `No repository selected yet. Reuse one you already have, or create a new one.` with **Use an existing repository** (accent) and **Create a new repository**. The first opens the picker on the existing view, the second on the create view. With a repository selected, one **Change repository** button remains. Each row shows **Use this repository**; the manual owner/name pair selects a repository that is not in the list and refuses a nonexistent one with a notice.

- [ ] **Step 11: Commit**

```bash
git add src/ui/repo-row.ts src/ui/settings-tab.ts src/ui/repo-picker-modal.ts src/main.ts styles.css tests/ui/repo-row.test.ts
git commit -m "feat(ui): separate existing vs new repository and show a per-row action"
```

---

### Task 6: Document the behaviour

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: the shipped behaviour from Tasks 1–5.
- Produces: user-facing docs only.

- [ ] **Step 1: Rewrite "Choosing a repository"**

State the two settings buttons and their views; the row's **Use this repository** button; the manual owner/name pair; and the sentence that the vault maps to the repository root. Keep the "use a repository for your notes, not for code" warning, reworded to point at path collisions rather than "both sides have content".

- [ ] **Step 2: Rewrite "First-time behaviour"**

New table:

| Repository | Vault | What happens |
|---|---|---|
| New, or no commits yet | anything | Your vault becomes the first snapshot. |
| Has content | files the repository does not have | The repository is cloned, then your extra files — including the note Obsidian creates for a new vault — are uploaded. |
| Has content | a file with different content at the same path | **Stopped.** Nothing is changed; the modal lists the conflicting paths. |

Add the paragraph: Obsidian writes a start note (`Welcome.md`, `환영합니다.md`, …) into every new vault; it is a vault-only file and is uploaded, never deleted. Say the plugin compares file contents path by path before cloning and never overwrites.

- [ ] **Step 3: Update "Adding another device"**

Replace "use an empty vault … the plugin stops rather than overwrite them" with: pick the same repository; the notes are cloned in, and files that exist only on the new device are uploaded. Files with different content at the same path stop the setup and are listed.

- [ ] **Step 4: Update troubleshooting and FAQ**

- Replace the troubleshooting entry `"This repository already has content and this vault is not empty"` with `"Cannot merge this repository"` — explain the listed paths, that nothing was changed, and the two ways out (rename or move the listed local files into the vault after connecting, or choose another repository).
- FAQ "Can I use a vault that already has notes?" → yes on any device; the plugin merges; paths with different content are refused and listed.
- FAQ "What happens to Obsidian's welcome note?" → it is uploaded like any other note.

- [ ] **Step 5: Verify the README matches the code**

Run: `rg -n "Open an empty vault|already has content and this vault|refuses to start when both" README.md src`
Expected: no matches — the old wording is gone from both docs and source.

- [ ] **Step 6: Commit**

```bash
git add README.md
git commit -m "docs: explain adopting an existing repository and the start note"
```

---

## Self-Review

**Spec coverage:** collision rule → Task 1; remote listing → Task 2; local fingerprints, mobile paths, cleanup → Task 3; three-way decision, outcome type, clone-then-upload, blocked modal, 404 refusal, engine reset → Task 4; settings actions, picker row button, manual entry → Task 5; README → Task 6. Non-goals respected: no file deletion, no locale-specific name matching, sync engine untouched apart from `localFileHashes` and `rmdir`.

**Type consistency:** `RepoSetupResult` is defined once in `util/reconcile.ts` and consumed by `main.ts` and the modal's info type; `planAdoption` returns `AdoptionPlan`; `listRepoFiles` returns `RepoTree` whose `files` map is exactly `AdoptionInput.remote`; `localFileHashes` returns the map assigned to `AdoptionInput.local`; `repositoryRow` returns `actions` and `settings-tab` iterates the same field.

**Review Focus tests:** not-`main` branch (Task 4, settings carry `trunk`); identical bytes vs different OID (Task 1); checkout race (Tasks 3, 4); large vaults hash only shared paths (Task 4); mobile base-less hashing (Task 3); failed clone leaves no `.git` (Task 3).
