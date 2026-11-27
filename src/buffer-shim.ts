// MUST stay first in main.ts: provides a global Buffer on mobile, where Node's
// Buffer does not exist but isomorphic-git references it directly.
import { Buffer as NodeBuffer } from "buffer/";

if (typeof window !== "undefined" && !("Buffer" in window)) {
  (window as unknown as { Buffer: unknown }).Buffer = NodeBuffer;
}

export {};
