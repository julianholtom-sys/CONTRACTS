// Fast-forward this checkout to the same branch on GitHub.
// Untracked files are left in place. A failed fetch does not stop Cursor or the app.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hook = process.argv.includes("--hook");
const quiet = process.argv.includes("--quiet") || hook;

function run(args) {
  return spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout: 45000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

function log(line) {
  if (!quiet) console.log(line);
}

let summary = "GitHub sync did not run";
const inside = run(["rev-parse", "--is-inside-work-tree"]);
if (inside.status !== 0) {
  summary = "Not a git checkout";
} else {
  const fetched = run(["fetch", "origin"]);
  if (fetched.status !== 0) {
    summary = "Could not reach GitHub. Kept the files already here.";
    log(summary);
    if (fetched.stderr) log(fetched.stderr.trim());
  } else {
    const branch = (run(["rev-parse", "--abbrev-ref", "HEAD"]).stdout || "").trim();
    const upstream = run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
    let pulled;
    if (upstream.status === 0) {
      pulled = run(["pull", "--ff-only"]);
    } else if (branch && branch !== "HEAD") {
      pulled = run(["pull", "--ff-only", "origin", branch]);
    } else {
      pulled = { status: 1, stderr: "Detached checkout. Fetched GitHub and left this checkout where it is." };
    }
    if (pulled.status === 0) {
      const head = (run(["rev-parse", "--short", "HEAD"]).stdout || "").trim();
      summary = `Fast-forwarded ${branch} to GitHub (${head}).`;
      log(summary);
    } else {
      summary = `Fetched GitHub. This checkout was not fast-forwarded: ${(pulled.stderr || pulled.stdout || "").trim()}`;
      log(summary);
    }
  }
}

if (hook) {
  console.log(JSON.stringify({ additional_context: summary }));
}
