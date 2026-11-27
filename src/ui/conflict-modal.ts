import { App, Modal, Setting } from "obsidian";
import type { ConflictFile } from "../types";
import { diffLines } from "../util/conflict-diff";

/**
 * Side-by-side conflict resolution. Shows one conflicted file at a time with
 * Keep Mine / Keep Theirs / Open in Editor; each choice calls `onResolve`.
 */
export class ConflictModal extends Modal {
  private index = 0;

  constructor(
    app: App,
    private conflicts: ConflictFile[],
    private onResolve: (path: string, resolved: string) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.renderCurrent();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderCurrent(): void {
    const conflict = this.conflicts[this.index];
    if (!conflict) {
      this.close();
      return;
    }

    const { contentEl } = this;
    contentEl.empty();
    new Setting(contentEl).setName("Resolve conflict").setHeading();
    contentEl.createEl("p", {
      cls: "github-repo-sync-conflict-file",
      text: `File ${this.index + 1} of ${this.conflicts.length} · ${conflict.path}`,
    });

    const changed = diffLines(conflict.ours, conflict.theirs).filter(
      (line) => line.kind !== "same"
    );
    if (changed.length > 0) {
      const preview = contentEl.createDiv({ cls: "github-repo-sync-diff" });
      for (const line of changed) {
        const marker = line.kind === "removed" ? "-" : "+";
        preview.createDiv({
          cls: `github-repo-sync-diff-line github-repo-sync-${line.kind}`,
          text: `${marker} ${line.text}`,
        });
      }
    }

    const columns = contentEl.createDiv({ cls: "github-repo-sync-conflict-columns" });
    const mine = columns.createDiv({ cls: "github-repo-sync-conflict-column" });
    mine.createDiv({ cls: "github-repo-sync-conflict-label", text: "This device" });
    mine.createEl("pre", { text: conflict.ours });

    const theirs = columns.createDiv({ cls: "github-repo-sync-conflict-column" });
    theirs.createDiv({ cls: "github-repo-sync-conflict-label", text: "From GitHub" });
    theirs.createEl("pre", { text: conflict.theirs });

    const buttons = contentEl.createDiv({ cls: "github-repo-sync-conflict-buttons" });
    buttons
      .createEl("button", { text: "Keep this device", cls: "mod-cta" })
      .addEventListener("click", () => void this.choose(conflict.ours));
    buttons
      .createEl("button", { text: "Keep GitHub" })
      .addEventListener("click", () => void this.choose(conflict.theirs));
    buttons
      .createEl("button", { text: "Open file" })
      .addEventListener("click", () => {
        this.close();
        void this.app.workspace.openLinkText(conflict.path, "", false);
      });
  }

  private async choose(content: string): Promise<void> {
    const conflict = this.conflicts[this.index];
    await this.onResolve(conflict.path, content);
    this.index += 1;
    if (this.index >= this.conflicts.length) this.close();
    else this.renderCurrent();
  }
}
