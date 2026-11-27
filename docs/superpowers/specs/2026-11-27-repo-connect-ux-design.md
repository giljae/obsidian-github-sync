# Repo connect & picker UX — Design

- **Date:** 2026-11-27
- **Status:** Draft, awaiting human approval
- **Size:** small change (one modal rework + settings refresh + wording)

---

## Intent (the why)

Two things surprised the user after connecting an existing repository:

1. The settings tab kept showing **"No repository selected yet."** even though a
   repository had been chosen. The settings tab is only re-rendered right after
   the GitHub connect step (`onConnected` → `this.update()`), never after the
   repo choice, so the display goes stale. The same happens when changing the
   repo, and (worse) the repo is written to disk *before* reconcile runs, so a
   blocked reconcile still leaves a repo name saved.
2. The picker modal puts the **"Create new repository"** form and the
   **"Existing repositories"** list on one screen, so it is not obvious whether
   you are connecting a repo you already have or creating a new one. The
   settings button also says "Change repository" even when no repo is selected.

## Goals

- After choosing or creating a repo, and after disconnecting, the settings tab
  reflects the real, saved state.
- The picker makes "use an existing repo" vs "create a new repo" **one explicit
  choice**, defaulting to existing.
- A repo choice is persisted only after reconcile succeeds.
- The README explains the reworked flow in detail (choosing an existing repo vs
  creating a new one, and what the settings row shows).

## Non-goals

- No change to the git sync engine, `isomorphic-git` bridge, or the reconcile
  rules themselves.
- No org-account repo creation (unchanged: create lands under the user).
- No new screens beyond this modal and the settings row.

## Approaches

- **A (picked) — segmented two-view picker.** One explicit choice at the top
  ("Use an existing repository" / "Create a new repository"); one panel shown at
  a time; existing is the default.
- **B — single screen, existing list first, create form collapsible.** Fewer
  clicks, but both concepts still share a screen.
- **C — two entry points in settings** ("Select existing" / "Create new"). The
  decision moves out of the modal, but create becomes hard to find.

A wins: the decision becomes a single, labeled step with a sensible default; B
still mixes the two ideas; C scatters the flow.

## Design

### Settings tab (`src/ui/settings-tab.ts`, `src/main.ts`)

- The plugin keeps a reference to its settings tab and exposes
  `refreshSettingsTab()`, called after `applyRepoChoice()` succeeds and after
  `disconnect()`.
- The "Repository" and "Change repository" rows merge into **one** row:
  - name: `Repository`
  - desc: `github.com/<owner>/<name> (branch: <branch>)`, or
    `No repository selected yet.`
  - button label: `Select repository` when none chosen, `Change repository`
    when one is. Both open the picker.

### Picker (`src/ui/repo-picker-modal.ts`)

- Heading `Select a repository`, with a one-line description that notes live in
  a dedicated repo (never the plugin's own source repo).
- A segmented control at the top: **Use an existing repository** (default) and
  **Create a new repository**. Switching shows one panel at a time.
- Existing view: search box + list, unchanged behavior (clicking a row chooses
  it). Repos load on open so switching to this view is instant.
- Create view: Name (prefilled vault-derived), Description, Private toggle,
  `Create repository`. Same `RepoChoice` payload as today.
- `buildRepoRow(settings)` / view helpers extracted as pure functions so the
  label/description logic is unit-testable.

### Persist only on success (`src/main.ts`)

- `applyRepoChoice()` applies the choice to **in-memory** `settings`, runs
  `initializeRepo()`, and lets `initializeRepo()` persist on success (it already
  calls `saveSettings()`).
- On the `block` path, the in-memory selection is reset and nothing is written;
  the existing error Notice stays.
- On success, `refreshSettingsTab()` runs, so the row shows the saved repo.

## Testing

- Unit: `repoRowLabel` / `repoRowDescription` pure helpers (no repo, repo set).
- Unit: picker default view is "existing", and choosing a view renders the
  matching panel (mock `listRepos`).
- Existing `repo-filter` / `repo-name` tests stay green.
- Manual: connect → pick existing → settings shows repo; create → repo created
  and shown; disconnect → back to the connect view.

## Docs

- Update `README.md` to describe the reworked connect flow in detail:
  - the settings `Repository` row and its two button labels,
  - the picker's two views and which is the default,
  - when to use an existing repo (same-notes-on-another-device) vs creating a
    new one, including the non-empty-repo reconcile rule,
  - refresh `docs/screenshots/` if the modal/row visuals change.

## Left to the builder

- Exact DOM for the segmented control (plain buttons vs a native control) and
  CSS class names in `styles.css`.
- Whether repo list load should be lazy (only when the existing view is shown).
- README section layout and how much of the old wording to keep.
