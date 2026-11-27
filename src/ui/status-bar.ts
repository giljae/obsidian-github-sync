import type { Plugin } from "obsidian";
import type { SyncStatus } from "../types";

const LABELS: Record<SyncStatus, string> = {
  idle: "✓ Up to date",
  pulling: "Checking GitHub…",
  pushing: "Publishing…",
  conflict: "⚠ Needs review",
  error: "✗ Sync failed",
  connecting: "Connecting to GitHub…",
};

/** Status-bar indicator in the bottom-right corner. */
export class StatusBarItem {
  private el: HTMLElement;

  constructor(plugin: Plugin) {
    this.el = plugin.addStatusBarItem();
    this.el.addClass("github-repo-sync-status");
    this.set("idle");
  }

  set(status: SyncStatus, detail?: string): void {
    this.el.setText(LABELS[status]);
    this.el.toggleClass(
      "is-syncing",
      status === "pulling" || status === "pushing" || status === "connecting"
    );
    this.el.toggleClass("is-error", status === "error");
    this.el.toggleClass("is-conflict", status === "conflict");
    this.el.setAttribute(
      "aria-label",
      detail ? `${LABELS[status]} — ${detail}` : LABELS[status]
    );
  }

  onClick(callback: () => void): void {
    this.el.onClickEvent(callback);
  }
}
