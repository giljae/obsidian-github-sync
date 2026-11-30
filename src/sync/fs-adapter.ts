import { Buffer } from "buffer/";
import type { DataAdapter } from "obsidian";

/** Node-style error carrying an errno `code`, which isomorphic-git inspects. */
function fsErr(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export interface FsStats {
  type: "file" | "dir";
  mode: number;
  size: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
  uid: number;
  gid: number;
  dev: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface AdapterStat {
  type: "file" | "folder";
  size?: number;
  mtime?: number;
  ctime?: number;
}

export interface FsPromises {
  readFile(path: string, options?: { encoding?: string }): Promise<Buffer | string>;
  writeFile(path: string, data: string | Buffer | Uint8Array): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  mkdir(path: string, options?: unknown): Promise<void>;
  rmdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
  stat(path: string): Promise<FsStats>;
  lstat(path: string): Promise<FsStats>;
  readlink(path: string): Promise<string>;
  symlink(target: string, path: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
}

/**
 * A Node-ish filesystem built on Obsidian's DataAdapter, for isomorphic-git.
 *
 * isomorphic-git works in terms of paths prefixed with the vault base path; the
 * adapter only understands vault-relative paths. On mobile the base path is empty
 * and isomorphic-git's paths are already relative, so they pass through.
 */
class AdapterFs implements FsPromises {
  private readonly base: string;

  constructor(
    private readonly adapter: DataAdapter,
    vaultPath: string
  ) {
    this.base = vaultPath.replace(/\\/g, "/").replace(/\/+$/, "");
  }

  /** Absolute (isomorphic-git) path → vault-relative (adapter) path. */
  private relative(path: string): string {
    // isomorphic-git joins paths as `${dir}/${fullpath}`, so an empty vaultPath
    // ("mobile, no base path") yields "./" and "./a.md" rather than "." / "a.md".
    const normalised = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
    const insideBase =
      this.base !== "" &&
      (normalised === this.base || normalised.startsWith(`${this.base}/`));
    if (insideBase) {
      return normalised.slice(this.base.length).replace(/^\/+/, "").replace(/^\.\/+/, "");
    }
    // "." and "./" (and "/." when isomorphic-git joins an empty dir) mean the root.
    if (normalised === "." || normalised === "/" || normalised === "./" || normalised === "/.") {
      return "";
    }
    return normalised.replace(/^\/+/, "").replace(/^\.\/+/, "");
  }

  private async makeParent(relativePath: string): Promise<void> {
    const slash = relativePath.lastIndexOf("/");
    if (slash <= 0) return;
    try {
      await this.adapter.mkdir(relativePath.slice(0, slash));
    } catch {
      /* parent already exists */
    }
  }

  async readFile(path: string, options?: { encoding?: string }): Promise<Buffer | string> {
    let raw: ArrayBuffer;
    try {
      raw = await this.adapter.readBinary(this.relative(path));
    } catch {
      throw fsErr("ENOENT", `ENOENT: no such file or directory, open '${path}'`);
    }
    const buffer = Buffer.from(raw);
    return options?.encoding === "utf8" ? buffer.toString("utf8") : buffer;
  }

  async writeFile(path: string, data: string | Buffer | Uint8Array): Promise<void> {
    const relativePath = this.relative(path);
    await this.makeParent(relativePath);
    if (typeof data === "string") {
      await this.adapter.write(relativePath, data);
      return;
    }
    // Copy into a fresh ArrayBuffer so a view over a larger buffer is not written.
    const bytes = Uint8Array.from(data);
    await this.adapter.writeBinary(relativePath, bytes.buffer);
  }

  async unlink(path: string): Promise<void> {
    try {
      await this.adapter.remove(this.relative(path));
    } catch {
      /* already gone */
    }
  }

  async readdir(path: string): Promise<string[]> {
    let listing: { files: string[]; folders: string[] };
    try {
      listing = await this.adapter.list(this.relative(path));
    } catch {
      throw fsErr("ENOENT", `ENOENT: no such file or directory, scandir '${path}'`);
    }
    const baseName = (full: string): string => full.slice(full.lastIndexOf("/") + 1);
    return [...listing.folders.map(baseName), ...listing.files.map(baseName)];
  }

  async mkdir(path: string): Promise<void> {
    try {
      await this.adapter.mkdir(this.relative(path));
    } catch {
      /* already exists */
    }
  }

  async rmdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
    try {
      await this.adapter.rmdir(this.relative(path), opts?.recursive === true);
    } catch {
      /* already gone */
    }
  }

  async stat(path: string): Promise<FsStats> {
    const relativePath = this.relative(path);

    let info: AdapterStat | null;
    if (relativePath === "") {
      info = { type: "folder", size: 0, mtime: Date.now(), ctime: Date.now() };
    } else {
      info = await this.adapter.stat(relativePath).catch(() => null);
      if (!info) {
        throw fsErr("ENOENT", `ENOENT: no such file or directory, stat '${path}'`);
      }
    }

    const isDirectory = info.type !== "file";
    const now = Date.now();
    return {
      type: isDirectory ? "dir" : "file",
      mode: isDirectory ? 0o040755 : 0o100644,
      size: info.size ?? 0,
      ino: 0,
      mtimeMs: info.mtime ?? now,
      ctimeMs: info.ctime ?? now,
      uid: 1,
      gid: 1,
      dev: 1,
      isFile: () => !isDirectory,
      isDirectory: () => isDirectory,
      isSymbolicLink: () => false,
    };
  }

  async lstat(path: string): Promise<FsStats> {
    return this.stat(path);
  }

  async readlink(path: string): Promise<string> {
    throw fsErr("EINVAL", `EINVAL: readlink is not supported '${path}'`);
  }

  async symlink(): Promise<void> {
    throw fsErr("EINVAL", "EINVAL: symlink is not supported");
  }

  async chmod(): Promise<void> {
    /* chmod is a no-op where there is no POSIX mode */
  }
}

export function createFsAdapter(
  adapter: DataAdapter,
  vaultPath: string
): { promises: FsPromises } {
  return { promises: new AdapterFs(adapter, vaultPath) };
}
