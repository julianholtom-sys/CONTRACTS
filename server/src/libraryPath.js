import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The library folder that ships with the app, whether the process was started from the repo or from a bundle. */
export function findLibraryDir() {
  const starts = [process.cwd()];
  try {
    starts.push(path.dirname(fileURLToPath(import.meta.url)));
  } catch {
    // import.meta.url is always present in this app. A bundle that hides it still has the working directory.
  }
  if (process.argv[1]) starts.push(path.dirname(path.resolve(process.argv[1])));
  const seen = new Set();
  for (const start of starts) {
    let dir = path.resolve(start);
    for (let depth = 0; depth < 6; depth += 1) {
      if (seen.has(dir)) break;
      seen.add(dir);
      for (const rel of ["server/library", "library"]) {
        const candidate = path.join(dir, rel);
        if (fs.existsSync(path.join(candidate, "records.json"))) return candidate;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return path.resolve(process.cwd(), "server/library");
}
