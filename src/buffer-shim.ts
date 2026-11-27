// MUST stay first in main.ts: defines global Buffer on mobile before anything
// else loads. Node globals do not exist in Obsidian's mobile runtime.
import { Buffer as NodeBuffer } from "buffer";

if (typeof globalThis.Buffer === "undefined") {
  (globalThis as unknown as { Buffer: typeof NodeBuffer }).Buffer = NodeBuffer;
}

export {};
