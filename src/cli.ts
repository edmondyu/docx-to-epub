#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { build } from "./node.js";
import { hasRed } from "./report.js";
import type { BookMeta, BuildInput, BuildOptions, ReportItem, StructureLabel } from "./types.js";

const USAGE = `Usage: docx-to-epub <docx> <out.epub> --title <title> --author <author>
  [--publisher <name>] [--isbn <isbn>] [--date <yyyy-mm-dd>] [--lang <lang>]
  [--description <text>] [--tags <a,b,c>] [--cover <jpg|png>]
  [--split-level 1|2] [--nav-level 1-4] [--structure labels.json] [--report report.json]

Writes the EPUB even when the report has a red item, then exits 2.`;

class UsageError extends Error {}

const SPLIT_LEVELS = [1, 2] as const;
const NAV_LEVELS = [1, 2, 3, 4] as const;

function level<T extends number>(value: string | undefined, allowed: readonly T[], flag: string): T | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!allowed.includes(n as T)) throw new UsageError(`${flag} must be one of ${allowed.join(", ")}`);
  return n as T;
}

/** The cover's media type, from its bytes rather than its name. */
function coverType(data: Uint8Array): "image/jpeg" | "image/png" {
  if (data[0] === 0xff && data[1] === 0xd8) return "image/jpeg";
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "image/png";
  throw new UsageError("--cover must be a JPEG or PNG file");
}

/** The shape only: a label the build cannot apply is its report's business. */
function parseStructure(json: string): StructureLabel[] {
  let labels: unknown;
  try {
    labels = JSON.parse(json);
  } catch {
    throw new UsageError("--structure must be a JSON file");
  }
  const isLabel = (label: unknown): boolean =>
    typeof label === "object" &&
    label !== null &&
    Number.isInteger((label as StructureLabel).index) &&
    typeof (label as StructureLabel).role === "string";
  if (!Array.isArray(labels) || !labels.every(isLabel)) {
    throw new UsageError("--structure must be an array of { index: integer, role: string }");
  }
  return labels as StructureLabel[];
}

async function parse(argv: string[]): Promise<{ input: BuildInput; out: string; report?: string }> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: "string" },
      author: { type: "string" },
      publisher: { type: "string" },
      isbn: { type: "string" },
      date: { type: "string" },
      lang: { type: "string" },
      description: { type: "string" },
      tags: { type: "string" },
      cover: { type: "string" },
      "split-level": { type: "string" },
      "nav-level": { type: "string" },
      structure: { type: "string" },
      report: { type: "string" },
    },
  });
  const [docxPath, out] = positionals;
  if (positionals.length !== 2 || !docxPath || !out) throw new UsageError("Give the docx and the EPUB to write");
  if (!values.title) throw new UsageError("--title is required");
  if (!values.author) throw new UsageError("--author is required");

  const meta: BookMeta = {
    title: values.title,
    author: values.author,
    publisher: values.publisher,
    isbn: values.isbn,
    date: values.date,
    lang: values.lang,
    description: values.description,
    tags: values.tags?.split(",").map((tag) => tag.trim()).filter(Boolean),
  };
  const options: BuildOptions = {
    splitLevel: level(values["split-level"], SPLIT_LEVELS, "--split-level"),
    navLevel: level(values["nav-level"], NAV_LEVELS, "--nav-level"),
  };
  const coverData = values.cover === undefined ? undefined : new Uint8Array(await readFile(values.cover));
  const structure = values.structure === undefined
    ? undefined
    : parseStructure(await readFile(values.structure, "utf8"));

  return {
    input: {
      docx: new Uint8Array(await readFile(docxPath)),
      cover: coverData && { data: coverData, mediaType: coverType(coverData) },
      meta,
      structure,
      options,
    },
    out,
    report: values.report,
  };
}

// The message only: details can quote the book's text, which stays in the JSON report.
const line = (item: ReportItem): string =>
  `[${item.level}] ${item.code}: ${item.message}${item.paragraph === undefined ? "" : `（段落索引 ${item.paragraph}）`}`;

async function main(): Promise<number> {
  let parsed: Awaited<ReturnType<typeof parse>>;
  try {
    parsed = await parse(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError || (error instanceof TypeError && "code" in error))) throw error;
    process.stderr.write(`${error.message}\n\n${USAGE}\n`);
    return 1;
  }
  const { input, out, report: reportPath } = parsed;
  const { epub, report, conservation, outline } = await build(input);
  await writeFile(out, epub);
  if (reportPath) await writeFile(reportPath, `${JSON.stringify({ report, conservation, outline }, null, 2)}\n`);

  const { deleted, added } = conservation.ledger;
  const lines = [
    `EPUB written: ${out}`,
    `pages in the table of contents: ${outline.length}`,
    `conservation: ${conservation.ok ? "ok" : "FAILED"} (deleted ${deleted}, added ${added})`,
    ...report.map(line),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  return hasRed(report) ? 2 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
