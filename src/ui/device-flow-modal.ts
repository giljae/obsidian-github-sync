import { App, Modal, Notice, Setting } from "obsidian";
import { pollForToken, requestDeviceCode } from "../auth/github-device";
import { getAuthenticatedUser } from "../github/api";

export interface DeviceFlowModalOptions {
  onConnected: (token: string, username: string) => Promise<void>;
}

/** Runs GitHub Device Flow in a modal: show a code, poll, then report success. */
export class DeviceFlowModal extends Modal {
  private cancelled = false;

  constructor(
    app: App,
    private readonly opts: DeviceFlowModalOptions
  ) {
    super(app);
  }

  onOpen(): void {
    void this.run();
  }

  onClose(): void {
    this.cancelled = true;
    this.contentEl.empty();
  }

  private async run(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    new Setting(contentEl).setName("Connect GitHub").setHeading();
    const status = contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Requesting a code from GitHub…",
    });

    try {
      const flow = await requestDeviceCode();
      if (this.cancelled) return;

      status.setText("Open GitHub in your browser and enter this code:");
      contentEl.createDiv({ text: flow.user_code, cls: "github-repo-sync-user-code" });

      new Setting(contentEl)
        .addButton((b) =>
          b
            .setButtonText("Open GitHub")
            .setCta()
            .onClick(() => window.open(flow.verification_uri, "_blank"))
        )
        .addButton((b) =>
          b.setButtonText("Copy code").onClick(async () => {
            await navigator.clipboard.writeText(flow.user_code);
            new Notice("Code copied.");
          })
        );

      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: `${flow.verification_uri} — Waiting for authorization…`,
      });

      const token = await pollForToken(flow.device_code, flow.interval, flow.expires_in);
      if (this.cancelled) return;

      status.setText("Authorized. Saving connection…");
      let username = "";
      try {
        const user = await getAuthenticatedUser(token);
        username = user.login;
      } catch {
        // Token is valid; profile lookup can fail briefly on mobile after browser handoff.
      }

      await this.opts.onConnected(token, username);
      if (username) {
        new Notice(`Connected as @${username}.`);
      } else {
        new Notice("Connected to GitHub. Loading account name…");
      }
      this.close();
    } catch (err) {
      if (this.cancelled) return;
      const message = err instanceof Error ? err.message : String(err);
      status.setText(`Connection failed: ${message}`);
      new Notice(`Connection failed: ${message}`);
    }
  }
}