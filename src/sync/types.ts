import type { FsPromises } from "./fs-adapter";

export type { HttpClient } from "isomorphic-git";

/** The fs-like shape isomorphic-git accepts, typed so calls stay type-safe. */
export interface FsLike {
  promises: FsPromises;
}
