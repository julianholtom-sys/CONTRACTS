import { spawnSync } from "node:child_process";

const repo = spawnSync("git", ["rev-parse", "--git-dir"], { stdio: "ignore" });
if (repo.status !== 0) process.exit(0);

const set = spawnSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "inherit" });
process.exit(set.status === 0 ? 0 : set.status || 1);
