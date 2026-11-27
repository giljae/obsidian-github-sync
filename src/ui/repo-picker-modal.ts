import { App, Modal, Setting } from "obsidian";
import { listRepos } from "../github/api";
import { filterRepoItems, toRepoItems, type RepoItem } from "../util/repo-filter";
import { vaultNameToRepoName } from "../util/repo-name";

export type RepoChoice =
  | { kind: "existing"; owner: string; name: string; branch: string }
  | { kind: "create"; name: string; private: boolean; description: string };

export interface RepoPickerOptions {
  token: string;
  vaultName: string;
  onChoose: (choice: RepoChoice) => Promise<void>;
}

/**
 * Searchable repo picker. Lists repos the user can push to, plus a
 * "create new" form prefilled with the vault-derived name.
 */
export class RepoPickerModal extends Modal {
  private items: RepoItem[] = [];
  private query = "";
  private listEl!: HTMLElement;

  constructor(app: App, private opts: RepoPickerOptions) {
    super(app);
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    new Setting(contentEl).setName("Select a repository").setHeading();
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Choose a private repository for this vault, or create a new one. Notes live in their own repo — never the plugin's own source repo.",
    });

    this.renderCreateForm(contentEl);

    new Setting(contentEl).setName("Existing repositories").setHeading();
    new Setting(contentEl).setName("Search").addText((text) =>
      text.setPlaceholder("Filter repositories…").onChange((value) => {
        this.query = value;
        this.renderList();
      })
    );

    this.listEl = contentEl.createDiv({ cls: "github-repo-sync-repo-list" });
    this.listEl.setText("Loading repositories…");

    try {
      this.items = toRepoItems(await listRepos(this.opts.token));
    } catch (err) {
      this.listEl.setText(
        `Could not load repositories: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    this.renderList();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderCreateForm(container: HTMLElement): void {
    const name = vaultNameToRepoName(this.opts.vaultName);
    let chosenName = name;
    let isPrivate = true;
    let description = `Obsidian vault: ${this.opts.vaultName}`;

    new Setting(container).setName("Create new repository").setHeading();

    new Setting(container)
      .setName("Name")
      .setDesc("Created under your GitHub account.")
      .addText((text) =>
        text.setValue(name).onChange((value) => {
          chosenName = value.trim();
        })
      );

    new Setting(container)
      .setName("Description")
      .addText((text) =>
        text.setValue(description).onChange((value) => {
          description = value;
        })
      );

    new Setting(container)
      .setName("Private")
      .setDesc("Keep the repository private (recommended).")
      .addToggle((toggle) =>
        toggle.setValue(true).onChange((value) => {
          isPrivate = value;
        })
      );

    new Setting(container).addButton((button) =>
      button
        .setButtonText("Create repository")
        .setCta()
        .onClick(async () => {
          if (!chosenName) return;
          await this.opts.onChoose({
            kind: "create",
            name: chosenName,
            private: isPrivate,
            description,
          });
          this.close();
        })
    );
  }

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.empty();
    const items = filterRepoItems(this.items, this.query);

    if (items.length === 0) {
      this.listEl.createEl("p", {
        cls: "setting-item-description",
        text: this.items.length === 0 ? "No repositories you can push to." : "No matches.",
      });
      return;
    }

    for (const item of items) {
      const row = this.listEl.createDiv({ cls: "github-repo-sync-repo-row" });
      const title = row.createDiv({ cls: "github-repo-sync-repo-title" });
      title.createSpan({ text: item.fullName });
      title.createSpan({
        cls: "github-repo-sync-repo-badge",
        text: item.private ? "private" : "public",
      });
      row.createDiv({
        cls: "setting-item-description",
        text: `default branch: ${item.defaultBranch}`,
      });
      row.addEventListener("click", () => void this.choose(item));
    }
  }

  private async choose(item: RepoItem): Promise<void> {
    await this.opts.onChoose({
      kind: "existing",
      owner: item.owner,
      name: item.name,
      branch: item.defaultBranch,
    });
    this.close();
  }
}
