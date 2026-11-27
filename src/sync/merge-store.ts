import { GIT_DIR } from "../constants";
import type { FsLike } from "./types";

/** Persisted while a merge has conflicts the user has not resolved yet. */
export interface MergeState {
  /** Remote commit being merged in (the merge commit's second parent). */
  theirs: string;
  /** Files that still need a decision. */
  paths: string[];
}

/** Reads and writes the pending-conflict record so it survives a restart. */
export class MergeStore {
  constructor(
    private readonly fs: FsLike,
    private readonly dir: string
  ) {}

  private location(): string {
    return `${this.dir}/${GIT_DIR}/MERGE_STATE.json`;
  }

  async load(): Promise<MergeState | null> {
    try {
      const raw = (await this.fs.promises.readFile(this.location(), {
        encoding: "utf8",
      })) as string;
      return JSON.parse(raw) as MergeState;
    } catch {
      return null;
    }
  }

  async save(state: MergeState | null): Promise<void> {
    if (state) {
      await this.fs.promises.writeFile(this.location(), JSON.stringify(state));
    } else {
      await this.fs.promises.unlink(this.location());
    }
  }
}
