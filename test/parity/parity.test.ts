import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/node.js";
import { makeDocx, type DocSpec, type ParaSpec } from "../helpers/make-docx.js";
import { compareEpubs } from "./compare.js";
import { PYTHON, REFERENCE_DIR, runPython } from "./run-python.js";

/** Why the Python builder cannot run here, or null when it can. */
function pythonMissing(): string | null {
  if (!REFERENCE_DIR) return "PARITY_REFERENCE_DIR is not set";
  try {
    execFileSync(PYTHON, ["-I", "-c", "import docx, PIL"], { cwd: tmpdir(), stdio: "pipe" });
    return null;
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim().split("\n").pop();
    return `${PYTHON}: ${stderr || (error as Error).message}`;
  }
}

const missing = pythonMissing();
if (missing) console.warn(`Skipping Python parity tests (${missing}); set PARITY_REFERENCE_DIR to the Python builder's copy and PARITY_PYTHON to a python with python-docx and Pillow.`);

const META = { title: "測試書", author: "某作者" };
const h1 = (text: string): ParaSpec => ({ runs: text, style: "Heading1" });
const h2 = (text: string): ParaSpec => ({ runs: text, style: "Heading2" });

interface Fixture {
  name: string;
  spec: DocSpec;
  splitLevel: 1 | 2;
  cover?: boolean;
}

const FIXTURES: Fixture[] = [
  {
    name: "plain novel",
    splitLevel: 1,
    cover: true,
    spec: {
      paragraphs: [
        h1("第一章 雨夜"),
        { runs: "雨一直下，街燈在水窪裡碎成一片一片。他把傘收起來，站在門口等。" },
        { runs: [{ text: "「你來了。」" }, { text: "她說", bold: true }, { text: "，聲音很輕。" }] },
        { runs: "他點點頭……沒有回答。窗外有人用 iPhone 拍照，閃光燈亮了 3 次。" },
        h1("第二章 早晨"),
        { runs: "早上七點，城市醒來。" },
        { runs: [{ text: "她在筆記上寫：" }, { text: "明天再說", italic: true }, { text: "。" }] },
        h1("第三章 尾聲"),
        { runs: "故事到這裡就完了——或者說，才剛開始。" },
      ],
    },
  },
  {
    name: "title page",
    splitLevel: 1,
    spec: {
      paragraphs: [
        { runs: "虛構的書名", style: "Title" },
        { runs: "一個副題", style: "Subtitle" },
        { runs: "作者：某作者" },
        h1("序"),
        { runs: "這是一篇編造的序言，只為測試而寫。" },
        h1("正文"),
        { runs: "正文的第一段。" },
        { runs: "正文的第二段，提到 2026 年的事。" },
      ],
    },
  },
  {
    name: "split level 2",
    splitLevel: 2,
    spec: {
      paragraphs: [
        h1("第一部"),
        { runs: "第一部的引言。" },
        h2("第一節"),
        { runs: "第一節的內容。" },
        h2("第二節"),
        { runs: "第二節的內容。" },
        h1("第二部"),
        h2("第三節"),
        { runs: "第三節的內容。" },
      ],
    },
  },
  {
    name: "footnotes",
    splitLevel: 1,
    spec: {
      paragraphs: [
        h1("第一章"),
        { runs: [{ text: "這句話有一個註腳" }, { text: "。" }], footnotes: [{ afterRun: 0, text: "第一個註腳的內容。" }] },
        { runs: "沒有註腳的段落。" },
        h1("第二章"),
        {
          runs: [{ text: "兩個註腳" }, { text: "在同一段" }, { text: "。" }],
          footnotes: [
            { afterRun: 0, text: "第二個註腳。" },
            { afterRun: 1, text: "第三個註腳。" },
          ],
        },
      ],
    },
  },
  {
    name: "lists",
    splitLevel: 1,
    spec: {
      numbering: [
        { numId: 1, fmt: "bullet" },
        { numId: 2, fmt: "decimal" },
      ],
      paragraphs: [
        h1("清單"),
        { runs: "以下是購物清單：" },
        { runs: "蘋果", list: { numId: 1, ilvl: 0 } },
        { runs: "香蕉", list: { numId: 1, ilvl: 0 } },
        { runs: "青蘋果", list: { numId: 1, ilvl: 1 } },
        { runs: "步驟如下：" },
        { runs: "先洗手", list: { numId: 2, ilvl: 0 } },
        { runs: "再煮水", list: { numId: 2, ilvl: 0 } },
        { runs: "清單之後的段落。" },
      ],
    },
  },
  {
    name: "box and poem",
    splitLevel: 1,
    spec: {
      paragraphs: [
        h1("詩與框"),
        { runs: "框之前的段落。" },
        { runs: "灰色框裡的第一段。", shading: "grey" },
        { runs: "灰色框裡的第二段。", shading: "grey" },
        { runs: "藍色框裡的一段。", shading: "blue" },
        h1("一首詩"),
        { runs: "[poem]" },
        { runs: "山在遠方" },
        { runs: "水在近處" },
        { runs: "[/poem]" },
        { runs: "詩之後的段落。" },
      ],
    },
  },
];

describe("compareEpubs", () => {
  let epub: Uint8Array;
  beforeAll(async () => {
    const docx = await makeDocx(FIXTURES[0]!.spec);
    epub = (await build({ docx, meta: META })).epub;
  });

  async function edit(path: string, change: (text: string) => string): Promise<Uint8Array> {
    const zip = await JSZip.loadAsync(epub);
    zip.file(path, change(await zip.file(path)!.async("string")));
    return zip.generateAsync({ type: "uint8array" });
  }

  it("finds nothing between a book and itself", async () => {
    const result = await compareEpubs(epub, epub);
    expect(result).toMatchObject({ textEqual: true, spineEqual: true, diffs: [] });
    expect(result.chapterTitles[0]).toEqual(["目錄", "第一章雨夜", "第二章早晨", "第三章尾聲"]);
  });

  it("ignores whitespace and NFKC-equivalent forms", async () => {
    const changed = await edit("OEBPS/Text/chapter_002.xhtml", (text) =>
      text.replace("早上七點", "早上 七點\n").replace("2026", "２０２６"),
    );
    expect((await compareEpubs(epub, changed)).diffs).toEqual([]);
  });

  it("reports a changed character with a short excerpt", async () => {
    const changed = await edit("OEBPS/Text/chapter_002.xhtml", (text) => text.replace("城市醒來", "城市睡去"));
    const result = await compareEpubs(epub, changed);
    expect(result.textEqual).toBe(false);
    expect(result.diffs).toEqual([
      'spine 2 text at 12: python "醒來。她在筆記上寫:明天再說。" vs node "睡去。她在筆記上寫:明天再說。"',
    ]);
  });

  it("reports a renamed chapter and a changed spine", async () => {
    const renamed = await edit("OEBPS/Text/chapter_003.xhtml", (text) => text.replace("<h1>第三章", "<h1>第四章"));
    expect((await compareEpubs(epub, renamed)).diffs).toContainEqual(
      'spine 3 title: python "第三章尾聲" vs node "第四章尾聲"',
    );
    const shorter = await edit("OEBPS/content.opf", (text) => text.replace(/<itemref idref="chapter3"\/>/, ""));
    const result = await compareEpubs(epub, shorter);
    expect(result.spineEqual).toBe(false);
    expect(result.diffs[0]).toBe("spine length: python 4 vs node 3");
  });
});

describe.skipIf(missing !== null)("python parity", () => {
  let dir: string;
  let cover: Uint8Array;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "docx-to-epub-parity-"));
    cover = new Uint8Array(
      await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#6688aa" } }).jpeg().toBuffer(),
    );
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each(FIXTURES)("$name builds the same book in both", async ({ name, spec, splitLevel, cover: withCover }) => {
    const stem = name.replaceAll(" ", "-");
    const docx = await makeDocx(spec);
    const docxPath = join(dir, `${stem}.docx`);
    const pyOut = join(dir, `${stem}.python.epub`);
    const coverPath = join(dir, `${stem}-cover.jpg`);
    await writeFile(docxPath, docx);
    if (withCover) await writeFile(coverPath, cover);

    await runPython(docxPath, pyOut, { ...META, splitLevel, ...(withCover && { cover: coverPath }) });
    const node = await build({
      docx,
      meta: META,
      options: { splitLevel },
      ...(withCover && { cover: { data: cover, mediaType: "image/jpeg" as const } }),
    });

    const result = await compareEpubs(new Uint8Array(await readFile(pyOut)), node.epub);
    expect(result.diffs).toEqual([]);
    expect(result.chapterTitles[1]).toEqual(result.chapterTitles[0]);
    expect(result.textEqual).toBe(true);
    expect(result.spineEqual).toBe(true);
  }, 60_000);
});
