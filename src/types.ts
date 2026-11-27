export interface PluginSettings {
  githubToken: string;
  githubUsername: string;
  repoOwner: string;
  repoName: string;
  branch: string;
  autoSync: boolean;
  syncIntervalMs: number;
  syncIntervalMinutes: number;
  syncOnFocus: boolean;
  syncOnStartup: boolean;
  excludePatterns: string[];
  includeConfigDir: boolean;
  lastSyncTime: number;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  githubToken: "",
  githubUsername: "",
  repoOwner: "",
  repoName: "",
  branch: "main",
  autoSync: true,
  syncIntervalMs: 3000,
  syncIntervalMinutes: 5,
  syncOnFocus: true,
  syncOnStartup: true,
  excludePatterns: [],
  includeConfigDir: false,
  lastSyncTime: 0,
};

export interface DeviceFlowResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface GitHubUser {
  login: string;
  id: number;
  name?: string;
  email?: string;
}

export interface GitHubRepo {
  name: string;
  full_name: string;
  owner: { login: string };
  private: boolean;
  default_branch: string;
  updated_at: string;
  permissions?: { push?: boolean; admin?: boolean; pull?: boolean };
  clone_url?: string;
  html_url?: string;
}

export type SyncStatus =
  | "idle"
  | "pulling"
  | "pushing"
  | "conflict"
  | "error"
  | "connecting";

export interface ConflictFile {
  path: string;
  ours: string;
  theirs: string;
}

export interface SyncResult {
  success: boolean;
  conflictFiles: ConflictFile[];
  error?: string;
}
