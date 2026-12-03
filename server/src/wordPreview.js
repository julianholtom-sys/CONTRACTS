import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The uploaded Word file as a PDF, in its own layout. The broker page shows this as the thumbnail
 * and the Open link. Null when LibreOffice is not available, so the caller keeps the app's layout.
 */
export async function wordFilePdf(docxBytes) {
  const dir = await mkdtemp(join(tmpdir(), "word-preview-"));
  const docx = join(dir, "document.docx");
  const profile = join(dir, "profile");
  try {
    await writeFile(docx, docxBytes);
    await runSoffice(dir, docx, profile);
    return await readFile(join(dir, "document.pdf"));
  } catch (error) {
    console.warn(`Word preview kept the app layout: ${error.message}`);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runSoffice(dir, docx, profile) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "soffice",
      [
        "--headless",
        "--norestore",
        "--nolockcheck",
        `-env:UserInstallation=file://${profile}`,
        "--convert-to",
        "pdf",
        "--outdir",
        dir,
        docx,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("LibreOffice took too long to draw the document"));
    }, 120000);
    let err = "";
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `LibreOffice exited ${code}`));
    });
  });
}
