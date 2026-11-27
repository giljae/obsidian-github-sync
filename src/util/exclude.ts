/**
 * Simple glob matching used for sync exclusions.
 *
 * `*` matches any characters including `/`, so `<configDir>/*` covers a whole
 * subtree. Patterns are anchored (`^…$`).
 */
export function matchesGlob(path: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\?]/g, "\\$&");
  const regex = new RegExp(`^${escaped.replace(/\*/g, ".*")}$`);
  return regex.test(path);
}

export function isExcluded(path: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchesGlob(path, pattern));
}

/** OS-generated files that must never enter the repo. */
const OS_JUNK = [
  ".DS_Store",
  "*/.DS_Store",
  "._*",
  "*/._*",
  "Thumbs.db",
  "*/Thumbs.db",
  "desktop.ini",
  "*/desktop.ini",
  "*.tmp",
  ".trash/*",
  ".Trash/*",
];

/**
 * Default exclusions.
 *
 * `includeConfig` false → the whole config dir is excluded (device-specific).
 * `includeConfig` true  → config syncs, but volatile files are still dropped.
 * `.git` and OS junk are always excluded.
 */
export function defaultExcludePatterns(configDir: string, includeConfig: boolean): string[] {
  const patterns: string[] = [];

  if (includeConfig) {
    patterns.push(
      `${configDir}/workspace`,
      `${configDir}/workspace.json`,
      `${configDir}/plugins/*/data.json`
    );
  } else {
    patterns.push(configDir, `${configDir}/*`);
  }

  patterns.push(".git", ".git/*", ...OS_JUNK);
  return patterns;
}
