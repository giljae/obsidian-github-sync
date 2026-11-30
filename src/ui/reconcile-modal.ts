import { App, Modal, Setting } from "obsidian";

export interface ReconcileBlockedInfo {
  /** `owner/name`, for the message. */
  repo: string;
  reason: "collisions" | "unverifiable";
  /** Paths holding different content on each side (empty for `unverifiable`). */
  paths: string[];
  onChooseAnother: () => void;
}

/**
 * Shown when a populated repository could not be adopted. Names the paths that
 * stopped it, says that nothing was changed, and points out that vault-only
 * files — including the note Obsidian writes into a new vault — are not the
 * problem.
 */
export class ReconcileBlockedModal extends Modal {
  constructor(app: App, private info: ReconcileBlockedInfo) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    new Setting(contentEl).setName("Cannot merge this repository").setHeading();

    if (this.info.reason === "unverifiable") {
      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: `GitHub reports a truncated file listing for ${this.info.repo}, so the plugin cannot check every path safely.`,
      });
    } else {
      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: `These paths have different content in this vault and in ${this.info.repo}:`,
      });
      const list = contentEl.createEl("ul", { cls: "github-repo-sync-blocked-paths" });
      for (const path of this.info.paths.slice(0, 50)) list.createEl("li", { text: path });
      if (this.info.paths.length > 50) {
        list.createEl("li", { text: `…and ${this.info.paths.length - 50} more` });
      }
    }

    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Nothing was changed. Files that exist only in your vault — including the note Obsidian creates for a new vault — are not a problem: they are uploaded after a clone.",
    });

    const buttons = contentEl.createDiv({ cls: "github-repo-sync-conflict-buttons" });
    buttons
      .createEl("button", { text: "Choose another repository", cls: "mod-cta" })
      .addEventListener("click", () => {
        this.close();
        this.info.onChooseAnother();
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
