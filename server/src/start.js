// Production mode set here rather than in package.json, so `npm start` works on Windows too.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.NODE_ENV = "production";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
spawnSync(process.execPath, [path.join(root, "scripts/sync-from-github.mjs")], {
  cwd: root,
  stdio: "inherit",
});

await import("./index.js");
