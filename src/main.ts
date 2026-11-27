// MUST stay first: installs the global Buffer on mobile before anything else loads.
import "./buffer-shim";
import {
  FileSystemAdapter,
  Notice,
  Plugin,
  TAbstractFile,
  TFile,
  TFolder,
} from "obsidian";
import { StatusBarItem } from "./ui/status-bar";
import { GithubRepoSyncSettingsTab } from "./ui/settings-tab";
import { RepoPickerModal, type RepoChoice } from "./ui/repo-picker-modal";
import { selectionForCreate, selectionForExisting, type RepoSelection } from "./util/repo-choice";
import { ConflictModal } from "./ui/conflict-modal";
import { GitSync } from "./sync/git-sync";
import { SyncQueue } from "./sync/queue";
import { createRepo, getRepo } from "./github/api";
import { PLUGIN_ID } from "./constants";
import { decideReconcileAction } from "./util/reconcile";
import { defaultExcludePatterns, isExcluded } from "./util/exclude";
import type { UnsafePath } from "./util/path-safety";
import {
  DEFAULT_SETTINGS,
  type ConflictFile,
  type PluginSettings,
  type SyncStatus,
} from "./types";

/** Pure helper: keep only paths that are not excluded. */
export function collectSyncableFiles(files: string[], patterns: string[]): string[] {
  return files.filter((path) => !isExcluded(path, patterns));
}

export default class GithubRepoSyncPlugin extends Plugin {
  settings!: PluginSettings;
  private statusBar!: StatusBarItem;
  private ribbonEl!: HTMLElement;
  private gitSync: GitSync | null = null;
  private syncQueue: SyncQueue | null = null;
  private settingsTab: GithubRepoSyncSettingsTab | null = null;
  private warnedUnsafe = new Set<string>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.statusBar = new StatusBarItem(this);
    this.statusBar.onClick(() => void this.triggerManualSync());

    this.ribbonEl = this.addRibbonIcon("refresh-cw", "Sync vault now", () =>
      void this.triggerManualSync()
    );
    this.ribbonEl.addClass("github-repo-sync-ribbon");

    this.settingsTab = new GithubRepoSyncSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.addCommand({
      id: "sync-now",
      name: "Sync vault now",
      callback: () => void this.triggerManualSync(),
    });

    this.registerVaultEvents();
    this.registerFocusSync();

    if (this.isConnected()) {
      await this.bootSyncEngine();
    }

    this.app.workspace.onLayoutReady(() => {
      if (this.settings.syncOnStartup) void this.runFullSync();
    });
    this.setStatus("idle");
  }

  onunload(): void {
    this.syncQueue?.stop();
    void this.syncQueue?.flushNow();
  }

  // ── Settings ────────────────────────────────────────────────────────────────

  async loadSettings(): Promise<void> {
    const saved = ((await this.loadData()) ?? {}) as Partial<PluginSettings>;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    if (!Array.isArray(this.settings.excludePatterns) || this.settings.excludePatterns.length === 0) {
      // Seed the editable list with the defaults so the setting is not shown empty.
      this.settings.excludePatterns = defaultExcludePatterns(
        this.app.vault.configDir,
        this.settings.includeConfigDir
      );
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private excludePatterns(): string[] {
    return [
      ...this.settings.excludePatterns,
      // The plugin's own settings file holds the token — never sync it.
      `${this.app.vault.configDir}/plugins/${PLUGIN_ID}/data.json`,
    ];
  }

  private syncableFiles(): string[] {
    return collectSyncableFiles(
      this.app.vault.getFiles().map((file) => file.path),
      this.excludePatterns()
    );
  }

  /** Vault root on desktop; "" on mobile, where the adapter has no path. */
  private getVaultPath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  }

  private isConnected(): boolean {
    const s = this.settings;
    return Boolean(s.githubToken && s.githubUsername && s.repoOwner && s.repoName);
  }

  // ── Status ──────────────────────────────────────────────────────────────────

  setStatus(status: SyncStatus, detail?: string): void {
    this.statusBar.set(status, detail);

    const active = status === "pulling" || status === "pushing" || status === "connecting";
    this.ribbonEl.toggleClass("is-syncing", active);
    this.ribbonEl.toggleClass("is-error", status === "error");
    this.ribbonEl.toggleClass("is-conflict", status === "conflict");
    this.ribbonEl.setAttribute(
      "aria-label",
      detail ? `Sync vault now — ${detail}` : "Sync vault now"
    );
  }

  // ── Connection / repository selection ───────────────────────────────────────

  async onConnected(token: string, username: string): Promise<void> {
    this.settings.githubToken = token;
    this.settings.githubUsername = username;
    await this.saveSettings();
    this.openRepoPicker();
  }

  openRepoPicker(): void {
    new RepoPickerModal(this.app, {
      token: this.settings.githubToken,
      vaultName: this.app.vault.getName(),
      onChoose: (choice) => this.applyRepoChoice(choice),
    }).open();
  }

  /** Re-render the settings tab after connection or repository state changes. */
  refreshSettingsTab(): void {
    this.settingsTab?.update();
  }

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
        selection = selectionForExisting(
          choice.owner,
          choice.name,
          repo?.default_branch,
          choice.branch
        );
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

  private makeGitSync(): GitSync {
    const s = this.settings;
    return new GitSync({
      adapter: this.app.vault.adapter,
      vaultPath: this.getVaultPath(),
      token: s.githubToken,
      username: s.githubUsername,
      repoName: s.repoName,
      branch: s.branch,
      remoteUrl: `https://github.com/${s.repoOwner}/${s.repoName}.git`,
      onSkip: (unsafe) => this.notifyUnsafe(unsafe),
    });
  }

  /** §10.1–10.2: reconcile the vault and the chosen repo without overwriting. */
  private async initializeRepo(): Promise<boolean> {
    if (!this.isConnected()) return false;

    this.setStatus("connecting");
    const sync = this.makeGitSync();
    const files = this.syncableFiles();
    const alreadyInitialized = (await sync.isInitialized()) && (await sync.hasLocalBranch());
    const remoteHasBranch = await sync.hasRemoteBranch();

    const action = decideReconcileAction({
      alreadyInitialized,
      repoExists: true,
      repoIsEmpty: !remoteHasBranch,
      vaultHasFiles: files.length > 0,
    });

    if (action === "block") {
      this.setStatus("error", "repository not empty");
      new Notice(
        "This repository already has content and this vault is not empty. Open an empty vault to clone it, or choose an empty repository. Nothing was changed."
      );
      return false;
    }

    if (action === "init-push") {
      await sync.initAndPush(files);
      new Notice(`Initialised ${this.settings.repoOwner}/${this.settings.repoName}.`);
    } else if (action === "clone") {
      const hadCommits = await sync.clone();
      if (!hadCommits) await sync.initAndPush(files);
      new Notice(`Cloned ${this.settings.repoOwner}/${this.settings.repoName}.`);
    }

    await this.bootSyncEngine();
    this.setStatus("idle");
    return true;
  }

  async disconnect(): Promise<void> {
    this.syncQueue?.stop();
    this.syncQueue = null;
    this.gitSync = null;

    this.settings.githubToken = "";
    this.settings.githubUsername = "";
    this.settings.repoOwner = "";
    this.settings.repoName = "";
    this.settings.branch = "main";
    await this.saveSettings();
    this.setStatus("idle");
    this.refreshSettingsTab();
    new Notice("Disconnected from GitHub.");
  }

  // ── Sync engine ─────────────────────────────────────────────────────────────

  private async bootSyncEngine(): Promise<void> {
    if (!this.isConnected()) return;

    const gitSync = this.makeGitSync();
    this.gitSync = gitSync;
    this.syncQueue = new SyncQueue(
      async (changed) => {
        const result = await gitSync.sync(changed);
        if (result.conflictFiles.length > 0) this.showConflictModal(result.conflictFiles);
        return result;
      },
      {
        debounceMs: this.settings.syncIntervalMs,
        onStatus: (status, detail) => {
          this.setStatus(status, detail);
          if (status === "idle") {
            this.settings.lastSyncTime = Date.now();
            void this.saveSettings();
          }
        },
      }
    );
    this.restartPeriodicSync();
  }

  restartPeriodicSync(): void {
    if (!this.syncQueue) return;
    this.syncQueue.startPeriodic(this.settings.syncIntervalMinutes * 60_000);
  }

  private registerVaultEvents(): void {
    this.registerEvent(
      this.app.vault.on("modify", (file: TAbstractFile) => {
        if (file instanceof TFile) this.enqueuePath(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file: TAbstractFile) => {
        if (file instanceof TFile) this.enqueuePath(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file: TAbstractFile) => {
        this.enqueuePath(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        this.enqueuePath(oldPath);
        if (file instanceof TFile) {
          this.enqueuePath(file.path);
        } else if (file instanceof TFolder) {
          const prefix = `${file.path}/`;
          for (const f of this.app.vault.getFiles()) {
            if (f.path.startsWith(prefix)) this.enqueuePath(f.path);
          }
        }
      })
    );
  }

  private registerFocusSync(): void {
    const maybePull = () => {
      if (this.settings.syncOnFocus) void this.pullRemoteChanges();
    };
    this.registerDomEvent(window, "focus", maybePull);
    this.registerDomEvent(document, "visibilitychange", () => {
      if (!document.hidden) maybePull();
    });
  }

  private enqueuePath(path: string): void {
    if (!this.syncQueue || !this.settings.autoSync) return;
    if (isExcluded(path, this.excludePatterns())) return;
    this.syncQueue.enqueue(path);
  }

  /** Enqueue every syncable file and run one full sync. */
  private async runFullSync(): Promise<void> {
    if (!this.syncQueue) return;
    for (const path of this.syncableFiles()) this.syncQueue.enqueue(path);
    await this.syncQueue.flushNow();
  }

  async triggerManualSync(): Promise<void> {
    if (!this.syncQueue || !this.gitSync) {
      new Notice("GitHub Repo Sync: not connected. Open settings to set it up.");
      return;
    }
    await this.runFullSync();
  }

  /** Pull-only, used when the window or app regains focus. */
  private async pullRemoteChanges(): Promise<void> {
    if (!this.gitSync || !this.syncQueue) return;
    this.setStatus("pulling");
    try {
      const conflicts = await this.syncQueue.runExclusive(() => this.gitSync!.pull());
      if (conflicts.length > 0) {
        this.setStatus("conflict");
        this.showConflictModal(conflicts);
      } else {
        this.setStatus("idle");
      }
    } catch (err) {
      this.setStatus("error", err instanceof Error ? err.message : String(err));
    }
  }

  private showConflictModal(conflicts: ConflictFile[]): void {
    new ConflictModal(this.app, conflicts, async (filepath, resolved) => {
      if (!this.gitSync) return;
      const remaining = await this.gitSync.resolveConflict(filepath, resolved);
      if (remaining === 0) {
        this.settings.lastSyncTime = Date.now();
        await this.saveSettings();
        this.setStatus("idle");
      }
    }).open();
  }

  private notifyUnsafe(unsafe: UnsafePath[]): void {
    const fresh = unsafe.filter((u) => !this.warnedUnsafe.has(u.path));
    if (fresh.length === 0) return;
    for (const u of fresh) this.warnedUnsafe.add(u.path);
    const names = fresh
      .map((u) => u.path)
      .slice(0, 5)
      .join(", ");
    new Notice(
      `Skipped ${fresh.length} path(s) that cannot sync across platforms: ${names}`
    );
  }
}
