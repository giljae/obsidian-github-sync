import { App, Modal, Setting } from "obsidian";
import type { RepoSetupResult } from "../util/reconcile";

export interface ReconcileBlockedInfo {
  /** `owner/name`, for the message. */
  repo: string;
  result: Exclude<RepoSetupResult, { ok: true }>;
  /** Re-open the picker on the same view, to try this repository again. */
  onRetry: () => void;
  onChooseAnother: () => void;
}

/**
 * Shown when a repository could not be used. It always says what happened,
 * that nothing was changed, and what the user can do next — the blocked case
 * used to be a dead end that told people to open an empty vault.
 */
export class ReconcileBlockedModal extends Modal {
  constructor(app: App, private info: ReconcileBlockedInfo) {
    super(app);
  }

  private get retryable(): boolean {
    const { result } = this.info;
    return result.reason === "collisions" || result.reason === "upload-failed";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    const { result, repo } = this.info;
    new Setting(contentEl).setName(this.title()).setHeading();

    if (result.reason === "collisions") {
      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: result.unverified
          ? `These paths could not be written from ${repo} without overwriting what is here:`
          : `These paths already exist here and in ${repo} with different content, so cloning would overwrite one of them:`,
      });
      const list = contentEl.createEl("ul", { cls: "github-repo-sync-blocked-paths" });
      for (const path of result.paths.slice(0, 50)) list.createEl("li", { text: path });
      if (result.paths.length > 50) {
        list.createEl("li", { text: `…and ${result.paths.length - 50} more` });
      }
    }

    for (const line of this.body()) {
      contentEl.createEl("p", { cls: "setting-item-description", text: line });
    }

    const buttons = contentEl.createDiv({ cls: "github-repo-sync-conflict-buttons" });
    if (this.retryable) {
      buttons
        .createEl("button", { text: "Try again", cls: "mod-cta" })
        .addEventListener("click", () => {
          this.close();
          this.info.onRetry();
        });
    }
    buttons
      .createEl("button", { text: "Choose another repository", cls: this.retryable ? "" : "mod-cta" })
      .addEventListener("click", () => {
        this.close();
        this.info.onChooseAnother();
      });
  }

  private title(): string {
    switch (this.info.result.reason) {
      case "collisions":
        return "Cannot merge this repository";
      case "existing-checkout":
        return "This vault is already linked to a repository";
      case "unrelated-history":
        return "This repository holds different notes";
      case "upload-failed":
        return "Notes were downloaded but not uploaded";
    }
  }

  private body(): string[] {
    const { result, repo } = this.info;
    switch (result.reason) {
      case "collisions":
        return [
          "Nothing was changed, and the repository you were using is still selected.",
          "To use this repository, rename or move the files listed above, then choose this repository again. Files that exist only in your vault — including the note Obsidian creates for a new vault — are not a problem: they are uploaded after the clone.",
        ];
      case "existing-checkout":
        return [
          "This vault's folder already contains a git repository from an earlier setup. Cloning another repository into it would destroy that history, so the plugin stopped instead.",
          `Nothing was changed. To use ${repo} for this vault, move the vault's .git folder somewhere safe (or start a new vault), then connect again.`,
          "If you only wanted to switch to a different repository, choose one on the same account and branch you used before.",
        ];
      case "unrelated-history":
        return [
          `${repo} contains notes from a different setup, not this vault's history. Merging the two would combine unrelated notes, so the plugin stopped.`,
          "Nothing was changed, and the repository you were using is still selected. To bring this vault's notes to another device, follow the 'Adding another device' steps in the README instead.",
        ];
      case "upload-failed":
        return [
          `Your notes were downloaded from ${repo}, but uploading the files this vault has extra did not finish: ${result.error}`,
          "The next sync will try again. If it keeps failing, check that your GitHub account still has write access to this repository.",
        ];
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
