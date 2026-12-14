// The host serves the folder named public after the build.
// Vite writes the pages to client/dist; the API serves that folder locally.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "client", "dist");
const target = path.join(root, "public");

if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error("client/dist/index.html is missing. The client build did not finish.");
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(dist, target, { recursive: true });
console.log("Copied client/dist to public");
