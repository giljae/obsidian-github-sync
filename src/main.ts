// MUST stay first: installs the global Buffer on mobile before anything else loads.
import "./buffer-shim";
import { Notice, Plugin } from "obsidian";
import { StatusBarItem } from "./ui/status-bar";
import { GithubRepoSyncSettingsTab } from "./ui/settings-tab";
import { RepoPickerModal, type RepoChoice } from "./ui/repo-picker-modal";
import { DEFAULT_SETTINGS, type PluginSettings, type SyncStatus } from "./types";

export default class GithubRepoSyncPlugin extends Plugin {
  settings!: PluginSettings;
  private statusBar!: StatusBarItem;
  private ribbonEl!: HTMLElement;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.statusBar = new StatusBarItem(this);
    this.statusBar.onClick(() => void this.triggerManualSync());

    this.ribbonEl = this.addRibbonIcon("refresh-cw", "Sync vault now", () =>
      void this.triggerManualSync()
    );
    this.ribbonEl.addClass("github-repo-sync-ribbon");

    this.addSettingTab(new GithubRepoSyncSettingsTab(this.app, this));
    this.addCommand({
      id: "sync-now",
      name: "Sync vault now",
      callback: () => void this.triggerManualSync(),
    });

    this.setStatus("idle");
  }

  async loadSettings(): Promise<void> {
    const saved = ((await this.loadData()) ?? {}) as Partial<PluginSettings>;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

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

  /** Called after a successful Device Flow login. */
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

  /** Completed in the plugin-wiring task. */
  async applyRepoChoice(choice: RepoChoice): Promise<void> {
    new Notice(`Repository selected (${choice.kind}). Wiring completes on next step.`);
  }

  async disconnect(): Promise<void> {
    this.settings.githubToken = "";
    this.settings.githubUsername = "";
    this.settings.repoOwner = "";
    this.settings.repoName = "";
    this.settings.branch = "main";
    await this.saveSettings();
    this.setStatus("idle");
    new Notice("Disconnected from GitHub.");
  }

  /** Restarts the periodic sync timer (wired in the plugin-wiring task). */
  restartPeriodicSync(): void {
    /* wired later */
  }

  async triggerManualSync(): Promise<void> {
    new Notice("GitHub Repo Sync: not connected yet. Open settings to set it up.");
  }
}
