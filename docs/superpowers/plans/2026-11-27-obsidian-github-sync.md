# GitHub Repo Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an Obsidian plugin that syncs the whole vault through a user-chosen private GitHub repo, on desktop and mobile, with a ribbon sync icon and a conflict UI.

**Architecture:** Pure-JS `isomorphic-git` over an Obsidian `DataAdapter` fs bridge, GitHub Device Flow for auth, a searchable repo picker (choose existing or create a new private repo), and a debounced single-flight sync queue. Pure logic is isolated into testable modules; Obsidian UI is thin glue.

**Tech Stack:** TypeScript, esbuild, `isomorphic-git`, `buffer`, Obsidian API (`requestUrl`, `DataAdapter`, `Plugin`), `vitest` for unit/integration tests.

**Spec:** `docs/superpowers/specs/2026-11-27-obsidian-github-sync-design.md`

## Global Constraints

- Plugin id `obsidian-github-sync`; display name `GitHub Repo Sync`; `manifest.json` `minAppVersion` `"1.0.0"`, `isDesktopOnly` `false`.
- OAuth scope is exactly `repo`. Device Flow endpoints: `https://github.com/login/device/code`, `https://github.com/login/oauth/access_token`; API base `https://api.github.com`.
- HTTP goes through **one** wrapper over Obsidian `requestUrl`. Never `fetch`, never `axios`.
- Never `require('fs')`; never touch Node globals at runtime. `Buffer` comes from `src/buffer-shim.ts`, which must be the **first import** in `main.ts`.
- GitHub token is persisted only via `saveData()`. The plugin's own `data.json` must never be synced.
- Local side is the **whole vault** (vault root ↔ repo root). No local-path setting.
- Branch = the repo's `default_branch`; newly created repos use `"main"`.
- Create-new repos are created **under the authenticated user only** (`POST /user/repos`), private, `auto_init:false`.
- Default debounce is `3000` ms. Default exclusion excludes the whole config dir unless the user opts in.
- License is MIT. README is written in **English**.
- Targets Windows, macOS, Linux, Android, iOS with identical behavior; no OS-specific code paths.
- Default exclusions also drop OS junk (`.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `*.tmp`, `.trash/*`, `.Trash/*`).
- Periodic sync default is 5 minutes (`syncIntervalMinutes`); sync on focus/resume default on.
- `sync` auto-retries fetch→merge→push up to 3 times on push rejection.
- One unsyncable path must never abort a sync: skip it, warn, continue.

## Review Focus

Uncovered inputs/conditions most likely to bite a real user; each is pinned by a test in the task named:

1. **Non-empty repo × non-empty vault must BLOCK** and never overwrite notes — Task 4 (decision) + Task 17 (wiring).
2. **The token must never be staged, committed, or pushed**, including when the plugin folder is renamed — Task 3 (patterns) + Task 11 (staging reconciles against the index).
3. **Mobile safety:** no `require('fs')`, no Node globals; `Buffer` shim first — Task 1 (import order test) + Task 9 (fs via adapter only).
4. **Empty-repo detection must not misfire:** empty → init+push; any commit (even an auto-init README) → clone — Task 4 + Task 10.
5. **Deletions/renames remove files from the git index**, so the remote mirrors the vault — Task 11.
6. **Case-only filename collision** (`Note.md`/`note.md`, illegal on Windows/macOS) must be skipped with a warning, never silently duplicated — Task 3 + Task 11.
7. **Two devices pushing at once** must auto-retry fetch→merge→push, not surface a hard error — Task 11.

---

## File Structure

- `src/buffer-shim.ts` — installs global `Buffer`; first import.
- `src/constants.ts` — `CLIENT_ID` (build-injected), endpoints, ids, defaults.
- `src/types.ts` — settings + domain types.
- `src/http.ts` — the single `requestUrl` wrapper (`httpRequest`).
- `src/util/repo-name.ts` — `vaultNameToRepoName`.
- `src/util/exclude.ts` — glob matching + default patterns.
- `src/util/reconcile.ts` — pure first-sync decision.
- `src/util/conflict-diff.ts` — pure line diff.
- `src/util/repo-filter.ts` — repo list mapping/filtering.
- `src/auth/github-device.ts` — Device Flow.
- `src/github/api.ts` — REST client.
- `src/sync/fs-adapter.ts` — `DataAdapter` → isomorphic-git fs.
- `src/sync/git-sync.ts` — all git operations.
- `src/sync/queue.ts` — debounce + single-flight.
- `src/ui/status-bar.ts`, `src/ui/conflict-modal.ts`, `src/ui/repo-picker-modal.ts`, `src/ui/settings-tab.ts`.
- `src/main.ts` — plugin entry.
- `tests/mocks/obsidian.ts` — runtime mock of the `obsidian` module for vitest.
- `manifest.json`, `versions.json`, `styles.css`, `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`, `.github/workflows/release.yml`, `README.md`.

---

### Task 1: Scaffold, build, and test harness

**Files:**
- Create: `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.ts`, `manifest.json`, `versions.json`, `.gitignore`, `.env.example`
- Create: `src/buffer-shim.ts`, `src/constants.ts`, `src/types.ts`, `src/main.ts`, `styles.css`
- Create: `tests/mocks/obsidian.ts`
- Test: `tests/scaffold.test.ts`

**Interfaces:**
- Produces: `main.js` build output; `CLIENT_ID: string`; `DEFAULT_BRANCH = "main"`; `SYNC_DEBOUNCE_MS = 3000`; `PLUGIN_ID = "obsidian-github-sync"`; `GITHUB_API_BASE`, `GITHUB_DEVICE_URL`, `GITHUB_TOKEN_URL`; `PluginSettings`, `DEFAULT_SETTINGS`, `SyncStatus`, `ConflictFile`, `SyncResult`, `GitHubUser`, `GitHubRepo`, `DeviceFlowResponse`; a default-export `GithubRepoSyncPlugin extends Plugin`.
- Produces (test infra): `tests/mocks/obsidian.ts` exporting `requestUrl`, `Notice`, `Plugin`, `PluginSettingTab`, `Setting`, `Modal`, plus `__setRequestUrlHandler(fn)`, `__resetObsidian()`.
- `vitest.config.ts` aliases `obsidian` → `tests/mocks/obsidian.ts`, `environment: "node"`.

- [ ] **Step 1: Write the failing test**

`tests/scaffold.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CLIENT_ID, DEFAULT_BRANCH, PLUGIN_ID } from "../src/constants";

describe("scaffold", () => {
  it("exposes build-injected constants", () => {
    expect(PLUGIN_ID).toBe("obsidian-github-sync");
    expect(DEFAULT_BRANCH).toBe("main");
    expect(typeof CLIENT_ID).toBe("string");
  });
  it("imports the buffer shim before anything else in main.ts", () => {
    const src = readFileSync("src/main.ts", "utf8");
    const firstImport = src.split("\n").find((l) => l.startsWith("import"));
    expect(firstImport).toContain("buffer-shim");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/scaffold.test.ts`
Expected: FAIL — cannot resolve `../src/constants`.

- [ ] **Step 3: Create the scaffold**

`src/buffer-shim.ts`:
```ts
import { Buffer as NodeBuffer } from "buffer";
if (typeof globalThis.Buffer === "undefined") {
  (globalThis as unknown as { Buffer: typeof NodeBuffer }).Buffer = NodeBuffer;
}
export {};
```
`src/constants.ts`: `declare const __CLIENT_ID__: string;` then export `CLIENT_ID = __CLIENT_ID__` and the literals above.
`src/types.ts`, `src/main.ts` (minimal `Plugin` that registers nothing yet, `import "./buffer-shim";` as the first line), `styles.css` (empty placeholder), `manifest.json` (id/name/version `0.1.0`/minAppVersion `1.0.0`/isDesktopOnly `false`), `versions.json` (`{"0.1.0":"1.0.0"}`), `.gitignore` (`node_modules/`, `main.js`, `.env`, `*.log`), `.env.example` (`CLIENT_ID=`).
`package.json`: scripts `dev`/`build` (esbuild), `test` (`vitest run`), `typecheck` (`tsc --noEmit`); deps `isomorphic-git`, `buffer`; devDeps `obsidian`, `esbuild`, `typescript`, `tslib`, `vitest`, `@types/node`.
`esbuild.config.mjs`: bundles `src/main.ts` → `main.js`, `format: "cjs"`, `external: ["obsidian", "electron"]`, `define: { __CLIENT_ID__: JSON.stringify(process.env.CLIENT_ID ?? "") }`.
`tests/mocks/obsidian.ts`: minimal classes + requestUrl delegated to a settable handler, plus `__setRequestUrlHandler`/`__resetObsidian`.

- [ ] **Step 4: Run tests + typecheck + build**

Run: `npx vitest run tests/scaffold.test.ts && npx tsc --noEmit && npm run build`
Expected: test PASS, no type errors, `main.js` written.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: scaffold plugin, build, and test harness"
```

---

### Task 2: Repo-name derivation

**Files:**
- Create: `src/util/repo-name.ts`
- Test: `tests/util/repo-name.test.ts`

**Interfaces:**
- Produces: `vaultNameToRepoName(vaultName: string): string`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { vaultNameToRepoName } from "../../src/util/repo-name";

describe("vaultNameToRepoName", () => {
  it("prefixes obsidian- and slugifies", () => {
    expect(vaultNameToRepoName("My Notes")).toBe("obsidian-my-notes");
    expect(vaultNameToRepoName("Work/Vault 2")).toBe("obsidian-work-vault-2");
  });
  it("collapses runs and trims dashes", () => {
    expect(vaultNameToRepoName("  __Hello--World__ ")).toBe("obsidian-hello-world");
  });
  it("falls back when the name has no alphanumerics", () => {
    expect(vaultNameToRepoName("***")).toBe("obsidian-vault");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/util/repo-name.test.ts` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement `vaultNameToRepoName`**

Lowercase, replace every run of non-`[a-z0-9]` with `-`, trim leading/trailing `-`; if empty, use `vault`; return `obsidian-<slug>`.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run tests/util/repo-name.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/util/repo-name.ts tests/util/repo-name.test.ts
git commit -m "feat: derive repo name from vault name"
```

---

### Task 3: Exclusion patterns and cross-platform path safety

**Files:**
- Create: `src/util/exclude.ts`, `src/util/path-safety.ts`
- Test: `tests/util/exclude.test.ts`, `tests/util/path-safety.test.ts`

**Interfaces:**
- Produces: `matchesGlob(path: string, pattern: string): boolean`; `isExcluded(path: string, patterns: string[]): boolean`; `defaultExcludePatterns(configDir: string, includeConfig: boolean): string[]`.
- Exclude rule: `includeConfig` false → exclude `<configDir>`, `<configDir>/*`; true → exclude only `<configDir>/workspace`, `<configDir>/workspace.json`, `<configDir>/plugins/*/data.json`. **Always** exclude `.git`, `.git/*`, and OS junk (`.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `*.tmp`, `.trash/*`, `.Trash/*`, with nested forms). `*` matches any characters including `/`.
- Produces: `type UnsafeKind = "case-collision" | "windows-invalid" | "non-nfc"`; `interface UnsafePath { path: string; kind: UnsafeKind; detail: string }`; `findUnsafePaths(paths: string[]): UnsafePath[]`.
- `findUnsafePaths` flags (a) two paths equal after lowercasing, (b) names containing `<>:"|?*`, ending in `.`/space, or matching reserved Windows names (`con`, `prn`, `aux`, `nul`, `com1`..`com9`, `lpt1`..`lpt9`), (c) paths not equal to their `String.prototype.normalize("NFC")`.

- [ ] **Step 1: Write the failing tests**

`tests/util/exclude.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { isExcluded, defaultExcludePatterns } from "../../src/util/exclude";

describe("exclusions", () => {
  it("excludes the whole config dir by default", () => {
    const p = defaultExcludePatterns(".obsidian", false);
    expect(isExcluded(".obsidian/app.json", p)).toBe(true);
    expect(isExcluded("notes/a.md", p)).toBe(false);
  });
  it("keeps config but drops volatile files when opted in", () => {
    const p = defaultExcludePatterns(".obsidian", true);
    expect(isExcluded(".obsidian/app.json", p)).toBe(false);
    expect(isExcluded(".obsidian/plugins/obsidian-github-sync/data.json", p)).toBe(true);
  });
  it("always excludes .git and OS junk", () => {
    const p = defaultExcludePatterns(".obsidian", false);
    expect(isExcluded(".git/config", p)).toBe(true);
    expect(isExcluded("sub/.DS_Store", p)).toBe(true);
    expect(isExcluded("Thumbs.db", p)).toBe(true);
  });
});
```
`tests/util/path-safety.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { findUnsafePaths } from "../../src/util/path-safety";

it("flags case-only collisions", () => {
  const kinds = findUnsafePaths(["Note.md", "note.md"]).map((u) => u.kind);
  expect(kinds).toContain("case-collision");
});
it("flags Windows-invalid names", () => {
  expect(findUnsafePaths(["a:b.md"])[0].kind).toBe("windows-invalid");
  expect(findUnsafePaths(["CON.md"])[0].kind).toBe("windows-invalid");
  expect(findUnsafePaths(["trailing. "])[0].kind).toBe("windows-invalid");
});
it("flags non-NFC names and passes clean paths", () => {
  const nfd = "cafe\u0301.md"; // e + combining acute
  expect(findUnsafePaths([nfd])[0].kind).toBe("non-nfc");
  expect(findUnsafePaths(["notes/ok.md"])).toEqual([]);
});
```

- [ ] **Step 2: Run them and watch them fail** — `npx vitest run tests/util/exclude.test.ts tests/util/path-safety.test.ts`.

- [ ] **Step 3: Implement** `src/util/exclude.ts` (matchesGlob: escape regex metachars, `*` → `.*`, anchored; compose both rule sets plus `.git`, `.git/*`, OS junk) and `src/util/path-safety.ts` (`findUnsafePaths` per the interface above).

- [ ] **Step 4: Run them and watch them pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: exclusions and cross-platform path safety"`

---

### Task 4: First-sync reconciliation decision

**Files:**
- Create: `src/util/reconcile.ts`
- Test: `tests/util/reconcile.test.ts`

**Interfaces:**
- Produces: `type ReconcileAction = "init-push" | "clone" | "block" | "reconnect"`; `decideReconcileAction(opts: { alreadyInitialized: boolean; repoExists: boolean; repoIsEmpty: boolean; vaultHasFiles: boolean }): ReconcileAction`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { decideReconcileAction } from "../../src/util/reconcile";

const base = { alreadyInitialized: false, repoExists: true, repoIsEmpty: false, vaultHasFiles: true };

describe("decideReconcileAction", () => {
  it("reconnects when already initialised", () => {
    expect(decideReconcileAction({ ...base, alreadyInitialized: true })).toBe("reconnect");
  });
  it("init+push for a new repo", () => {
    expect(decideReconcileAction({ ...base, repoExists: false })).toBe("init-push");
  });
  it("init+push for an empty repo", () => {
    expect(decideReconcileAction({ ...base, repoIsEmpty: true })).toBe("init-push");
  });
  it("clones a populated repo into an empty vault", () => {
    expect(decideReconcileAction({ ...base, vaultHasFiles: false })).toBe("clone");
  });
  it("blocks when both sides have content (never overwrite)", () => {
    expect(decideReconcileAction(base)).toBe("block");
  });
});
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement `decideReconcileAction`** in the order: `alreadyInitialized` → `reconnect`; `!repoExists || repoIsEmpty` → `init-push`; `!vaultHasFiles` → `clone`; else `block`.

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: first-sync reconciliation decision"`

---

### Task 5: Conflict line diff

**Files:**
- Create: `src/util/conflict-diff.ts`
- Test: `tests/util/conflict-diff.test.ts`

**Interfaces:**
- Produces: `type DiffLine = { kind: "same" | "removed" | "added"; text: string }`; `diffLines(ours: string, theirs: string): DiffLine[]`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { diffLines } from "../../src/util/conflict-diff";

describe("diffLines", () => {
  it("marks unchanged, removed and added lines", () => {
    const d = diffLines("a\nb\nc\n", "a\nx\nc\n");
    expect(d).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
  it("handles empty sides", () => {
    expect(diffLines("", "")).toEqual([]);
    expect(diffLines("only\n", "")).toEqual([{ kind: "removed", text: "only" }]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement `diffLines`** with a simple LCS over trimmed-newline line arrays; emit `same`/`removed`/`added`. (Signature + tests are the contract; the LCS algorithm is the implementer's.)

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: conflict line diff"`

---

### Task 6: Repo list mapping and filtering

**Files:**
- Create: `src/util/repo-filter.ts`
- Test: `tests/util/repo-filter.test.ts`

**Interfaces:**
- Produces: `interface RepoItem { fullName: string; owner: string; name: string; private: boolean; defaultBranch: string; updatedAt: string }`; `toRepoItems(repos: GitHubRepo[]): RepoItem[]`; `filterRepoItems(items: RepoItem[], query: string): RepoItem[]`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { toRepoItems, filterRepoItems } from "../../src/util/repo-filter";

const raw = [
  { full_name: "me/a-notes", owner: { login: "me" }, name: "a-notes", private: true, default_branch: "main", updated_at: "2024-01-01T00:00:00Z", permissions: { push: true } },
  { full_name: "org/shared", owner: { login: "org" }, name: "shared", private: false, default_branch: "master", updated_at: "2024-05-01T00:00:00Z", permissions: { push: true } },
  { full_name: "me/readonly", owner: { login: "me" }, name: "readonly", private: true, default_branch: "main", updated_at: "2024-03-01T00:00:00Z", permissions: { push: false } },
];

describe("repo list", () => {
  it("keeps pushable repos, newest first", () => {
    expect(toRepoItems(raw as any).map((r) => r.fullName)).toEqual(["org/shared", "me/a-notes"]);
  });
  it("filters case-insensitively on full name", () => {
    const items = toRepoItems(raw as any);
    expect(filterRepoItems(items, "A-NOTES").map((r) => r.fullName)).toEqual(["me/a-notes"]);
    expect(filterRepoItems(items, "").length).toBe(2);
  });
});
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement `toRepoItems`** (filter `permissions.push === true`, sort `updated_at` desc) and `filterRepoItems` (substring, case-insensitive).

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: repo list mapping and filtering"`

---

### Task 7: GitHub REST client

**Files:**
- Create: `src/http.ts`, `src/github/api.ts`
- Test: `tests/github/api.test.ts`
- Modify: `src/types.ts` (add `permissions`/`owner`/`default_branch`/`updated_at` fields to `GitHubRepo`)

**Interfaces:**
- Produces: `httpRequest(params): Promise<RequestUrlResponse>` (wraps Obsidian `requestUrl`).
- Produces: `getAuthenticatedUser(token): Promise<GitHubUser>`; `listRepos(token, opts?: { page?: number }): Promise<GitHubRepo[]>`; `getRepo(token, owner, name): Promise<GitHubRepo | null>`; `createRepo(token, name, description): Promise<GitHubRepo>`; `repoExists(token, owner, name): Promise<boolean>`.
- `listRepos` calls `GET /user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=100&page=<n>` and paginates until a page returns fewer than 100.
- `createRepo` calls `POST /user/repos` with `{ name, description, private: true, auto_init: false }`.
- `getRepo` returns `null` on 404, throws on other ≥400.

- [ ] **Step 1: Write the failing test** — using `__setRequestUrlHandler` from the obsidian mock, assert:
```ts
// getAuthenticatedUser -> GET /user
// getRepo 404 -> null ; 200 -> object
// createRepo body has private:true, auto_init:false, and hits POST /user/repos
// listRepos: page 1 returns 100 items -> requests page 2; page 2 returns 3 -> total 103, stops
// any >=400 (non-404) throws Error with the status
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement `http.ts` and `github/api.ts`** with an internal `ghFetch` that sets `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, and throws on `status >= 400`.

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: GitHub REST client and http wrapper"`

---

### Task 8: GitHub Device Flow

**Files:**
- Create: `src/auth/github-device.ts`
- Test: `tests/auth/github-device.test.ts`

**Interfaces:**
- Consumes: `httpRequest`, `CLIENT_ID`, `GITHUB_DEVICE_URL`, `GITHUB_TOKEN_URL`.
- Produces: `requestDeviceCode(): Promise<DeviceFlowResponse>`; `pollForToken(deviceCode: string, intervalSeconds: number, expiresInSeconds: number, sleep?: (ms: number) => Promise<void>): Promise<string>`.
- `pollForToken` handles `authorization_pending` (keep polling), `slow_down` (increase interval by 5s), `expired_token` (throw), `access_denied` (throw), success (`access_token`). The injected `sleep` keeps tests instant.

- [ ] **Step 1: Write the failing test**
```ts
// requestDeviceCode posts scope=repo and client_id=CLIENT_ID, returns the JSON.
// pollForToken: pending -> slow_down -> success resolves the token.
// pollForToken: expired_token rejects with /expired/i.
// pollForToken: access_denied rejects with /denied/i.
// (pass a fake sleep that records requested delays)
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement** the two functions with the state handling above.

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: GitHub device flow auth"`

---

### Task 9: fs adapter over DataAdapter

**Files:**
- Create: `src/sync/fs-adapter.ts`
- Create (test helper): `tests/helpers/memory-adapter.ts`
- Test: `tests/sync/fs-adapter.test.ts`

**Interfaces:**
- Produces: `createFsAdapter(adapter: DataAdapter, vaultPath: string): { promises: FsLike }` where `FsLike` provides `readFile`, `writeFile`, `unlink`, `readdir`, `mkdir`, `rmdir`, `stat`, `lstat`, `readlink`, `symlink`, `chmod`. Paths handed in are **absolute** (prefixed by `vaultPath`); the adapter receives vault-relative paths. When `vaultPath` is `""` (mobile) paths pass through unchanged.
- `tests/helpers/memory-adapter.ts` implements `readBinary`/`write`/`writeBinary`/`remove`/`list`/`mkdir`/`stat` over an in-memory map.

- [ ] **Step 1: Write the failing test** (in-memory adapter, `vaultPath: "/vault"`):
```ts
// writeFile("/vault/a.txt", "hi") then readFile("/vault/a.txt", {encoding:"utf8"}) === "hi"
// readFile of a missing path rejects with .code === "ENOENT"
// writeFile creates missing parent dirs
// readdir("/vault") lists children
// stat("/vault") is a directory; stat("/vault/missing") rejects // code ENOENT
// with vaultPath "" the same calls work with relative paths
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement `createFsAdapter`** (mirror the Node-style `code` errors isomorphic-git inspects).

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: DataAdapter fs bridge"`

---

### Task 10: GitSync — init, clone, push

**Files:**
- Create: `src/sync/git-sync.ts`
- Create (test helper): `tests/helpers/local-remote.ts`
- Test: `tests/sync/git-sync.basic.test.ts`

**Interfaces:**
- Produces: `interface GitSyncOptions { adapter: DataAdapter; vaultPath: string; token: string; username: string; repoName: string; branch: string; fs?: FsLike; http?: HttpClient; remoteUrl?: string }` and `class GitSync { constructor(opts: GitSyncOptions); isInitialized(): Promise<boolean>; hasLocalBranch(): Promise<boolean>; clone(): Promise<boolean>; initAndPush(files: string[]): Promise<void>; }`.
- Default `fs` = `createFsAdapter(adapter, vaultPath)`; default `remoteUrl` = `https://github.com/<username>/<repoName>.git`; default `http` = the `requestUrl` client from `src/http.ts`.
- `clone()` returns `true` when the remote had commits (local branch exists afterwards), `false` for an empty remote.
- `initAndPush()` is idempotent (safe to retry) and creates `refs/heads/<branch>` even for an empty vault.

**Test helper:** `tests/helpers/local-remote.ts` creates two temp dirs (`work`, `remote`), an in-memory or Node-fs-backed adapter for `work`, and returns a `GitSync` whose `fs` is Node's `fs` and `remoteUrl` is the `remote` dir path (no network). It exposes helpers to seed the remote (`git init` + commit + another `GitSync`) and to read remote file contents.

- [ ] **Step 1: Write the failing test**
```ts
// initAndPush(files) on an empty remote creates <branch> and pushes the files.
// clone() into a fresh work dir returns true and materialises the files.
// clone() of an empty remote returns false; initAndPush then succeeds.
// initAndPush is idempotent: calling it twice does not throw and leaves one tip.
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement** the three methods plus a private `gitOpts()`/`netOpts()` split (author identity, `onAuth` supplying `{ username, password: token }`).

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: git init, clone, push"`

---

### Task 11: GitSync — sync, staging, merge, conflicts

**Files:**
- Modify: `src/sync/git-sync.ts`
- Test: `tests/sync/git-sync.sync.test.ts`

**Interfaces:**
- Adds: `sync(changed: string[]): Promise<SyncResult>`; `pull(): Promise<ConflictFile[]>`; `resolveConflict(filepath: string, resolvedContent: string): Promise<number>`.
- Persists merge state at `<dir>/.git/MERGE_STATE.json` as `{ theirs: string; paths: string[] }`.
- `sync` order: pending conflicts → return them; stage (add existing, remove missing, reconcile deletions against `listFiles`); commit if dirty; fetch; merge + checkout; push. Never pushes while conflicts are pending.
- **Push races:** when push is rejected (remote moved between fetch and push), re-run fetch → merge → push, up to **3** attempts, before returning an error.
- **Unsafe paths** from `findUnsafePaths` are skipped with a warning (via `onSkip`), never staged, and never abort the sync.

- [ ] **Step 1: Write the failing test**
```ts
// A file deleted locally is removed from the remote index after sync.
// A rename = new path added + old path removed.
// Two diverging edits to the same file -> sync returns conflictFiles with ours/theirs;
//   the merge state file exists.
// resolveConflict() on the last path commits the merge and pushes; sync then succeeds.
// A second sync while a conflict is pending returns the same conflictFiles (no push).
// A concurrent push (remote advanced between fetch and push) is retried and eventually succeeds.
// A case-only-collision path is skipped (onSkip called) and the rest of sync still completes.
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement** staging/deletion reconciliation, fetch-before-push, merge with `abortOnConflict:false` for conflicts, checkout after a clean merge, and `finalizeMerge` committing with both parents.

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: sync cycle, merges, and conflict state"`

---

### Task 12: SyncQueue

**Files:**
- Create: `src/sync/queue.ts`
- Test: `tests/sync/queue.test.ts`

**Interfaces:**
- Consumes: `GitSync.sync`.
- Produces: `class SyncQueue { constructor(sync: (changed: string[]) => Promise<SyncResult>, opts: { debounceMs: number; onStatus: (status: SyncStatus, detail?: string) => void; now?: () => number }); enqueue(path: string): void; flushNow(): Promise<void>; startPeriodic(intervalMs: number): void; stop(): void; }`.
- Coalesces pending paths, debounces, runs **one** sync at a time; a sync requested while one runs queues exactly one follow-up. `startPeriodic` fires a full sync at the interval; `stop` clears both timers. Injected `now` and fake timers make it deterministic.
- Test also asserts a periodic tick triggers exactly one sync and that `stop()` cancels it.

- [ ] **Step 1: Write the failing test**
```ts
// enqueue 3 paths within the debounce window -> sync called once with all 3.
// a call during an in-flight sync schedules exactly one follow-up.
// flushNow() runs immediately and resolves after the sync completes.
// onStatus reports "pulling"/"idle" (or an error detail) around a run.
```

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement** with an internal `running` flag, a pending path `Set`, and a single timer.

- [ ] **Step 4: Run it and watch it pass.**

- [ ] **Step 5: Commit** — `git commit -m "feat: debounced single-flight sync queue"`

---

### Task 13: Status bar and ribbon icon

**Files:**
- Create: `src/ui/status-bar.ts`
- Modify: `src/main.ts` (add ribbon icon + status bar; leave other wiring for Task 17)
- Modify: `styles.css` (spinner + state colors)
- Test: manual (Obsidian UI)

**Interfaces:**
- Produces: `class StatusBarItem { constructor(plugin: Plugin); set(status: SyncStatus, detail?: string): void; onClick(cb: () => void): void; }`.
- Ribbon: `this.addRibbonIcon("refresh-cw", "Sync vault now", () => void this.triggerManualSync())`; the element gets classes `is-syncing` / `is-error` / `is-conflict` and an updated `aria-label`.

- [ ] **Step 1: Implement** `StatusBarItem` and the ribbon icon + state classes.
- [ ] **Step 2: Manual verification**
  1. `npm run build`, copy `main.js`/`manifest.json`/`styles.css` into a test vault's `.obsidian/plugins/obsidian-github-sync/`, enable it.
  2. The ribbon refresh icon appears; clicking it calls `triggerManualSync` (notice when not connected).
  3. Status bar text changes with `setStatus`.
- [ ] **Step 3: Commit** — `git commit -m "feat: status bar and ribbon sync icon"`

---

### Task 14: Conflict modal

**Files:**
- Create: `src/ui/conflict-modal.ts`
- Modify: `styles.css` (two-column diff)
- Test: manual

**Interfaces:**
- Consumes: `diffLines`, `ConflictFile`.
- Produces: `class ConflictModal extends Modal { constructor(app: App, conflicts: ConflictFile[], onResolve: (path: string, resolved: string) => Promise<void>); }`.
- Renders one file per step with **Keep Mine**, **Keep Theirs**, **Open in Editor**; calls `onResolve` with the chosen content.

- [ ] **Step 1: Implement** the modal using Obsidian components and `diffLines` for the preview.
- [ ] **Step 2: Manual verification** — force a conflict with a seeded remote; confirm choices call `onResolve` and the modal advances/closes.
- [ ] **Step 3: Commit** — `git commit -m "feat: conflict resolution modal"`

---

### Task 15: Repo picker modal

**Files:**
- Create: `src/ui/repo-picker-modal.ts`
- Modify: `styles.css` (search + list rows)
- Test: manual

**Interfaces:**
- Consumes: `listRepos`, `toRepoItems`, `filterRepoItems`, `vaultNameToRepoName`.
- Produces: `type RepoChoice = { kind: "existing"; owner: string; name: string; branch: string } | { kind: "create"; name: string; private: boolean; description: string }`; `class RepoPickerModal extends Modal { constructor(app: App, opts: { token: string; vaultName: string; onChoose: (choice: RepoChoice) => Promise<void> }); }`.
- Lists push-accessible repos (searchable), plus a "Create new repository" row with the vault-derived name prefilled and a private toggle (default on).

- [ ] **Step 1: Implement** the modal.
- [ ] **Step 2: Manual verification** — open it with a real token; search filters; selecting a repo and creating a repo each produce the right `RepoChoice`.
- [ ] **Step 3: Commit** — `git commit -m "feat: searchable repo picker"`

---

### Task 16: Settings tab

**Files:**
- Create: `src/ui/settings-tab.ts`
- Test: manual

**Interfaces:**
- Consumes: `requestDeviceCode`, `pollForToken`, `getAuthenticatedUser`, `RepoPickerModal`.
- Produces: `class GithubRepoSyncSettingsTab extends PluginSettingTab`.
- Sections: account (connect/disconnect), repository (current `owner/name`, "Select repository" → picker, "Change repository"), automatic sync (toggle, debounce slider, **periodic interval in minutes**, **sync-on-focus toggle**), exclusions (textarea + "Include Obsidian config" toggle), manual sync button, last-synced line.

- [ ] **Step 1: Implement** the settings tab.
- [ ] **Step 2: Manual verification** — connect flow shows the device code + opens the browser; after approval the account appears; repo picker opens; toggles persist across reload.
- [ ] **Step 3: Commit** — `git commit -m "feat: plugin settings tab"`

---

### Task 17: Plugin wiring

**Files:**
- Modify: `src/main.ts`
- Test: `tests/main-reconcile.test.ts` (pure helper) + manual E2E

**Interfaces:**
- Consumes: everything above, especially `decideReconcileAction`, `GitSync`, `SyncQueue`, `isExcluded`, `defaultExcludePatterns`.
- Produces: `githubRepoSyncInitialize(plugin, token, username)` implementing §10.1–10.2 via `decideReconcileAction`; vault event handlers (modify/create/delete/rename); pull-on-layout-ready; flush-on-unload; `triggerManualSync`.
- Extract a pure `collectSyncableFiles(files: string[], patterns: string[]): string[]` and a pure `applyReconcileOutcome`-style branch that the test pins, so the block case is covered without Obsidian.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, it, expect } from "vitest";
import { collectSyncableFiles } from "../src/main";

it("collectSyncableFiles drops excluded paths", () => {
  const out = collectSyncableFiles(
    ["notes/a.md", ".obsidian/app.json", ".git/config"],
    defaultExcludePatterns(".obsidian", false)
  );
  expect(out).toEqual(["notes/a.md"]);
});
```
(If `main.ts` importing the mocked `obsidian` in tests proves noisy, move `collectSyncableFiles` to `src/util/files.ts` and import it there — keep the same signature.)

- [ ] **Step 2: Run it and watch it fail.**

- [ ] **Step 3: Implement** `collectSyncableFiles`, then wire: load settings, boot the engine when connected, register vault events, ribbon/status/commands, `initializeRepo` using the reconcile decision, and the block message ("This repository already has content and the vault is not empty…"). Start `queue.startPeriodic(syncIntervalMinutes * 60000)` when nonzero, and register a `window` focus / `document` `visibilitychange` listener that runs a pull when `syncOnFocus` — this is how remote changes reach a device before the next edit and how mobile recovers after suspension. Pass `onSkip` from `findUnsafePaths` to surface a one-time warning per structure.

- [ ] **Step 4: Run the test + typecheck** — `npx vitest run && npx tsc --noEmit`.

- [ ] **Step 5: Manual E2E checklist** (from spec §14): fresh vault + new repo → push; empty vault + same repo → clone; edit → auto-sync; rename/delete reflected remotely; two-device conflict → resolve; ribbon animates; block case shows the message.

- [ ] **Step 6: Commit** — `git commit -m "feat: plugin wiring, events, and reconciliation"`

---

### Task 18: README

**Files:**
- Modify: `README.md`
- Test: manual content review against spec §13

**Interfaces:** none (documentation).

- [ ] **Step 1: Write the README in English**, warm and non-technical, covering every item in spec §13 (what/why, diagram, quick start, choosing a repo, adding another device, ribbon + status table, resolving conflicts, settings reference, troubleshooting, FAQ, privacy/network, build from source with OAuth App registration).
- [ ] **Step 2: Review** each spec §13 bullet is present; every command and URL is correct.
- [ ] **Step 3: Commit** — `git commit -m "docs: user README"`

---

### Task 19: Release workflow

**Files:**
- Create: `.github/workflows/release.yml`
- Modify: `manifest.json`, `versions.json` (bump to `1.0.0`)
- Test: manual (tag parity check)

**Interfaces:** the workflow builds `main.js` and attaches `main.js`, `manifest.json`, `styles.css` to a GitHub release whose tag equals the `manifest.json` version (no `v` prefix).

- [ ] **Step 1: Implement** the workflow (build with `CLIENT_ID` from a repo secret; tag must equal `manifest.json` version; `versions.json` must contain the version).
- [ ] **Step 2: Verify locally** — a small script asserts `manifest.json` version exists as a key in `versions.json`; run `node -e` check.
- [ ] **Step 3: Commit** — `git commit -m "ci: release workflow"`

---

## Self-Review

- **Spec coverage:** §1–5 → Tasks 1, 17; §6 approaches → Task 1 stack; §7 decisions → Global Constraints; §8 calls → Tasks 3, 4, 6, 15, 17; §9 architecture → Tasks 1, 7–12, 13–16; §10 behavior → Tasks 15–17; §11 edge cases → Tasks 4, 11, 17; §11.1 cross-platform → Tasks 3, 11, 12, 16, 17; §12 security → Tasks 1, 3, 11, 18; §13 README → Task 18; §14 testing → Tasks 2–12, 17; release → Task 19.
- **Type consistency:** `GitSync` constructor is the options bag used by Tasks 10–12 and 17; `RepoItem`/`RepoChoice` names match Tasks 6/15; `decideReconcileAction` is the only reconcile entry point (Tasks 4/17).
- **Review Focus:** each of the seven lines names the owning task and has a pinning test (Tasks 3/4/10/11/12/17, plus the import-order test in Task 1).
- **Proportion:** signatures + test names carry the contract; only `diffLines`, the reconcile decision, and `collectSyncableFiles` include enough detail to remove ambiguity.
