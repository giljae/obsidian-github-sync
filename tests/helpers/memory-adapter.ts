/**
 * Minimal in-memory implementation of the Obsidian DataAdapter surface the fs
 * bridge uses. Paths are vault-relative; `list` returns full relative paths,
 * matching Obsidian.
 */
type Entry = { type: "file" | "folder"; data: Uint8Array };

export class MemoryAdapter {
  private entries = new Map<string, Entry>();

  private norm(path: string): string {
    return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  }

  private ensureFolder(path: string): void {
    const normalised = this.norm(path);
    if (normalised === "") return;
    let acc = "";
    for (const part of normalised.split("/")) {
      acc = acc ? `${acc}/${part}` : part;
      if (!this.entries.has(acc)) {
        this.entries.set(acc, { type: "folder", data: new Uint8Array() });
      }
    }
  }

  async mkdir(path: string): Promise<void> {
    this.ensureFolder(path);
  }

  async write(path: string, data: string): Promise<void> {
    const normalised = this.norm(path);
    this.ensureFolder(normalised.split("/").slice(0, -1).join("/"));
    this.entries.set(normalised, { type: "file", data: new TextEncoder().encode(data) });
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    const normalised = this.norm(path);
    this.ensureFolder(normalised.split("/").slice(0, -1).join("/"));
    this.entries.set(normalised, { type: "file", data: new Uint8Array(data) });
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    const entry = this.entries.get(this.norm(path));
    if (!entry || entry.type !== "file") throw new Error("ENOENT");
    return entry.data.slice().buffer;
  }

  async remove(path: string): Promise<void> {
    const normalised = this.norm(path);
    for (const key of [...this.entries.keys()]) {
      if (key === normalised || key.startsWith(`${normalised}/`)) this.entries.delete(key);
    }
  }

  async rmdir(path: string): Promise<void> {
    await this.remove(path);
  }

  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const normalised = this.norm(path);
    if (normalised !== "" && !this.entries.has(normalised)) throw new Error("ENOENT");
    const prefix = normalised ? `${normalised}/` : "";
    const files: string[] = [];
    const folders: string[] = [];
    for (const [key, entry] of this.entries) {
      if (key === normalised || !key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) continue;
      (entry.type === "file" ? files : folders).push(key);
    }
    return { files, folders };
  }

  async stat(
    path: string
  ): Promise<{ type: "file" | "folder"; size: number; mtime: number; ctime: number } | null> {
    const normalised = this.norm(path);
    if (normalised === "") return { type: "folder", size: 0, mtime: 0, ctime: 0 };
    const entry = this.entries.get(normalised);
    if (!entry) return null;
    return { type: entry.type, size: entry.data.byteLength, mtime: 0, ctime: 0 };
  }
}
