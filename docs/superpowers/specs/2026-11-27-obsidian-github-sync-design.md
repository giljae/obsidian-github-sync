# GitHub Repo Sync — Design

- **Date:** 2026-11-27
- **Status:** Draft, awaiting human approval
- **Name (confirmed):** display name **"GitHub Repo Sync"**, plugin id
  **`obsidian-github-sync`** (matches the source repo name; verified free in the
  community plugin registry).
- **README language (confirmed):** English.

> This is a **new plugin written from scratch**. It reuses the *mechanism* of
> `livan116/github-valut-sync` (GitHub Device Flow + `isomorphic-git` + an
> Obsidian `DataAdapter` fs bridge), not its code. The reference is MIT-licensed;
> we credit it as inspiration in the README but ship our own implementation and
> identity.

---

## 1. Intent (the why)

Obsidian users who keep multiple devices in sync often want to avoid a paid
hosted service. The reference plugin proves a strong approach: sync the vault
through a **private GitHub repo the user already owns**, with no server and no
subscription, working on desktop **and** mobile.

It falls short in three ways the user hit directly:

1. The remote repo is **derived from the vault name** (`obsidian-<vault>`) with
   no way to choose. Devices must share a vault name to pair, and it creates
   clutter repos the user didn't ask for.
2. There is **no way to point a vault at a repo the user already has** (e.g. one
   created elsewhere), and no notion of "this vault ↔ that repo".
3. There is **no ribbon icon** — syncing is only reachable via the status bar or
   the command palette, so it's easy to miss.

This plugin keeps the proven mechanism and fixes those three, and ships with a
friendly, thorough README so a non-technical Obsidian user can self-serve.

## 2. Goals

- Let the user **choose which GitHub repo** a vault syncs with: pick from a
  searchable list of their existing repos, or create a new one.
- Keep the **vault itself as the local side** (whole vault ↔ repo root). No
  separate local-path setting.
- A **ribbon icon** that triggers a sync on click and shows sync state.
- Work on **desktop and mobile** (iOS/Android) with no native binaries.
- Zero server, zero subscription, private-by-default, no telemetry.
- A **detailed, friendly README** that a non-technical user can follow.

## 3. Non-goals

- A general-purpose Git client (no branch UI, no arbitrary remotes, no rebase).
- Syncing **part** of a vault (a subfolder) — the whole vault is the unit.
- Multiple repos per vault, or multiple vaults per repo.
- Merging against repos that already hold unrelated content.
- Being a drop-in replacement for Obsidian Sync (no encryption layer added).
- Theming/visual polish beyond Obsidian's own components + one stylesheet.

## 4. Anti-goals (would make this a failure even if it "works")

- Ever syncing the GitHub token (must never leave `data.json`).
- Silently overwriting user notes (clone into a non-empty vault, or first push
  clobbering a non-empty repo).
- Breaking mobile (no `require('fs')`, no Node globals at runtime).
- Requiring a server, an account, or any third-party service.
- Cross-device churn or conflicts caused by OS-specific artifacts (`.DS_Store`,
  `Thumbs.db`, `desktop.ini`), device-specific config, or line-ending rewrites.

## 5. Constraints

- Obsidian **1.0.0+**; `isDesktopOnly: false`.
- **Cross-platform:** identical behavior on Windows, macOS, Linux, Android and
  iOS. No OS-specific code paths; filesystem access goes through `DataAdapter`
  and HTTP through `requestUrl`.
- Auth: **GitHub OAuth Device Flow** (no callback URL, no server). Requires the
  **developer** to register a GitHub OAuth App and bake its `client_id` into the
  build (`CLIENT_ID` via esbuild `define`). No client secret is ever used.
- OAuth scope: **`repo`** only (needed to create/access private repos).
- HTTP only through Obsidian's `requestUrl` (CORS-safe, mobile-safe). Never
  `fetch`/`axios`.
- Git engine: **`isomorphic-git`** (pure JS) over a **`DataAdapter` fs bridge**.
- `Buffer` is polyfilled by a shim that must be the first import on mobile.
- Settings persist only through `saveData()`.

## 6. Approaches considered

### 6.1 Sync engine

- **(A) `isomorphic-git` over a `DataAdapter` fs bridge** — pure JS, runs on
  mobile, yields real commits/merges, so we get history and a real conflict
  model. Bundle is large and the first clone is slow. **Chosen.**
- **(B) GitHub Contents REST API** — simpler and smaller, but no merge base, no
  real history, no conflict machinery; we'd hand-roll everything and fight rate
  limits. Rejected.
- **(C) Native `git` via `child_process`** — desktop-only. Rejected (mobile is a
  goal).

### 6.2 Auth

- **(A) Device Flow** — one browser approval, token stored automatically. Best
  UX; costs the developer a one-time OAuth App registration. **Chosen.**
- **(B) Personal access token paste** — no app registration, but users must mint
  a scoped token by hand and can mis-scope it. Rejected.

### 6.3 How a vault maps to a repo

- **(A) Derive the repo name from the vault name** (reference behavior) —
  automatic, but no control and name-coupled device pairing. Rejected.
- **(B) User explicitly selects the repo**, with a "create new" fallback
  defaulting to the vault-derived name. **Chosen** — this is the headline
  feature and decouples pairing from the vault name.

## 7. Resolved decisions (from the conversation)

- **Local side = the whole vault**, fixed. “The vault you opened is what
  syncs.” Vault root ↔ repo root. No local-path setting.
- **Mobile is in scope** → engine A.
- **Many devices, five platforms** (Windows, macOS, Linux, Android, iOS) edit
  the same vault concurrently; avoiding cross-device conflicts is a
  first-class requirement, not an afterthought.
- **Auth = Device Flow** (engine/auth A).
- **README** must be detailed, friendly, and easy to understand, written in
  **English** (community-store audience).
- **Name:** display "GitHub Repo Sync", id `obsidian-github-sync` (matches the
  GitHub source repo of the same name; id confirmed unused).
- **Repo vocabulary:** there are two repos. The **plugin source repo**
  (`obsidian-github-sync`) hosts the code; the **vault data repo** (private,
  e.g. `obsidian-my-notes`) hosts the notes. The plugin syncs the vault data
  repo only. The source repo may appear in the picker and is rejected by the
  non-empty guard.

## 8. Calls made by the builder (check these)

- **"Create new repository" owner:** authenticated user's account only in v1
  (no org creation); picking existing org/collaborator repos still works.
- **Repo list scope:** show repos the user can push to — affiliation
  `owner,collaborator,organization_member` — searchable, sorted by `updated`.
  Mark private/public and the default branch on each row.
- **Config dir default:** exclude the whole config dir (`.obsidian/`) from sync
  by default, with an "Include Obsidian config" advanced toggle (off). This
  avoids device-specific breakage and clone-time conflicts from Obsidian's own
  files. When toggled on, force-exclude the volatile files (workspace,
  `workspace.json`, `plugins/*/data.json`).
- **Empty-repo detection:** treat a repo as empty when GitHub reports
  `size === 0`, then confirm with `getRemoteInfo` (no `heads`).
- **Non-empty collision:** if the chosen repo is non-empty and the vault has
  syncable files, block with clear guidance rather than risk overwriting.
- **Unit tests:** add a small `vitest` setup for pure logic (name derivation,
  exclusion matching, conflict diffing, repo filtering, path safety). E2E stays
  manual.
- **OS junk excluded by default:** `.DS_Store`, `._*`, `Thumbs.db`,
  `desktop.ini`, `*.tmp`, `.trash/*`, `.Trash/*` never enter the repo.
- **Conflict-window shrinkers:** periodic background sync (default every 5 min)
  and a sync on window focus / app resume, on top of the change debounce.
- **Push-race auto-retry:** on push rejection, `sync` re-runs
  fetch → merge → push up to 3 times before surfacing an error.
- **Unsyncable paths are skipped with a warning**, never failing the whole sync.
- **Line endings:** byte-preserving (no `autocrlf`); the README recommends a
  `.gitattributes` (`* text=auto eol=lf`) for users who also use native git. An
  opt-in LF-normalization pass is deferred unless testing shows it is needed.

## 9. Architecture

```
src/
  buffer-shim.ts        # installs global Buffer on mobile; FIRST import in main
  constants.ts          # CLIENT_ID (injected at build), endpoints, defaults
  types.ts              # settings + domain types
  main.ts               # plugin entry: wires everything, events, ribbon, commands
  auth/github-device.ts # Device Flow: request code, poll for token
  github/api.ts         # REST: user, list repos, repo metadata, create repo
  sync/fs-adapter.ts    # DataAdapter -> isomorphic-git fs (absolute<->relative)
  sync/git-sync.ts      # init/clone/fetch/merge/push, conflict merge state
  sync/queue.ts         # debounce + mutex (one sync at a time)
  sync/conflict.ts      # diff summary between ours/theirs
  ui/settings-tab.ts        # account, repo selection, sync options, manual sync
  ui/repo-picker-modal.ts   # searchable repo list + "create new"
  ui/conflict-modal.ts      # side-by-side keep-mine/keep-theirs/open
  ui/status-bar.ts          # status bar indicator
docs/superpowers/specs/...  # this document
tests/                    # vitest unit tests
.env.example, .env        # CLIENT_ID (git-ignored)
manifest.json, versions.json, styles.css
package.json, tsconfig.json, esbuild.config.mjs
.github/workflows/release.yml
README.md, LICENSE
```

### 9.1 Module responsibilities

- **buffer-shim.ts** — minimal `Buffer` global (from the `buffer` package) so
  `isomorphic-git` works where Node globals don't exist. First import.
- **constants.ts** — `CLIENT_ID`, Device Flow URLs, `GITHUB_API_BASE`,
  `DEFAULT_BRANCH = "main"`, git author identity, plugin id/name,
  `SYNC_DEBOUNCE_MS = 3000`, `MERGE_STATE_FILE`.
- **auth/github-device.ts** — `POST /login/device/code` (client_id, scope=repo),
  then poll `POST /login/oauth/access_token` with
  `grant_type=urn:ietf:params:oauth:grant-type:device_code`. Handle
  `authorization_pending`, `slow_down`, `expired_token`, `access_denied`.
- **github/api.ts** — `getAuthenticatedUser`, `listRepos` (paginated, push
  permission only), `getRepo` (`default_branch`, `size`, `permissions.push`),
  `createRepo` (private, `auto_init:false`), `repoExists`.
- **sync/fs-adapter.ts** — wraps `DataAdapter` in a Node-ish `fs.promises`
  (`readFile`, `writeFile`, `unlink`, `readdir`, `mkdir`, `rmdir`, `stat`,
  `lstat`, `readlink`, `symlink`, `chmod`) with Node-style `code` errors. Maps
  absolute paths (prefixed by the vault base path) back to adapter-relative
  paths. On mobile the base path is `""`, so paths are already relative.
- **sync/git-sync.ts** — owns all git ops. Public API: `isInitialized`,
  `clone`, `initAndPush`, `sync(changed)`, `pull`, `resolveConflict`. Always
  fetch-before-push; commit only when dirty; stage deletions by reconciling the
  index; write conflict markers + a persisted merge state
  (`.git/MERGE_STATE.json`) so unresolved conflicts survive restarts; finalize
  the merge with both parents so the push fast-forwards.
- **sync/queue.ts** — coalesces changed paths, debounces, and serializes syncs
  behind a mutex; exposes `enqueue(path)`, `flushNow()`, and a status callback.
- **ui/repo-picker-modal.ts** — fetches repos, renders a search box + list +
  "create new" row; resolves to a chosen spec (existing repo, or create params:
  name, private, description).

### 9.2 Settings model

```
githubToken: string          // local only, never synced
githubUsername: string
repoOwner: string            // owner/repo, user or org
repoName: string
branch: string               // repo default_branch (or "main" for new)
autoSync: boolean            // default true
syncIntervalMs: number       // change debounce, default 3000
syncIntervalMinutes: number  // periodic sync, default 5 (0 = off)
syncOnFocus: boolean         // sync when window/app regains focus, default true
excludePatterns: string[]    // glob-ish, one per line
includeConfigDir: boolean    // default false
lastSyncTime: number
```

## 10. Behavior

### 10.1 Connect + select repo

1. Settings → **Connect GitHub** runs Device Flow: shows the URL + user code,
   opens the browser, polls for a token, then `getAuthenticatedUser`.
2. Settings then shows **Select repository** → opens the picker modal.
3. Picker lists push-accessible repos (searchable). Selecting one stores
   `repoOwner`, `repoName`, and the repo's `default_branch` as `branch`.
4. **"Create new repository"** row: name input prefilled with the vault-derived
   `obsidian-<vault>` (lowercased, non-alphanumerics → `-`, trimmed), a
   **private** toggle (default on), and a description. On confirm,
   `createRepo(private, auto_init:false)` **under the authenticated user's
   account** (`POST /user/repos`; no org creation in v1) then treat it as empty.
   Picking an **existing** org/collaborator repo is still supported — only
   *creating* a new one is limited to the user's account.

### 10.2 First-sync reconciliation (on repo confirm)

Let `vaultHasFiles` = syncable files exist after exclusions, and
`repoIsEmpty` = GitHub `size === 0` confirmed by `getRemoteInfo` having no heads.

| Repo           | Vault        | Action |
|----------------|--------------|--------|
| new/empty      | any          | `init` + add all files + commit + set origin + push |
| non-empty      | empty        | `clone` (branch = `default_branch`) |
| non-empty      | non-empty    | **block** with guidance (choose empty vault or empty repo) |

`clone` failure with `CheckoutConflictError` → abort, leave the vault untouched,
and surface the same guidance.

### 10.3 Ongoing sync

- File `modify`/`create`/`delete`/`rename` → enqueue affected path(s), debounce
  `syncIntervalMs`, then one serialized sync.
- On layout ready → pull.
- **Periodic** → every `syncIntervalMinutes` (default 5, 0 disables).
- **On focus/resume** → a pull when the window/app regains focus (`syncOnFocus`),
  so remote changes land before the next edit.
- On unload → flush pending changes (best-effort; mobile may suspend first, so
  periodic + focus sync carry the load there).
- Manual: ribbon click, status-bar click, or command "Sync vault now".
- Sync cycle: stage changes (incl. deletions) → commit if dirty → fetch →
  merge into local + check out working tree → push (fast-forward). A push
  rejection triggers fetch → merge → push again, up to 3 attempts.

### 10.4 Conflict handling

- Merge conflict → write markers + persist merge state; open the modal.
- Modal shows per-file ours/theirs diff with **Keep Mine / Keep Theirs / Open in
  Editor**. Resolving each removes it from the state; the last resolution
  commits the merge (both parents) and pushes. Auto-sync stays paused
  (`⚠ Conflict`) until resolved; state survives restart.

### 10.5 Ribbon + status

- `addRibbonIcon("refresh-cw", "Sync vault now", …)` → `triggerManualSync`.
- Ribbon element reflects state via classes: idle, `is-syncing` (spin),
  `is-error`, `is-conflict`; tooltip = "Sync vault now · last synced …".
- Status bar mirrors the same states (idle/pulling/pushing/conflict/error).

## 11. Error handling, edge cases, and cross-platform behavior

- Offline / network error → keep working; enqueue and retry on next trigger;
  surface a non-blocking notice + error state.
- Auth failure (revoked/expired token) → clear error, prompt to reconnect.
- Push rejected (non-fast-forward) → tell the user to sync again (merge).
- Partial/interrupted init → retry-safe (idempotent `initAndPush`).
- Empty vault as first device → create an initial commit so `refs/heads/main`
  exists.
- Changing repo in settings → allowed when idle; re-runs reconciliation 10.2
  with the same guards.
- The plugin's own **source repo** can appear in the picker; the non-empty
  guard (10.2) blocks syncing notes into it, so code and notes never mix.

### 11.1 Cross-platform sync (Windows / macOS / Linux / Android / iOS)

The same vault is edited on five platforms; most conflicts come from the
platforms, not from the merge engine. The plugin handles each:

- **OS junk files** (`.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `*.tmp`,
  `.trash/`, `.Trash/`) → excluded by default, so they never churn the repo.
- **Device-specific config** → excluded by default, which also removes
  clone-time conflicts when a fresh desktop/mobile vault already holds its own
  `.obsidian` files.
- **Simultaneous edits** → periodic sync + focus/resume sync shrink the window
  between an edit and its arrival on the other devices.
- **Push races** (two devices push at once) → bounded fetch → merge → push retry.
- **Case-only filename collisions** (`Note.md` vs `note.md`) → detected on
  staging; the path is skipped and warned (Windows/macOS are case-insensitive).
- **Windows-invalid names** (`<>:"|?*`, trailing dot/space, reserved device
  names, long paths) → detected; offending files are skipped with a warning.
- **Unicode NFC/NFD filename mismatch** (macOS decomposes, iOS composes) →
  non-NFC paths are detected and warned; on-disk names are not rewritten.
- **Line endings** → byte-preserving, no `autocrlf`; `.gitattributes` guidance
  lives in the README.

Governing rule: **one unsyncable path never aborts the sync — skip it, warn, and
keep the rest in step.**

## 12. Security and privacy

- Token lives only in Obsidian's plugin `data.json`; never staged, never sent
  anywhere but GitHub.
- `.git` and the plugin `data.json` are excluded from sync.
- Only `requestUrl` to `github.com` / `api.github.com`; no telemetry.
- README documents revoking access and the exact network endpoints used.

## 13. README requirements (explicit)

Written in **English**, for a non-technical user, in a warm, plain voice. Must
include:

1. What it does and **why it's free/private** (your own private repo, no server).
2. A one-line **how it works** diagram (devices ↔ one private repo).
3. **Quick start**: install → connect GitHub → pick/create repo → done.
4. **Choosing a repository** (new feature) with screenshots-in-words.
5. **Adding another device** — pick the **same repo** (call out how this differs
   from name-based pairing), and what to do when the vault isn't empty.
6. **The ribbon icon** and status bar states table.
7. **Resolving conflicts** walkthrough.
8. **Settings reference** (every setting, default, meaning).
9. **Troubleshooting** and **FAQ** grounded in the real error messages.
10. **Privacy / network** disclosure and how to revoke.
11. **Build from source** (dev prereqs, OAuth App registration, `.env`, build,
    symlink into a test vault, release).

## 14. Testing / verification

- `npx tsc --noEmit` clean.
- `vitest` unit tests for pure logic: vault→repo-name derivation, exclusion
  matching, conflict diff, repo-picker filtering, path safety (case collisions,
  Windows-invalid names, non-NFC).
- Manual E2E checklist (desktop, then mobile):
  1. Fresh vault + new empty repo → first push.
  2. Second device, empty vault + same repo → clone.
  3. Edit → auto-sync → appears on device 2 after pull.
  4. Rename + delete → reflected remotely.
  5. Two-device same-file edit → conflict modal → resolve → push.
  6. Ribbon click syncs and animates; error/conflict states show.
  7. Reconciler blocks repo-non-empty × vault-non-empty.
  8. Cross-platform: a vault synced from macOS opens on Windows without
     `.DS_Store`/`Thumbs.db` noise; a case-only-collision file is warned, not
     silently duplicated; two devices pushing at once recover via retry.
- Build output loads in Obsidian with no console errors; `main.js` present.

## 15. What's left to the builder

- Exact icon glyphs, copy, and tooltip wording.
- Exact glob-matching implementation for `excludePatterns`.
- `vitest`/tsconfig wiring and CI details.
- Release workflow specifics (tag = `manifest.json` version, `versions.json`).
- Precise pagination strategy for `listRepos` (Link header vs page loop).
- Whether to add a "Diff" view beyond the side-by-side conflict modal.

## 16. Open questions for the human

- None. Name/id, README language, and repo scope are decided.
