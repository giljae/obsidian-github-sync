# Adopting an existing repository — Design

- **Date:** 2026-11-30
- **Status:** Approved by the user in conversation ("응 진행해")
- **Size:** small-to-medium change (reconcile core, picker actions, docs)

---

## Intent (the why)

Two complaints from real use:

1. **Existing vs new is still confusing.** In the released 1.0.5 the picker is
   one screen: a "Create new repository" form on top, a list below. Someone who
   already has a repository reads that as "press Create". `main` already has a
   two-view picker, but the settings row still offers a single anonymous
   **Select repository** button, and repo rows are clickable text with no
   button, so what to press is guessed rather than shown.
2. **`환영합니다.md` blocks an existing repository.** Obsidian writes a start
   note (`Welcome.md`, `환영합니다.md`, …) into every new vault, so "open an
   empty vault to clone into" is advice a user cannot follow. Today the
   reconcile rule is "repo has a branch **and** vault has any file → block",
   which refuses a merge that is actually safe. The user's decision: the
   welcome note should be **allowed to upload**, not deleted.

## Goals

- The first sync against a populated repository succeeds whenever no path holds
  different content on both sides — including a vault whose only file is
  Obsidian's start note.
- Local-only files (the start note) are uploaded right after the clone.
- When a real collision exists, nothing is changed and the user sees **which
  paths** collided plus what to do next.
- The settings row separates the two decisions ("use an existing repository" /
  "create a new repository") when no repository is selected.
- The picker shows an explicit per-row action and accepts an `owner/name` typed
  by hand for repositories missing from the list.
- README explains the merge behaviour and the start note.

## Non-goals

- No deletion or renaming of user files, and no locale-specific detection of
  "the start note". The name list would be wrong somewhere, and the file belongs
  to the user.
- No change to the steady-state sync engine (merge, conflict resolution, push
  retry). Only the first-sync decision changes.
- No new dependencies; no git worktree/submodule handling.

## Approaches

- **A (picked) — list the repository's files, compare fingerprints, then
  clone.** Ask GitHub's git-tree API for every blob path + OID in the branch,
  hash the vault's files the same way (`git blob` OIDs), and clone only when no
  shared path differs. Deciding before touching the vault means a refusal leaves
  nothing behind.
- **B — `clone({ noCheckout: true })`, compare trees, then check out.** No API
  call, exact git semantics. Rejected: it writes `.git` before the decision, and
  a refusal would leave a half-initialised repository that the next attempt
  reads as "already initialised". Our `DataAdapter` bridge also could not clean
  up reliably (`rmdir` was a no-op).
- **C — detect the start note by filename and special-case it.** Rejected:
  locale-dependent, arbitrary, and still blocks a vault with two notes.

A is the only approach that answers "is this safe?" without mutating the vault
and that can explain a refusal by path.

## Design

### Decision order (`src/main.ts#initializeRepo`)

```
alreadyInitialized                → reconnect (boot the sync engine, nothing else)
repo missing / branch missing     → init-push (push the vault as the first snapshot)
otherwise                         → adopt:
    remote = listRepoFiles(branch)          // path + blob OID, GitHub git-tree API
    local  = GitSync.localFileHashes(files) // path + blob OID, via git.hashBlob
    planAdoption(remote, local)
      clone  → git clone, boot engine, run one full sync (uploads local-only files)
      block  → restore the previous repo choice, show the blocked modal, nothing written
```

`decideReconcileAction` loses `vaultHasFiles`; the vault's contents no longer
choose between clone and block. It answers only the shape of the first sync
(`init-push` | `adopt` | `reconnect`).

### Collision rule (`src/util/adopt.ts`)

A collision is **the same path with a different blob OID**. Same OID is safe —
isomorphic-git's checkout indexes an identical file instead of conflicting.
Paths present on only one side are merged by the following sync.

Both refusals the review found are handled before anything is written:

- **An existing checkout.** A vault whose `.git` already holds another
  repository's history is never cloned over: the clone's failure cleanup deletes
  that `.git`, so adoption refuses with `existing-checkout` instead.
- **A case-only difference.** `Notes/Todo.md` in the repository and
  `notes/todo.md` in the vault are one file on macOS, Windows and iOS but two to
  git, so an exact-match comparison would let the clone overwrite a note. They
  count as a collision.

Excluded paths are compared too. `vault.getFiles()` omits the config folder, yet
`.obsidian/app.json` is exactly what a repository created by another tool
contains, so the pre-check lists the config folder from the adapter and hashes
whatever overlaps. Paths the plugin never syncs are reported only when they
actually differ, so such a repository can still be adopted.

A reconnect (a vault already initialised on the same branch) is only valid when
the checkout really contains the remote tip; otherwise the two are different
repositories sharing a branch name, and the result is `unrelated-history`.

### Blocked modal (`src/ui/reconcile-modal.ts`)

One modal for every refusal, always saying what happened, that nothing was
changed, and what to do next: the colliding paths (up to 50, with a "…and N
more" line) plus **Try again** and **Choose another repository**; the existing
checkout with the instruction to move `.git` aside; the unrelated history; and
the failed first upload with its error. The blocked case used to be a dead end
that told people to open an empty vault, which Obsidian makes impossible.

### Settings (`src/ui/repo-row.ts`, `src/ui/settings-tab.ts`)

`repositoryRow()` returns `actions: { label, view }[]`:

| State | Description | Buttons |
|---|---|---|
| none chosen | `No repository selected yet. Reuse one you already have, or create a new one.` | **Use an existing repository** (CTA), **Create a new repository** |
| chosen | `github.com/<owner>/<name> (branch: <branch>)` | **Change repository** |

`openRepoPicker(view)` opens the modal on the requested view.

### Picker (`src/ui/repo-picker-modal.ts`)

- Opens on the view the settings action asked for (still `existing` by default).
- Each row keeps the whole-row click **and** gains a **Use this repository**
  button (`stopPropagation`) so the action is visible.
- Existing panel gains an `owner` + `repository` pair with a **Use** button, for
  repositories missing from the list. `applyRepoChoice` now refuses an owner/name
  that `getRepo` cannot find (404) instead of saving it.
- Copy states that notes live in the repository root and that vault-only files
  are uploaded.

### Testing

- `planAdoption`: vault-only file → clone; identical path+OID → clone; differing
  OID → block with the path.
- `caseCollisions`: a path differing only by letter case is reported.
- `adoptableRemotePaths`: excluded repository files are dropped from the sync set.
- `decideReconcileAction`: reconnect / init-push / adopt.
- `listRepoFiles`: URL, blob filtering, `truncated`, branch encoding.
- `GitSync.localFileHashes`: known OID; unreadable path skipped; base-less paths.
- `GitSync.clone` into a vault holding an unrelated file: file survives and a
  later sync uploads it; and a refused clone leaves no `.git` **through the
  plugin's own `AdapterFs`**, which also pins the adapter's root-path handling.
- `initializeRepo` (plugin-level, fake `GitSync`, mocked `requestUrl`): welcome
  note only → clone + full sync + `{ ok: true }`; differing shared path → block
  with the path, no clone; excluded config collision → block; case-only clash →
  block; existing `.git` → `existing-checkout`, no clone; unrelated history →
  `unrelated-history`; failed upload → `upload-failed`.
- `applyRepoChoice`: 404 and read-only repositories change nothing.
- `repositoryRow`: both states.

### Docs

`README.md`: choosing a repository (two buttons, view default, row button,
manual entry), first-time behaviour table rewritten around path collisions, the
start-note paragraph, "Adding another device" simplified, troubleshooting entry
for the blocked modal, FAQ answers.

Screenshots are recaptured outside this change (no Obsidian GUI here); the README
keeps the current images and the PR notes them as stale.
