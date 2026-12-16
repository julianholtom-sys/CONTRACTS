import { execFileSync, spawnSync } from "node:child_process";

const ALLOWED_IMAGES = new Set([
  "client/public/union-payroll-logo.png",
  "client/public/es-management-logo.png",
  "client/public/contract-builder-mark.png",
]);
const IMAGE_OR_PDF = /\.(png|jpe?g|gif|webp|svg|ico|bmp|tiff?|pdf)$/i;

function stagedPaths() {
  const raw = execFileSync("git", ["diff", "--cached", "--name-status", "-z"], { encoding: "utf8" });
  const parts = raw.split("\0");
  const paths = [];
  for (let i = 0; i < parts.length; i += 1) {
    const status = parts[i];
    if (!status) continue;
    if (status.startsWith("R") || status.startsWith("C")) {
      paths.push(parts[i + 2]);
      i += 2;
      continue;
    }
    if (status.startsWith("D")) {
      i += 1;
      continue;
    }
    paths.push(parts[i + 1]);
    i += 1;
  }
  return paths.filter(Boolean);
}

function blockedReason(filePath) {
  const normalized = String(filePath).replace(/\\/g, "/");
  const base = normalized.split("/").pop();
  if (base === ".env" || (base.startsWith(".env.") && base !== ".env.example")) return ".env file";
  if (normalized === "import" || normalized.startsWith("import/")) return "import/";
  if (normalized === "server/library" || normalized.startsWith("server/library/")) return "server/library";
  if (IMAGE_OR_PDF.test(normalized) && !ALLOWED_IMAGES.has(normalized)) return "image or PDF outside the logo allowlist";
  return "";
}

const rejected = [];
for (const filePath of stagedPaths()) {
  const reason = blockedReason(filePath);
  if (reason) rejected.push(`${reason}: ${filePath}`);
}
if (rejected.length) {
  console.error("commit blocked");
  for (const line of rejected) console.error(line);
  process.exit(1);
}

const gitleaks = spawnSync("gitleaks", ["version"], { stdio: "ignore" });
if (gitleaks.status === 0) {
  const scan = spawnSync("gitleaks", ["protect", "--staged", "--redact", "--no-banner"], { stdio: "inherit" });
  if (scan.status !== 0) process.exit(scan.status || 1);
}
