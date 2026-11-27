import esbuild from "esbuild";
import process from "node:process";
import { existsSync, readFileSync } from "node:fs";

/**
 * Load CLIENT_ID from .env if present. No dependency, and real environment
 * variables always win (so CI secrets are not overridden by a stray .env).
 */
function loadDotenv(path = ".env") {
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotenv();

const clientId = process.env.CLIENT_ID ?? "";
if (!clientId) {
  console.warn(
    "esbuild: CLIENT_ID is not set. Copy .env.example to .env and set your " +
      "GitHub OAuth App Client ID, or export CLIENT_ID. Device Flow login will " +
      "not work until it is set."
  );
}

const production = process.argv[2] === "production";

const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron"],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  define: { __CLIENT_ID__: JSON.stringify(clientId) },
};

if (production) {
  await esbuild.build(options);
} else {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("esbuild: watching for changes…");
}
