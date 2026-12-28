import { describe, expect, it } from "vitest";
import { nodeImageProcessor } from "../../src/image/node.js";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { LINES, chapter, make, plain } from "../helpers/make-book.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

describe("the place of a short paragraph", () => {
  it("is right before what follows it, though the text before it says its words too", async () => {
    const [first, second, third] = ["牧人在清晨說起村裏的事，然後又說起木橋世界，和別的。", "木橋世界", "The bridge is long"];
    const { read } = await make([{ story: para("山谷", { style: "title", size: 20 }) + [first, second, third, LINES[1]].map((text) => para(text)).join(""), print: [[40, 80, "山谷"], ...[first, second, third, LINES[1]].map(plain)] }]);
    const own = read.paragraphs.find((one) => textOf(one) === second)!;
    const next = read.paragraphs.find((one) => textOf(one) === third)!;
    expect(own.place).toEqual({ page: 0, at: next.place!.at - second.length });
  });
});

describe("a photograph that opens a chapter", () => {
  it("has no share in the caption of the picture on the next page", async () => {
    const [box, next]: ItemSpec["box"][] = [[60, 200, 340, 420], [60, 100, 340, 320]];
    const { html } = await make([chapter("第一章　山谷", LINES[0]), chapter("第二章　木橋", LINES[1]), { story: "", print: [] }, { story: "", print: [] }, { story: para(LINES[2]), print: [plain(LINES[2])] }], {
      structure: [0, 2].map((index) => ({ index, role: "h1" as const })), stories: { note: para("地圖：山谷和木橋") },
      items: [{ page: 2, box: box!, file: "a.jpg" }, { page: 3, box: next!, file: "b.jpg" }, { page: 3, box: [60, 324, 340, 340], story: "note" }],
      images: { 3: [{ box: box!, size: [1200, 900] }], 4: [{ box: next!, size: [1200, 900] }] },
    });
    expect([...html.matchAll(/alt="([^"]*)"/g)].map(([, alt]) => alt)).toEqual(["第二章　木橋　圖 1", "地圖：山谷和木橋"]);
  });
});

describe("a picture put upright", () => {
  /** One placed on its side, with a caption in a frame of its own or none. */
  const read = async (caption: string) => {
    const box: ItemSpec["box"] = [100, 200, 300, 500];
    const own = fakePdf([[[40, 80, "山谷"], [40, 110, LINES[0]], ...(caption ? [[100, 515, caption] as [number, number, string]] : [])]], { images: { 1: [{ box, size: [900, 1350], isPlain: true }] } });
    const idml = await makeIdml({ pages: 1, stories: { s: para("山谷", { size: 20 }) + para(LINES[0]), ...(caption && { note: para(caption) }) }, items: [{ page: 0, box: [40, 60, 360, 130], story: "s" }, { page: 0, box, file: "chart.jpg", isTurned: true }, ...(caption ? [{ page: 0, box: [100, 504, 300, 520], story: "note" } as ItemSpec] : [])] });
    const book = await readIdml({ idml, pdf: own });
    const { report } = await buildIdmlWith({ book, pdf: own, meta: { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"] }, await nodeImageProcessor());
    return report.find(({ code }) => code === "turned-without-caption");
  };

  it("is told of where it has no caption to describe it", async () => {
    expect(await read("")).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁" });
    expect(await read("圖一　山谷年表")).toBeUndefined();
  });
});
