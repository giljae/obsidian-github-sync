// MUST stay first: installs the global Buffer on mobile before anything else loads.
import "./buffer-shim";
import { Plugin } from "obsidian";

export default class GithubRepoSyncPlugin extends Plugin {
  async onload(): Promise<void> {
    // Wired incrementally in later tasks.
  }
}
