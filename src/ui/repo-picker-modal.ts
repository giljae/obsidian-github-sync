import { App, Modal, Setting } from "obsidian";
import { listRepos } from "../github/api";
import { filterRepoItems, toRepoItems, type RepoItem } from "../util/repo-filter";
import { vaultNameToRepoName } from "../util/repo-name";
import { DEFAULT_REPO_PICKER_VIEW, type RepoPickerView } from "./repo-picker-state";

export type RepoChoice =
  | { kind: "existing"; owner: string; name: string; branch: string }
  | { kind: "create"; name: string; private: boolean; description: string };

export interface RepoPickerOptions {
  token: string;
  vaultName: string;
  onChoose: (choice: RepoChoice) => Promise<void>;
}

/**
 * Repository picker with two views: "use an existing repository" (the default)
 * and "create a new repository". Only one view is shown at a time so the
 * existing-vs-create decision is explicit.
 */
export class RepoPickerModal extends Modal {
  private items: RepoItem[] = [];
  private query = "";
  private loading = true;
  private loadError: string | null = null;
  private view: RepoPickerView = DEFAULT_REPO_PICKER_VIEW;
  private listEl: HTMLElement | null = null;
  private panelsEl: HTMLElement | null = null;
  private readonly tabButtons: Partial<Record<RepoPickerView, HTMLElement>> = {};

  constructor(
    app: App,
    private opts: RepoPickerOptions,
    private initialView: RepoPickerView = DEFAULT_REPO_PICKER_VIEW
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.view = this.initialView;
    new Setting(contentEl).setName("Select a repository").setHeading();
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Your vault maps to the repository root. Choose a private repository you already have, or create a new one; files that exist only in the vault are uploaded.",
    });

    this.renderTabs(contentEl);
    this.panelsEl = contentEl.createDiv();
    this.renderPanels();
    void this.loadRepos();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderTabs(container: HTMLElement): void {
    const bar = container.createDiv({ cls: "github-repo-sync-picker-tabs" });
    const addTab = (view: RepoPickerView, label: string): void => {
      const button = bar.createEl("button", { text: label, cls: "github-repo-sync-picker-tab" });
      button.addEventListener("click", () => {
        this.view = view;
        this.renderPanels();
      });
      this.tabButtons[view] = button;
    };
    addTab("existing", "Use an existing repository");
    addTab("create", "Create a new repository");
  }

  private renderPanels(): void {
    if (!this.panelsEl) return;
    this.panelsEl.empty();
    this.listEl = null;

    for (const view of ["existing", "create"] as RepoPickerView[]) {
      this.tabButtons[view]?.toggleClass("is-active", this.view === view);
    }

    if (this.view === "existing") this.renderExistingPanel(this.panelsEl);
    else this.renderCreatePanel(this.panelsEl);
  }

  private renderExistingPanel(container: HTMLElement): void {
    new Setting(container).setName("Search").addText((text) =>
      text
        .setPlaceholder("Filter repositories…")
        .setValue(this.query)
        .onChange((value) => {
          this.query = value;
          this.renderList();
        })
    );

    this.renderManualEntry(container);

    this.listEl = container.createDiv({ cls: "github-repo-sync-repo-list" });
    this.renderList();
  }

  /** For repositories the list does not show (paging, a team, a typo in the filter). */
  private renderManualEntry(container: HTMLElement): void {
    let owner = "";
    let name = "";
    new Setting(container)
      .setName("Use a repository not listed")
      .setDesc("Type the owner and repository name.")
      .addText((text) =>
        text.setPlaceholder("owner").onChange((value) => {
          owner = value.trim();
        })
      )
      .addText((text) =>
        text.setPlaceholder("repository").onChange((value) => {
          name = value.trim();
        })
      )
      .addButton((button) =>
        button.setButtonText("Use").onClick(() => {
          if (!owner || !name) return;
          void this.chooseManual(owner, name);
        })
      );
  }

  private renderCreatePanel(container: HTMLElement): void {
    const defaultName = vaultNameToRepoName(this.opts.vaultName);
    let chosenName = defaultName;
    let isPrivate = true;
    let description = `Obsidian vault: ${this.opts.vaultName}`;

    new Setting(container)
      .setName("Name")
      .setDesc("Created under your GitHub account.")
      .addText((text) =>
        text.setValue(defaultName).onChange((value) => {
          chosenName = value.trim();
        })
      );

    new Setting(container).setName("Description").addText((text) =>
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

  private async loadRepos(): Promise<void> {
    try {
      this.items = toRepoItems(await listRepos(this.opts.token));
      this.loadError = null;
    } catch (err) {
      this.loadError = `Could not load repositories: ${
        err instanceof Error ? err.message : String(err)
      }`;
    } finally {
      this.loading = false;
      this.renderList();
    }
  }

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.empty();

    if (this.loadError) {
      this.listEl.setText(this.loadError);
      return;
    }
    if (this.loading && this.items.length === 0) {
      this.listEl.setText("Loading repositories…");
      return;
    }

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
      const main = row.createDiv({ cls: "github-repo-sync-repo-main" });
      const title = main.createDiv({ cls: "github-repo-sync-repo-title" });
      title.createSpan({ text: item.fullName });
      title.createSpan({
        cls: "github-repo-sync-repo-badge",
        text: item.private ? "private" : "public",
      });
      main.createDiv({
        cls: "setting-item-description",
        text: `default branch: ${item.defaultBranch}`,
      });
      row.addEventListener("click", () => void this.choose(item));

      const action = row.createEl("button", {
        text: "Use this repository",
        cls: "github-repo-sync-repo-action",
      });
      action.addEventListener("click", (event) => {
        event.stopPropagation();
        void this.choose(item);
      });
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

  private async chooseManual(owner: string, name: string): Promise<void> {
    // The repository's real default branch replaces this in applyRepoChoice.
    await this.opts.onChoose({ kind: "existing", owner, name, branch: "main" });
    this.close();
  }
}
