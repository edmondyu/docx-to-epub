import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PYTHON = process.env.PARITY_PYTHON || "python3";

const BUILD_EPUB = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../reference/python/gdocs-to-epub/scripts/build_epub.py",
);

export interface PythonArgs {
  title: string;
  author: string;
  cover?: string;
  splitLevel: 1 | 2;
}

/**
 * Builds the EPUB with the Python reference.
 * It runs isolated (-I) from an empty temporary directory, so nothing beside the docx or in the cwd is imported,
 * and with --no-render-gate, which also skips the Google Play CSS pass that would rewrite the stylesheets.
 * Its stdout lists the book's outline, so it is never printed; a failure shows only the end of stderr.
 */
export async function runPython(docxPath: string, outPath: string, args: PythonArgs): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), "docx-to-epub-python-"));
  const argv = [
    "-I",
    BUILD_EPUB,
    resolve(docxPath),
    resolve(outPath),
    "--title",
    args.title,
    "--author",
    args.author,
    ...(args.cover ? ["--cover", resolve(args.cover)] : []),
    "--split-level",
    String(args.splitLevel),
    "--no-render-gate",
  ];
  try {
    await new Promise<void>((done, fail) => {
      execFile(PYTHON, argv, { cwd, maxBuffer: 64 * 1024 * 1024 }, (error, _stdout, stderr) => {
        if (!error) return done();
        const tail = stderr.trim().split("\n").slice(-3).join("\n");
        fail(new Error(`build_epub.py exited ${error.code ?? "?"}: ${tail}`));
      });
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
