import { App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import type GithubRepoSyncPlugin from "../main";
import { configExcludePatterns } from "../util/exclude";
import { DeviceFlowModal } from "./device-flow-modal";
import { repositoryRow } from "./repo-row";

/**
 * Settings are declared with Obsidian's declarative settings API so they show up
 * in the settings search. Values are read from, and written to, the plugin's
 * settings through `getControlValue` / `setControlValue`.
 */
export class GithubRepoSyncSettingsTab extends PluginSettingTab {
  plugin: GithubRepoSyncPlugin;

  constructor(app: App, plugin: GithubRepoSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    const connected = Boolean(s.githubToken);
    const repoRow = repositoryRow(s);
    const chosen = Boolean(s.repoOwner && s.repoName);
    const accountDesc = connected
      ? s.githubUsername
        ? `Signed in as @${s.githubUsername}`
        : "Signed in. Loading your GitHub account name…"
      : "";

    const account: SettingDefinitionItem[] = connected
      ? [
          { name: "Connected account", desc: accountDesc },
          {
            name: "Repository",
            desc: repoRow.description,
            render: (setting) => {
              repoRow.actions.forEach((action, index) => {
                setting.addButton((button) => {
                  button.setButtonText(action.label);
                  // The common case when nothing is chosen: reuse a repo.
                  if (index === 0 && !chosen) button.setCta();
                  button.onClick(() => this.plugin.openRepoPicker(action.view));
                  return button;
                });
              });
            },
          },
          {
            name: "Test network",
            desc: "Check whether Obsidian can reach github.com and api.github.com from this device.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Test network").onClick(() => void this.plugin.testGitHubConnectivity())
              );
            },
          },
          {
            name: "Disconnect",
            desc: "Sign out and stop syncing on this device.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Disconnect").setDestructive().onClick(() => {
                  void this.plugin.disconnect();
                })
              );
            },
          },
        ]
      : [
          {
            name: "Connect GitHub",
            desc: "Authorize access to your private repos. Opens a browser window.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Connect GitHub").setCta().onClick(() => this.connect())
              );
            },
          },
          {
            name: "Personal access token",
            desc: 'Paste a token with repo scope if device login fails on mobile. Create one at github.com/settings/tokens.',
            render: (setting) => {
              let value = "";
              setting.addText((text) => {
                text.inputEl.type = "password";
                text.setPlaceholder("ghp_… or github_pat_…");
                text.onChange((v) => {
                  value = v;
                });
                return text;
              });
              setting.addButton((button) =>
                button.setButtonText("Save token").onClick(() => {
                  void this.plugin.connectWithPersonalAccessToken(value).then(() => this.update());
                })
              );
            },
          },
          {
            name: "Test network",
            desc: "Check whether Obsidian can reach GitHub before signing in.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Test network").onClick(() => void this.plugin.testGitHubConnectivity())
              );
            },
          },
        ];

    return [
      ...account,
      {
        type: "group",
        heading: "Sync schedule",
        items: [
          {
            name: "Auto-sync on change",
            desc: "Sync shortly after you edit a file.",
            control: { type: "toggle", key: "autoSync" },
          },
          {
            name: "Sync on startup",
            desc: "Run a full sync when Obsidian opens.",
            control: { type: "toggle", key: "syncOnStartup" },
          },
          {
            name: "Sync debounce (ms)",
            desc: "Wait this long after the last edit before syncing.",
            control: { type: "slider", key: "syncIntervalMs", min: 1000, max: 10000, step: 500 },
          },
          {
            name: "Periodic sync (minutes)",
            desc: "Run a full sync this often in the background. 0 disables it.",
            control: { type: "slider", key: "syncIntervalMinutes", min: 0, max: 60, step: 1 },
          },
          {
            name: "Sync on focus",
            desc: "Pull remote changes when the window or app regains focus.",
            control: { type: "toggle", key: "syncOnFocus" },
          },
        ],
      },
      {
        type: "group",
        heading: "What to sync",
        items: [
          {
            name: "Excluded patterns",
            desc: "One pattern per line. These paths are never synced.",
            control: { type: "textarea", key: "excludePatterns", rows: 4 },
          },
          {
            name: "Include Obsidian config",
            desc: "Also sync the config folder (device-specific; off by default).",
            control: { type: "toggle", key: "includeConfigDir" },
          },
        ],
      },
      {
        type: "group",
        heading: "Run a sync",
        items: [
          {
            name: "Sync now",
            desc: "Push local changes and pull remote changes immediately.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Sync now").onClick(() => void this.plugin.triggerManualSync())
              );
            },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    const value = (this.plugin.settings as unknown as Record<string, unknown>)[key];
    if (key === "excludePatterns") return (value as string[]).join("\n");
    return value;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const mutable = this.plugin.settings as unknown as Record<string, unknown>;

    if (key === "excludePatterns") {
      mutable[key] = String(value)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } else if (key === "includeConfigDir") {
      const wasIncluding = this.plugin.settings.includeConfigDir;
      const nowIncluding = Boolean(value);
      mutable[key] = nowIncluding;
      if (wasIncluding !== nowIncluding) {
        // Swap the config-folder patterns in the editable list.
        const configDir = this.app.vault.configDir;
        const previous = new Set(configExcludePatterns(configDir, wasIncluding));
        const kept = this.plugin.settings.excludePatterns.filter((p) => !previous.has(p));
        this.plugin.settings.excludePatterns = [
          ...configExcludePatterns(configDir, nowIncluding),
          ...kept,
        ];
      }
    } else {
      mutable[key] = value;
    }

    await this.plugin.saveSettings();
    if (key === "syncIntervalMinutes") this.plugin.restartPeriodicSync();
    if (key === "includeConfigDir") this.update();
  }

  private connect(): void {
    new DeviceFlowModal(this.app, {
      onConnected: async (token, username) => {
        await this.plugin.onConnected(token, username);
        this.update();
      },
    }).open();
  }
}