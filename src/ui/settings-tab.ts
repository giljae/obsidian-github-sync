import { App, ButtonComponent, Notice, PluginSettingTab, Setting } from "obsidian";
import type GithubRepoSyncPlugin from "../main";
import { requestDeviceCode, pollForToken } from "../auth/github-device";
import { getAuthenticatedUser } from "../github/api";

export class GithubRepoSyncSettingsTab extends PluginSettingTab {
  plugin: GithubRepoSyncPlugin;

  constructor(app: App, plugin: GithubRepoSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const settings = this.plugin.settings;

    // ── Account (general section: no heading, per Obsidian UI guidelines) ──────
    if (settings.githubToken && settings.githubUsername) {
      new Setting(containerEl)
        .setName("Connected account")
        .setDesc(`Signed in as @${settings.githubUsername}`)
        .addButton((button) =>
          button
            .setButtonText("Disconnect")
            .setWarning()
            .onClick(async () => {
              await this.plugin.disconnect();
              this.display();
            })
        );

      new Setting(containerEl)
        .setName("Repository")
        .setDesc(
          settings.repoName
            ? `github.com/${settings.repoOwner}/${settings.repoName} (branch: ${settings.branch})`
            : "No repository selected yet."
        )
        .addButton((button) =>
          button
            .setButtonText(settings.repoName ? "Change repository" : "Select repository")
            .setCta()
            .onClick(() => this.plugin.openRepoPicker())
        );
    } else {
      new Setting(containerEl)
        .setName("Connect GitHub account")
        .setDesc("Authorise access to your private repos. Opens a browser window.")
        .addButton((button) =>
          button
            .setButtonText("Connect GitHub")
            .setCta()
            .onClick(() => void this.startDeviceFlow(button))
        );
    }

    // ── Automatic sync ───────────────────────────────────────────────────────
    new Setting(containerEl).setName("Sync schedule").setHeading();

    new Setting(containerEl)
      .setName("Auto-sync on change")
      .setDesc("Sync shortly after you edit a file.")
      .addToggle((toggle) =>
        toggle.setValue(settings.autoSync).onChange(async (value) => {
          settings.autoSync = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Sync debounce (ms)")
      .setDesc("Wait this long after the last edit before syncing.")
      .addSlider((slider) =>
        slider
          .setLimits(1000, 10000, 500)
          .setValue(settings.syncIntervalMs)
          .setDynamicTooltip()
          .onChange(async (value) => {
            settings.syncIntervalMs = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Periodic sync (minutes)")
      .setDesc("Run a full sync this often in the background. 0 disables it.")
      .addSlider((slider) =>
        slider
          .setLimits(0, 60, 1)
          .setValue(settings.syncIntervalMinutes)
          .setDynamicTooltip()
          .onChange(async (value) => {
            settings.syncIntervalMinutes = value;
            await this.plugin.saveSettings();
            this.plugin.restartPeriodicSync();
          })
      );

    new Setting(containerEl)
      .setName("Sync on focus")
      .setDesc("Pull remote changes when the window or app regains focus.")
      .addToggle((toggle) =>
        toggle.setValue(settings.syncOnFocus).onChange(async (value) => {
          settings.syncOnFocus = value;
          await this.plugin.saveSettings();
        })
      );

    // ── Exclusions ───────────────────────────────────────────────────────────
    new Setting(containerEl).setName("What to sync").setHeading();

    new Setting(containerEl)
      .setName("Excluded patterns")
      .setDesc("One pattern per line. These paths are never synced.")
      .addTextArea((area) =>
        area.setValue(settings.excludePatterns.join("\n")).onChange(async (value) => {
          settings.excludePatterns = value
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Include Obsidian config")
      .setDesc("Also sync the config folder (device-specific; off by default).")
      .addToggle((toggle) =>
        toggle.setValue(settings.includeConfigDir).onChange(async (value) => {
          settings.includeConfigDir = value;
          await this.plugin.saveSettings();
        })
      );

    // ── Manual sync ──────────────────────────────────────────────────────────
    new Setting(containerEl).setName("Run a sync").setHeading();

    new Setting(containerEl)
      .setName("Sync now")
      .setDesc("Push local changes and pull remote changes immediately.")
      .addButton((button) =>
        button.setButtonText("Sync now").onClick(() => void this.plugin.triggerManualSync())
      );

    if (settings.lastSyncTime > 0) {
      containerEl.createEl("p", {
        text: `Last synced: ${new Date(settings.lastSyncTime).toLocaleString()}`,
        cls: "setting-item-description",
      });
    }
  }

  private async startDeviceFlow(button: ButtonComponent): Promise<void> {
    button.setButtonText("Connecting…");
    button.buttonEl.disabled = true;

    try {
      const flow = await requestDeviceCode();

      const panel = this.containerEl.createDiv({ cls: "github-repo-sync-device-panel" });
      panel.createEl("p", { text: "Authorize on GitHub" });
      panel.createEl("p", {
        text: "In your browser, open the link below and type this code.",
        cls: "setting-item-description",
      });
      panel.createEl("a", { text: flow.verification_uri, href: flow.verification_uri });
      panel.createDiv({ text: flow.user_code, cls: "github-repo-sync-user-code" });
      panel.createEl("p", {
        text: "Waiting for you to finish in the browser…",
        cls: "setting-item-description",
      });

      button.setButtonText("Cancel");
      button.buttonEl.disabled = false;
      window.open(flow.verification_uri, "_blank");

      const token = await pollForToken(flow.device_code, flow.interval, flow.expires_in);
      const user = await getAuthenticatedUser(token);

      panel.remove();
      await this.plugin.onConnected(token, user.login);
      new Notice(`Connected as @${user.login}.`);
      this.display();
    } catch (err) {
      this.containerEl.querySelector(".github-repo-sync-device-panel")?.remove();
      new Notice(`Connection failed: ${err instanceof Error ? err.message : String(err)}`);
      button.setButtonText("Connect GitHub");
      button.buttonEl.disabled = false;
    }
  }
}
