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

const MESSAGE_MAX = 200;
const EXCEPTION_MESSAGE_MAX = 80;

/**
 * A Python failure without the book: a traceback quotes source lines and its message may quote text,
 * so only the exception type and the start of its message are kept.
 */
export function pythonFailure(code: number | string, stderr: string): string {
  const last = stderr.trim().split("\n").at(-1) ?? "";
  const colon = last.indexOf(": ");
  const summary =
    colon > 0
      ? `${last.slice(0, colon)}: ${Array.from(last.slice(colon + 2)).slice(0, EXCEPTION_MESSAGE_MAX).join("")}`
      : Array.from(last).slice(0, EXCEPTION_MESSAGE_MAX).join("");
  return Array.from(`build_epub.py exited ${code}: ${summary}`).slice(0, MESSAGE_MAX).join("");
}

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
 * Its stdout lists the book's outline, so it is never printed; a failure shows only `pythonFailure`.
 * -B keeps it from writing __pycache__ into the reference tree.
 */
export async function runPython(docxPath: string, outPath: string, args: PythonArgs): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), "docx-to-epub-python-"));
  const argv = [
    "-I",
    "-B",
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
      const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
      execFile(PYTHON, argv, { cwd, env, maxBuffer: 64 * 1024 * 1024 }, (error, _stdout, stderr) => {
        if (!error) return done();
        fail(new Error(pythonFailure(error.code ?? "?", stderr)));
      });
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
