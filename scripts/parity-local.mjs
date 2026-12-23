// Builds a local docx with the Python reference and the Node port, then prints where they differ.
// Usage: npm run parity:local -- <docx> <cover> [--split-level 1|2]
// The cover is required, since the Node build reports a missing cover red and the run then fails anyway.
// Meant for real manuscripts, so it prints only diffs (20-character excerpts at most) and report codes, never the book.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// The port imports its CSS as `?raw`, which only Vite resolves, so the script re-runs itself under vite-node.
if (!process.env.PARITY_LOCAL_VITE) {
  try {
    execFileSync(join(ROOT, "node_modules/.bin/vite-node"), [fileURLToPath(import.meta.url), "--", ...process.argv.slice(2)], {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, PARITY_LOCAL_VITE: "1" },
    });
  } catch (error) {
    process.exit(error.status ?? 1);
  }
  process.exit(0);
}

const { build } = await import("../src/node.ts");
const { sniffCoverType } = await import("../src/build/assets.ts");
const { compareEpubs } = await import("../test/parity/compare.ts");
const { PYTHON, REFERENCE_DIR, runPython } = await import("../test/parity/run-python.ts");
if (!REFERENCE_DIR) {
  console.error("Set PARITY_REFERENCE_DIR to the private copy of the Python builder.");
  process.exit(64);
}

const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  allowPositionals: true,
  options: { "split-level": { type: "string", default: "1" } },
});
const [docxPath, coverPath] = positionals;
const splitLevel = Number(values["split-level"]);
if (!docxPath || !coverPath || ![1, 2].includes(splitLevel)) {
  console.error("Usage: npm run parity:local -- <docx> <cover> [--split-level 1|2]");
  process.exit(64);
}

function coverType(data) {
  const type = sniffCoverType(data);
  if (!type) throw new Error("the cover must be a JPEG or PNG file");
  return type;
}

// The file name stands in for the title on both sides, as the Python does without --title; it is never printed.
const meta = { title: basename(docxPath, extname(docxPath)), author: "parity" };
const docx = new Uint8Array(await readFile(docxPath));
const coverData = new Uint8Array(await readFile(coverPath));

const dir = await mkdtemp(join(tmpdir(), "docx-to-epub-parity-"));
try {
  const pythonEpub = join(dir, "python.epub");
  console.log(`python: ${PYTHON}`);
  await runPython(docxPath, pythonEpub, { ...meta, splitLevel, cover: coverPath });
  const node = await build({ docx, meta, options: { splitLevel }, cover: { data: coverData, mediaType: coverType(coverData) } });
  const result = await compareEpubs(new Uint8Array(await readFile(pythonEpub)), node.epub);

  console.log(`pages: python ${result.chapterTitles[0].length}, node ${result.chapterTitles[1].length}`);
  console.log(`textEqual ${result.textEqual}, spineEqual ${result.spineEqual}`);
  console.log(`diffs: ${result.diffs.length}`);
  for (const diff of result.diffs) console.log(`  ${diff}`);

  const codes = new Map();
  for (const item of node.report) {
    const key = `${item.level} ${item.code}`;
    codes.set(key, (codes.get(key) ?? 0) + 1);
  }
  console.log(`report: ${codes.size ? "" : "empty"}`);
  for (const [key, count] of [...codes].sort()) console.log(`  ${key} ×${count}`);
  const { ok, ledger } = node.conservation;
  console.log(`conservation: ${ok ? "ok" : "FAILED"} (deleted ${ledger.deleted}, added ${ledger.added})`);

  const red = node.report.some((item) => item.level === "red");
  process.exitCode = result.diffs.length || red ? 1 : 0;
} catch (error) {
  // An error can quote the book, so only its start is shown.
  console.error(Array.from(String(error?.message ?? error)).slice(0, 200).join(""));
  process.exitCode = 2;
} finally {
  await rm(dir, { recursive: true, force: true });
}
