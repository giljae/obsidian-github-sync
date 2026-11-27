# Repo Connect & Picker UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the settings tab show the real repository state, persist a repo choice only after reconcile succeeds, and turn the repo picker into an explicit "use an existing repo" vs "create a new repo" choice.

**Architecture:** Extract the decision logic into small pure modules (`repositoryRow`, `repo-choice`, `repo-picker-state`) that unit tests pin down, then wire them into `settings-tab.ts`, `main.ts`, and a reworked `repo-picker-modal.ts`. The Obsidian DOM layer stays thin and is verified manually; orchestration in `main.ts` is covered by a plugin-level test against the existing `obsidian` runtime mock.

**Tech Stack:** TypeScript, Obsidian Plugin API, `isomorphic-git`, Vitest (`node` env), esbuild.

**Spec:** `docs/superpowers/specs/2026-11-27-repo-connect-ux-design.md`

## Global Constraints

- Package scripts: tests `npm test` (runs `vitest run`); types `npm run typecheck` (`tsc --noEmit`); bundle `npm run build`.
- No new runtime or dev dependencies.
- UI copy is English, matching the existing settings/modal strings.
- Tests run in the `node` environment with `tests/mocks/obsidian.ts` aliased to `obsidian`; there is no DOM, so only pure logic and orchestration are unit-tested.
- Do not change the git sync engine, `isomorphic-git` bridge, or `util/reconcile.ts` rules.
- Existing UI classes (`github-repo-sync-repo-list`, `-row`, `-title`, `-badge`) keep their names.

## Review Focus

- **Blocked reconcile must not persist.** Existing repo with content into a non-empty vault hits the `block` branch: the choice must be discarded from memory and never written, and the settings row must read "No repository selected yet." (Task 2 test.)
- **Failing switch keeps the previous repo.** Changing from repo A to repo B when B is blocked or errors must leave A selected in memory. (Task 2 test.)
- **Default branch fallback.** When the GitHub lookup omits `default_branch`, the stored branch falls back to the picker row's branch, then `"main"`. (Task 2 test on `repo-choice`.)
- **Empty repo name does nothing.** Pressing "Create repository" with a blank name must not call GitHub or close the modal. (Task 3, manual check.)
- **Repo list load failure.** A failed `listRepos` shows an error in the existing view while the create view stays usable. (Task 3, manual check.)

---

### Task 1: Repository row helper + settings row merge

**Files:**
- Create: `src/ui/repo-row.ts`
- Test: `tests/ui/repo-row.test.ts`
- Modify: `src/ui/settings-tab.ts`

**Interfaces:**
- Consumes: `PluginSettings` from `../types`.
- Produces: `repositoryRow(settings): RepositoryRow` where `RepositoryRow = { description: string; buttonLabel: string }`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/ui/repo-row.test.ts
import { describe, it, expect } from "vitest";
import { repositoryRow } from "../../src/ui/repo-row";

describe("repositoryRow", () => {
  it("prompts for a repo when none is chosen", () => {
    expect(repositoryRow({ repoOwner: "", repoName: "", branch: "main" })).toEqual({
      description: "No repository selected yet.",
      buttonLabel: "Select repository",
    });
  });

  it("shows the repo and a change action when one is chosen", () => {
    expect(repositoryRow({ repoOwner: "me", repoName: "notes", branch: "main" })).toEqual({
      description: "github.com/me/notes (branch: main)",
      buttonLabel: "Change repository",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/repo-row.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/repo-row`.

- [ ] **Step 3: Implement `repositoryRow` in `src/ui/repo-row.ts`**

```ts
import type { PluginSettings } from "../types";

export interface RepositoryRow {
  description: string;
  buttonLabel: string;
}

export function repositoryRow(
  settings: Pick<PluginSettings, "repoOwner" | "repoName" | "branch">
): RepositoryRow {
  // A repo is chosen only when both owner and name are present.
  // description: `github.com/<owner>/<name> (branch: <branch>)` when chosen,
  //   otherwise "No repository selected yet."
  // buttonLabel: "Change repository" when chosen, otherwise "Select repository".
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/repo-row.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Merge the two settings rows**

In `src/ui/settings-tab.ts`, import `repositoryRow`, compute `const repoRow = repositoryRow(s);` beside `const connected = ...`, and replace the `"Repository"` and `"Change repository"` items in the `connected` array with one item:

```ts
{
  name: "Repository",
  desc: repoRow.description,
  render: (setting) => {
    setting.addButton((button) =>
      button.setButtonText(repoRow.buttonLabel).onClick(() => this.plugin.openRepoPicker())
    );
  },
},
```

Leave the `"Disconnect"` item, but change its button handler to not chain `update()` (the plugin refreshes itself in Task 2):

```ts
.onClick(() => void this.plugin.disconnect())
```

- [ ] **Step 6: Verify types and commit**

Run: `npm run typecheck`
Expected: PASS.

```bash
git add src/ui/repo-row.ts tests/ui/repo-row.test.ts src/ui/settings-tab.ts
git commit -m "feat(settings): single repository row with stateful action label"
```

---

### Task 2: Refresh the settings tab and persist only on success

**Files:**
- Create: `src/util/repo-choice.ts`
- Test: `tests/util/repo-choice.test.ts`
- Test: `tests/main-repo-choice.test.ts`
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `RepoChoice` from `./ui/repo-picker-modal` (`{ kind: "existing"; owner; name; branch }` | `{ kind: "create"; name; private; description }`).
- Produces:
  - `RepoSelection = { repoOwner: string; repoName: string; branch: string }`
  - `selectionForCreate(username: string, name: string): RepoSelection` → branch `"main"`.
  - `selectionForExisting(owner: string, name: string, defaultBranch: string | undefined, fallbackBranch: string): RepoSelection` → branch `defaultBranch || fallbackBranch || "main"`.
  - `GithubRepoSyncPlugin.refreshSettingsTab(): void`
  - `GithubRepoSyncPlugin.initializeRepo(): Promise<boolean>` (was `Promise<void>`).

- [ ] **Step 1: Write the failing `repo-choice` test**

```ts
// tests/util/repo-choice.test.ts
import { describe, it, expect } from "vitest";
import { selectionForCreate, selectionForExisting } from "../../src/util/repo-choice";

describe("repo choice mapping", () => {
  it("maps a created repo to the user account on main", () => {
    expect(selectionForCreate("me", "obsidian-notes")).toEqual({
      repoOwner: "me", repoName: "obsidian-notes", branch: "main",
    });
  });

  it("prefers the repo default branch, then the picker branch, then main", () => {
    expect(selectionForExisting("org", "shared", "master", "main").branch).toBe("master");
    expect(selectionForExisting("org", "shared", undefined, "develop").branch).toBe("develop");
    expect(selectionForExisting("org", "shared", undefined, "").branch).toBe("main");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/repo-choice.test.ts`
Expected: FAIL — cannot resolve `../../src/util/repo-choice`.

- [ ] **Step 3: Implement `src/util/repo-choice.ts`**

```ts
export interface RepoSelection {
  repoOwner: string;
  repoName: string;
  branch: string;
}

export function selectionForCreate(username: string, name: string): RepoSelection {
  return { repoOwner: username, repoName: name, branch: "main" };
}

export function selectionForExisting(
  owner: string,
  name: string,
  defaultBranch: string | undefined,
  fallbackBranch: string
): RepoSelection {
  return { repoOwner: owner, repoName: name, branch: defaultBranch || fallbackBranch || "main" };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/repo-choice.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Write the failing orchestration test**

```ts
// tests/main-repo-choice.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import GithubRepoSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";
import { __resetObsidian, __setRequestUrlHandler } from "./mocks/obsidian";

const repoJson = {
  name: "notes", full_name: "me/notes", owner: { login: "me" },
  private: true, default_branch: "main", updated_at: "2024-01-01T00:00:00Z",
};

function makePlugin() {
  const plugin = new GithubRepoSyncPlugin({} as any, {} as any);
  plugin.settings = { ...DEFAULT_SETTINGS, githubToken: "tok", githubUsername: "me" };
  (plugin as any).setStatus = () => {};
  return plugin;
}

beforeEach(() => __resetObsidian());

describe("applyRepoChoice", () => {
  it("persists and refreshes the settings tab on success", async () => {
    const plugin = makePlugin();
    let saved = 0;
    let refreshed = 0;
    plugin.saveSettings = async () => { saved += 1; };
    (plugin as any).settingsTab = { update: () => { refreshed += 1; } };
    (plugin as any).initializeRepo = async () => true;
    __setRequestUrlHandler(() => ({
      status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: repoJson,
    }));

    await plugin.applyRepoChoice({ kind: "existing", owner: "me", name: "notes", branch: "main" });

    expect(plugin.settings.repoName).toBe("notes");
    expect(saved).toBe(1);
    expect(refreshed).toBe(1);
  });

  it("does not persist a blocked choice and restores the previous repo", async () => {
    const plugin = makePlugin();
    plugin.settings.repoOwner = "me";
    plugin.settings.repoName = "old";
    let saved = 0;
    plugin.saveSettings = async () => { saved += 1; };
    (plugin as any).settingsTab = { update: () => {} };
    (plugin as any).initializeRepo = async () => false;
    __setRequestUrlHandler(() => ({
      status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0), text: "", json: repoJson,
    }));

    await plugin.applyRepoChoice({ kind: "existing", owner: "me", name: "notes", branch: "main" });

    expect(plugin.settings.repoName).toBe("old");
    expect(saved).toBe(0);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npx vitest run tests/main-repo-choice.test.ts`
Expected: FAIL — `refreshSettingsTab`/`settingsTab` missing and `initializeRepo` return value unused.

- [ ] **Step 7: Wire `src/main.ts`**

- Import `GithubRepoSyncSettingsTab` is already imported. Add field `private settingsTab: GithubRepoSyncSettingsTab | null = null;`.
- In `onload`, replace `this.addSettingTab(new GithubRepoSyncSettingsTab(this.app, this));` with:

```ts
this.settingsTab = new GithubRepoSyncSettingsTab(this.app, this);
this.addSettingTab(this.settingsTab);
```

- Add:

```ts
refreshSettingsTab(): void {
  this.settingsTab?.update();
}
```

- Rewrite `applyRepoChoice` to snapshot the previous selection, apply the new one via the `selectionFor*` helpers, and save only when reconcile succeeds:

```ts
async applyRepoChoice(choice: RepoChoice): Promise<void> {
  const token = this.settings.githubToken;
  const username = this.settings.githubUsername;
  if (!token || !username) {
    new Notice("Connect your GitHub account first.");
    return;
  }

  const previous: RepoSelection = {
    repoOwner: this.settings.repoOwner,
    repoName: this.settings.repoName,
    branch: this.settings.branch,
  };

  try {
    let selection: RepoSelection;
    if (choice.kind === "create") {
      await createRepo(token, choice.name, choice.description);
      selection = selectionForCreate(username, choice.name);
    } else {
      const repo = await getRepo(token, choice.owner, choice.name);
      selection = selectionForExisting(choice.owner, choice.name, repo?.default_branch, choice.branch);
    }
    Object.assign(this.settings, selection);

    if (await this.initializeRepo()) {
      await this.saveSettings();
    } else {
      Object.assign(this.settings, previous);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    Object.assign(this.settings, previous);
    this.setStatus("error", message);
    new Notice(`Could not set up the repository: ${message}`);
  } finally {
    this.refreshSettingsTab();
  }
}
```

- Change `initializeRepo` to `private async initializeRepo(): Promise<boolean>`: `return false` for the `!isConnected()` guard and the `block` branch; remove its `await this.saveSettings();`; `return true` after `bootSyncEngine()`.
- In `disconnect`, after `setStatus("idle")`, call `this.refreshSettingsTab();`.
- Add `import { selectionForCreate, selectionForExisting, type RepoSelection } from "./util/repo-choice";`.

- [ ] **Step 8: Run tests and typecheck**

Run: `npx vitest run tests/util/repo-choice.test.ts tests/main-repo-choice.test.ts && npm run typecheck`
Expected: PASS (4 tests), typecheck clean.

- [ ] **Step 9: Commit**

```bash
git add src/util/repo-choice.ts tests/util/repo-choice.test.ts tests/main-repo-choice.test.ts src/main.ts
git commit -m "fix(settings): refresh on repo change and persist only after reconcile"
```

---

### Task 3: Picker with explicit existing / create views

**Files:**
- Create: `src/ui/repo-picker-state.ts`
- Test: `tests/ui/repo-picker-state.test.ts`
- Modify: `src/ui/repo-picker-modal.ts`
- Modify: `styles.css`

**Interfaces:**
- Consumes: `RepoItem`, `filterRepoItems`, `toRepoItems` from `../util/repo-filter`; `vaultNameToRepoName` from `../util/repo-name`; `listRepos` from `../github/api`.
- Produces:
  - `RepoPickerView = "existing" | "create"`
  - `DEFAULT_REPO_PICKER_VIEW: RepoPickerView` = `"existing"`
  - `togglePickerView(view: RepoPickerView): RepoPickerView`
  - `RepoPickerModal` keeps its public shape: `RepoChoice`, `RepoPickerOptions`, `new RepoPickerModal(app, opts).open()`.

- [ ] **Step 1: Write the failing view-state test**

```ts
// tests/ui/repo-picker-state.test.ts
import { describe, it, expect } from "vitest";
import { DEFAULT_REPO_PICKER_VIEW, togglePickerView } from "../../src/ui/repo-picker-state";

describe("repo picker view state", () => {
  it("defaults to the existing-repo view", () => {
    expect(DEFAULT_REPO_PICKER_VIEW).toBe("existing");
  });
  it("toggles between the two views", () => {
    expect(togglePickerView("existing")).toBe("create");
    expect(togglePickerView("create")).toBe("existing");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/repo-picker-state.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/repo-picker-state`.

- [ ] **Step 3: Implement `src/ui/repo-picker-state.ts`**

```ts
export type RepoPickerView = "existing" | "create";
export const DEFAULT_REPO_PICKER_VIEW: RepoPickerView = "existing";

export function togglePickerView(view: RepoPickerView): RepoPickerView {
  return view === "existing" ? "create" : "existing";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/repo-picker-state.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Rework `src/ui/repo-picker-modal.ts`**

Keep `RepoChoice` and `RepoPickerOptions` unchanged. Restructure the modal:

- Fields: `items: RepoItem[] = []`, `query = ""`, `view: RepoPickerView = DEFAULT_REPO_PICKER_VIEW`, `listEl: HTMLElement | null = null`, `panelsEl: HTMLElement | null = null`, `tabButtons: Record<RepoPickerView, HTMLElement>`.
- `onOpen()`: empty `contentEl`; heading `Select a repository`; description line `Choose a private repository for this vault, or create a new one. Notes live in their own repo, never the plugin's own source repo.`; render the tab bar; create `panelsEl = contentEl.createDiv()`; call `renderPanels()`; then `void this.loadRepos()`.
- `renderTabs()`: create two `button` elements in a `div.github-repo-sync-picker-tabs`, labels `Use an existing repository` (value `existing`) and `Create a new repository` (value `create`), each with class `github-repo-sync-picker-tab`. Clicking sets `this.view = togglePickerView`, then `renderPanels()`.
- `renderPanels()`: empty `panelsEl`; set `is-active` on the tab whose view matches; render the existing panel or the create panel; set `this.listEl = null` when not in the existing view.
- `renderExistingPanel(el)`: a `Search` setting with the current filter placeholder, then `this.listEl = el.createDiv({ cls: "github-repo-sync-repo-list" })` and `renderList()`.
- `renderCreatePanel(el)`: the current create form (Name prefilled with `vaultNameToRepoName(this.opts.vaultName)`, Description default `Obsidian vault: ${this.opts.vaultName}`, Private toggle default true, `Create repository` CTA). Keep the `if (!chosenName) return;` guard, then `await this.opts.onChoose(...)` and `this.close()`. When this view opens, prefill the local `chosenName` from the field.
- `renderList()`: unchanged output, but guard `if (!this.listEl) return;`.
- `loadRepos()`: `this.items = toRepoItems(await listRepos(this.opts.token))`, then `if (this.listEl) this.renderList();`; on error, if `this.listEl` exists set its text to `Could not load repositories: <message>` else store the error and show it when the existing panel next renders. Keep the search filtering via `filterRepoItems`.

- [ ] **Step 6: Add picker tab styles**

In `styles.css`, under the `/* Repo picker */` heading, add:

```css
.github-repo-sync-picker-tabs {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.github-repo-sync-picker-tab.is-active {
  background: var(--interactive-accent);
  color: var(--text-on-accent);
}
```

- [ ] **Step 7: Verify build and typecheck**

Run: `npm run typecheck && npm run build`
Expected: both succeed; run `npm test` and confirm all suites pass.

- [ ] **Step 8: Manual check (existing view, create view, failures)**

In Obsidian with the dev build: open the picker from settings; it opens on **Use an existing repository**; switch to **Create a new repository** and back; confirm a blank name does nothing on **Create repository**; disconnect the network (or use a bad token) and confirm the existing view shows a load error while the create view still renders.

- [ ] **Step 9: Commit**

```bash
git add src/ui/repo-picker-state.ts tests/ui/repo-picker-state.test.ts src/ui/repo-picker-modal.ts styles.css
git commit -m "feat(picker): explicit existing vs create views, existing by default"
```

---

### Task 4: Document the reworked flow in the README

**Files:**
- Modify: `README.md`
- Modify (optional): `docs/screenshots/`

**Interfaces:**
- Consumes: the shipped behavior from Tasks 1–3.
- Produces: user-facing docs only.

- [ ] **Step 1: Rewrite the connect/select sections**

Update the Quick start step 3 and the "Connecting GitHub" section so they describe:

- the settings **Repository** row, its `Select repository` / `Change repository` action, and that it shows `github.com/<owner>/<name> (branch: <branch>)` or "No repository selected yet.";
- the picker's two views, which one is the default, and what each does;
- when to reuse an existing repo (same notes on another device) vs create a new one;
- the rule that connecting a non-empty repo to a non-empty vault is refused and nothing is changed.

- [ ] **Step 2: Refresh screenshots (manual)**

If `docs/screenshots/settings.png` or `docs/screenshots/repo-picker.png` show the old two-row settings or the old single-screen picker, recapture them from a running Obsidian. If no GUI is available, leave a note in the PR description instead of committing stale images.

- [ ] **Step 3: Commit**

```bash
git add README.md docs/screenshots
git commit -m "docs: describe the repository row and the two-view picker"
```

---

## Self-Review

**Spec coverage:** Goal "settings reflects real state" → Tasks 1–2. Goal "one explicit picker choice, existing default" → Task 3. Goal "persist only after reconcile" → Task 2. README requirement → Task 4. Approaches A → Task 3. Non-goals respected (no engine/reconcile changes).

**Type consistency:** `RepoSelection` and its helpers are defined in Task 2 and used only there; `repositoryRow`/`RepositoryRow` in Task 1; `RepoPickerView`/`DEFAULT_REPO_PICKER_VIEW`/`togglePickerView` in Task 3. `initializeRepo` returns `Promise<boolean>` consistently in Task 2.

**Review Focus tests:** lines 1–3 are covered by Task 2's tests; lines 4–5 are manual checks in Task 3 (no DOM test environment).
