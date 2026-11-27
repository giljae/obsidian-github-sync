// MUST stay first: installs the global Buffer on mobile before anything else loads.
import "./buffer-shim";
import { Notice, Plugin } from "obsidian";
import { StatusBarItem } from "./ui/status-bar";
import type { SyncStatus } from "./types";

export default class GithubRepoSyncPlugin extends Plugin {
  private statusBar!: StatusBarItem;
  private ribbonEl!: HTMLElement;

  async onload(): Promise<void> {
    this.statusBar = new StatusBarItem(this);
    this.statusBar.onClick(() => void this.triggerManualSync());

    this.ribbonEl = this.addRibbonIcon("refresh-cw", "Sync vault now", () =>
      void this.triggerManualSync()
    );
    this.ribbonEl.addClass("github-repo-sync-ribbon");

    this.addCommand({
      id: "sync-now",
      name: "Sync vault now",
      callback: () => void this.triggerManualSync(),
    });

    this.setStatus("idle");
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

  /** Fully wired in the plugin-wiring task. */
  async triggerManualSync(): Promise<void> {
    new Notice("GitHub Repo Sync: not connected yet. Open settings to set it up.");
  }
}
