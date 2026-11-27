import { App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import type GithubRepoSyncPlugin from "../main";
import { DeviceFlowModal } from "./device-flow-modal";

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
    const connected = Boolean(s.githubToken && s.githubUsername);

    const account: SettingDefinitionItem[] = connected
      ? [
          { name: "Connected account", desc: `Signed in as @${s.githubUsername}` },
          {
            name: "Repository",
            desc: s.repoName
              ? `github.com/${s.repoOwner}/${s.repoName} (branch: ${s.branch})`
              : "No repository selected yet.",
          },
          { name: "Change repository", action: () => this.plugin.openRepoPicker() },
          {
            name: "Disconnect",
            action: () => {
              void this.plugin.disconnect().then(() => this.update());
            },
          },
        ]
      : [
          {
            name: "Connect GitHub",
            desc: "Authorize access to your private repos. Opens a browser window.",
            action: () => this.connect(),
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
            action: () => void this.plugin.triggerManualSync(),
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
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    if (key === "excludePatterns") {
      settings[key] = String(value)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } else {
      settings[key] = value;
    }
    await this.plugin.saveSettings();
    if (key === "syncIntervalMinutes") this.plugin.restartPeriodicSync();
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
