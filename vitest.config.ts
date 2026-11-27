import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      // Obsidian ships types only; tests run against a runtime mock.
      obsidian: resolve(__dirname, "tests/mocks/obsidian.ts"),
    },
  },
  // __CLIENT_ID__ is injected by esbuild at build time; vitest needs its own.
  define: {
    __CLIENT_ID__: JSON.stringify("test-client-id"),
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
