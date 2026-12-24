import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { makeDocx, type DocSpec } from "./helpers/make-docx.js";

const ROOT = resolve(__dirname, "..");
const VITE_NODE = join(ROOT, "node_modules/.bin/vite-node");

/** The CLI from source through vite-node, which resolves the `?raw` CSS imports as the build does. */
function cli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(VITE_NODE, ["src/cli.ts", "--", ...args], { cwd: ROOT }, (error, stdout, stderr) => {
      done({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr });
    });
  });
}

let dir: string;
let cover: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "docx-to-epub-cli-"));
  cover = join(dir, "cover.jpg");
  await sharp({ create: { width: 1600, height: 2400, channels: 3, background: "#808080" } })
    .jpeg()
    .toFile(cover);
});

async function docxFile(name: string, spec: DocSpec): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, await makeDocx(spec));
  return path;
}

describe("cli", () => {
  it("writes the book and a JSON report, exiting 0 when nothing is red", async () => {
    const docx = await docxFile("clean.docx", {
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "正文。" }],
    });
    const out = join(dir, "clean.epub");
    const report = join(dir, "clean.json");
    const result = await cli([docx, out, "--title", "測試書", "--author", "某作者", "--cover", cover, "--report", report]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(existsSync(out)).toBe(true);
    const json = JSON.parse(await readFile(report, "utf8"));
    expect(Object.keys(json)).toEqual(["report", "conservation", "outline", "blankLines", "possibleCaptions", "contentsPages", "tabName", "pageBreaks", "typedNotes", "tables", "markedTitles"]);
    expect(json.conservation.ok).toBe(true);
    expect(json.outline).toEqual([{ file: "chapter_001.xhtml", level: 1, title: "第一章" }]);
  }, 60_000);

  it("lists what can be chosen, and takes the choices", async () => {
    const text = "雨下了整夜，屋簷的水一直滴到天亮才停。";
    const heads = ["《渡口》", "《燈塔》", "《歸舟》"].flatMap((runs) => [{ runs, style: "Heading1" }, { runs: text }]);
    const docx = await docxFile("choices.docx", { paragraphs: [...heads, { runs: text }, { runs: "" }, { runs: text }, { runs: text }] });
    const report = join(dir, "choices.json");
    const run = async (...more: string[]) => {
      const result = await cli([docx, join(dir, "choices.epub"), "--title", "書", "--author", "某", "--cover", cover, "--report", report, ...more]);
      expect(result.stderr).toBe("");
      return JSON.parse(await readFile(report, "utf8"));
    };
    const before = await run();
    expect(before.markedTitles).toHaveLength(3);
    expect(before.blankLines).toHaveLength(1);
    const after = await run("--strip-title-marks", "--scene-breaks", String(before.blankLines[0].paragraph));
    expect(after.outline.map(({ title }: { title: string }) => title)).toEqual(["渡口", "燈塔", "歸舟"]);
    expect(after.report.map(({ code }: { code: string }) => code)).not.toContain("blank-lines-dropped");
    expect(after.conservation.ok).toBe(true);
  }, 60_000);

  it("says which indexes have nothing to choose", async () => {
    const docx = await docxFile("unknown.docx", { paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "正文。" }] });
    const result = await cli([docx, join(dir, "unknown.epub"), "--title", "書", "--author", "某", "--cover", cover, "--captions", "7", "--scene-breaks", "1,9"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("--scene-breaks: nothing to choose at 1, 9, passed over\n--captions: nothing to choose at 7, passed over\n");
  }, 60_000);

  it("exits 1 when --scene-breaks is not a list of indexes", async () => {
    const result = await cli(["a.docx", "b.epub", "--title", "書", "--author", "某", "--scene-breaks", "1,x"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--scene-breaks");
  }, 60_000);

  it("still writes the book but exits 2 when something is red", async () => {
    const docx = await docxFile("table.docx", {
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { table: [["甲", "乙"]] }],
    });
    const out = join(dir, "table.epub");
    const result = await cli([docx, out, "--title", "測試書", "--author", "某作者", "--cover", cover]);
    expect(result.code).toBe(2);
    expect(existsSync(out)).toBe(true);
    expect(result.stdout).toContain("table-present");
    const unable = await cli([docx, out, "--title", "測試書", "--author", "某作者", "--cover", cover, "--tables-as-rows", "1"]);
    expect(unable.stderr).toContain("--tables-as-rows");
    const rows = await docxFile("rows.docx", {
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { table: [["甲", "乙"], ["丙", "丁"]] }],
    });
    const done = await cli([rows, out, "--title", "測試書", "--author", "某作者", "--cover", cover, "--tables-as-rows", "1"]);
    expect(done.code).toBe(0);
    expect(done.stdout).toContain("tables-as-rows");
  }, 60_000);

  it.each([
    ["not an array", '{"index":1,"role":"h1"}'],
    ["a string index", '[{"index":"1","role":"h1"}]'],
    ["a missing role", '[{"index":1}]'],
    ["not JSON", "[{index:1"],
  ])("exits 1 with usage when --structure is %s", async (_name, json) => {
    const labels = join(dir, "labels.json");
    await writeFile(labels, json);
    const result = await cli(["a.docx", "b.epub", "--title", "書", "--author", "某作者", "--structure", labels]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--structure");
    expect(result.stderr).toContain("Usage:");
  }, 60_000);

  it("reports a GIF cover red rather than refusing it", async () => {
    const docx = await docxFile("gif-cover.docx", {
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "正文。" }],
    });
    const gif = join(dir, "cover.gif");
    await sharp({ create: { width: 1600, height: 2400, channels: 3, background: "#808080" } }).gif().toFile(gif);
    const out = join(dir, "gif-cover.epub");
    const result = await cli([docx, out, "--title", "測試書", "--author", "某作者", "--cover", gif]);
    expect(result.code).toBe(2);
    expect(existsSync(out)).toBe(true);
    expect(result.stdout).toContain("cover-unsupported");
  }, 60_000);

  it("exits 1 with usage when the title is missing", async () => {
    const result = await cli(["a.docx", "b.epub", "--author", "某作者"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--title");
  }, 60_000);
});
