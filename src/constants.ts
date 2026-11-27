// Replaced at build time by esbuild `define` (see esbuild.config.mjs) and by
// vitest `define` (see vitest.config.ts).
declare const __CLIENT_ID__: string;

export const CLIENT_ID: string = __CLIENT_ID__;

export const PLUGIN_ID = "obsidian-github-sync";
export const PLUGIN_NAME = "GitHub Repo Sync";

export const GITHUB_DEVICE_URL = "https://github.com/login/device/code";
export const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
export const GITHUB_API_BASE = "https://api.github.com";

export const DEFAULT_BRANCH = "main";
export const SYNC_DEBOUNCE_MS = 3000;

export const GIT_AUTHOR_NAME = "GithubRepoSync";
export const GIT_AUTHOR_EMAIL = "sync@obsidian.local";
export const GIT_DIR = ".git";
export const MERGE_STATE_FILE = "MERGE_STATE.json";
