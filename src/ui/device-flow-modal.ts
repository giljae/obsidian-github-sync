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

      status.setText("In your browser, open the link below and type this code.");
      contentEl.createEl("a", { text: flow.verification_uri, href: flow.verification_uri });
      contentEl.createDiv({ text: flow.user_code, cls: "github-repo-sync-user-code" });
      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: "Waiting for you to finish in the browser…",
      });
      window.open(flow.verification_uri, "_blank");

      const token = await pollForToken(flow.device_code, flow.interval, flow.expires_in);
      if (this.cancelled) return;

      const user = await getAuthenticatedUser(token);
      await this.opts.onConnected(token, user.login);
      new Notice(`Connected as @${user.login}.`);
      this.close();
    } catch (err) {
      if (this.cancelled) return;
      const message = err instanceof Error ? err.message : String(err);
      status.setText(`Connection failed: ${message}`);
      new Notice(`Connection failed: ${message}`);
    }
  }
}
