import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { pageCandidates, pagesToJudge, type Candidate, type PageCandidates } from "../../src/idml/candidates.js";
import { judgeItems, largerOf, partOf, settle } from "../../src/idml/judge.js";
import { areaOf } from "../../src/idml/layout.js";
import { lappedIn, photographIn } from "../../src/idml/lapped.js";
import { judgedScale, numberedPage } from "../../src/idml/numbered.js";
import { cutPlates, placeOf, type JudgedPage, type Plates } from "../../src/idml/plates.js";
import { originsOf, type Origin } from "../../src/idml/origins.js";
import { readLayout } from "../../src/idml/layout.js";
import { cropped, cutter, isRunningLine, runningLines } from "../../src/idml/capture.js";
import { shownBoxes } from "../../src/idml/pictures.js";
import { IdmlStyles } from "../../src/idml/styles.js";
import { lettersOf, reachOf } from "../../src/idml/print.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { parsePictureResponse, pictureContents } from "../../src/rules/index.js";
import { textOf } from "../../src/idml/stories.js";
import type { Box } from "../../src/idml/types.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, paintedRender, para, type ItemSpec } from "../helpers/make-idml.js";

type Item = { id: string; kind: "picture" | "drawing" | "table" | "text"; share?: number; repeats?: number; isTaken?: boolean; isCut?: boolean; cutAt?: "x0" | "x1"; graphics?: string[]; text?: string; box?: Box };
const box = { x0: 0, y0: 0, x1: 100, y1: 100 };
const pageOf = (...items: Item[]): PageCandidates => ({
  number: 1, trim: { x0: 0, y0: 0, x1: 400, y1: 600 },
  candidates: items.map((one) => ({ box, share: 0.5, repeats: 0, isTaken: false, text: "", paragraphs: [], ...one })),
});
const saying = (pictures: object[], decoration: string[] = [], unsure: string[] = []): object => ({ pictures, decoration, unsure });

describe("the letters of a paragraph on the page it begins on", () => {
  const words = "晨霧籠罩山谷牧人趕着羊群走過木橋村口的老榕樹下孩子圍坐聽故事";
  it.each([
    ["all of them", `前文${words}圖中標籤`, words.length],
    ["all, with the number of a note among them", `前文${words.slice(0, -2)}12${words.slice(-2)}圖中標籤`, words.length],
    ["those before it goes on over the page", `前文${words.slice(0, 16)}圖中標籤和別的字`, 16],
    ["all there are, where the page ends with it", `前文${words.slice(0, 16)}`, 16],
    ["those before the folio, where it goes on", `前文${words.slice(0, 16)}125`, 16],
    ["those before it goes on, where a label after them says some of its first words again", `前文${words.slice(0, 16)}圖中標籤${words.slice(4, 8)}`, 16],
  ])("are %s", (_, printed, expected) => expect(reachOf(printed, 2, words)).toBe(expected));

  it("are those before the folio, after the numbers of many notes, but not those of a label after the figures of a chart", () => {
    const long = "晨霧籠罩山谷牧人趕着羊群走過木橋孩子在樹下聽老人說起從前那場大雨和村口寺廟的鐘聲";
    const [first, ...rest] = [long.slice(0, 7), long.slice(7, 14), long.slice(14, 21), long.slice(21, 28), long.slice(28, 34)];
    const noted = [first, ...rest].join("1234");
    expect(reachOf(noted, 0, `${long}一直說到天黑以後各人才慢慢提着燈回家去了`)).toBe(noted.length);
    expect(reachOf(`${long.slice(0, 20)}1998200320102015圖${long.slice(2, 6)}`, 0, long)).toBe(20);
  });
});

describe("a part cut from a raster", () => {
  const raster = { data: new Uint8ClampedArray(Array.from({ length: 4 * 3 * 4 }, (_, i) => i)), width: 4, height: 3 };
  it("is what of the box is on it, and nothing where the box is beside it", () => {
    expect(cropped(raster, { x0: 3, y0: 2, x1: 9, y1: 9 })).toEqual({ data: raster.data.slice(-4), width: 1, height: 1 });
    for (const box of [{ x0: -9, y0: 0, x1: -2, y1: 3 }, { x0: 6, y0: 0, x1: 9, y1: 3 }, { x0: 0, y0: -9, x1: 4, y1: -2 }, { x0: 0, y0: 5, x1: 4, y1: 9 }]) expect(cropped(raster, box)).toMatchObject({ width: 0, height: 0 });
  });
});

describe("the images of a page", () => {
  const [page, near, seen] = [{ x0: 0, y0: 0, x1: 400, y1: 600 }, { x0: 0, y0: 0, x1: 400, y1: 560 }, { x0: 100, y0: 100, x1: 200, y1: 200 }];
  it("show in part where they are pasted into a frame, one for each", () => {
    expect(shownBoxes([page], [{ box: seen, whole: page }])).toEqual([seen]);
    expect(shownBoxes([near, page], [{ box: seen, whole: page }])).toEqual([near, seen]);
    expect(shownBoxes([near, page], [{ box: seen, whole: page }, { box: near }])).toEqual([near, seen]);
    // The PDF may have it cropped already.
    expect(shownBoxes([page, seen], [{ box: seen, whole: near }])).toEqual([page, seen]);
  });
});

describe("a picture pasted into a frame", () => {
  const shape = (id: string, [x0, y0, x1, y1]: number[], inner: string): string =>
    `<Rectangle Self="${id}"><Properties><PathGeometry><GeometryPathType><PathPointArray>${[[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map((at) => `<PathPointType Anchor="${at.join(" ")}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties>${inner}</Rectangle>`;
  const boxesOf = (items: string) => readLayout({ designmap: "<Document/>", masters: [], preferences: "", spreads: [`<x><Spread><Page Name="1" GeometricBounds="0 0 600 400"/>${items}</Spread></x>`] } as unknown as Parameters<typeof readLayout>[0], new IdmlStyles("<Styles/>")).graphics.map(({ box: seen, whole }) => (whole ? [seen, whole] : seen));
  const picture = (box: number[]): string => shape("p", box, `<Image><Link LinkResourceURI="file:/x/a.jpg"/></Image>`);
  it("is as large as what shows of it", () => {
    expect(boxesOf(shape("f", [100, 100, 200, 200], picture([0, 0, 400, 600])))).toEqual([[{ x0: 100, y0: 100, x1: 200, y1: 200 }, { x0: 0, y0: 0, x1: 400, y1: 600 }]]);
    expect(boxesOf(shape("f", [100, 100, 200, 200], `<Group>${picture([0, 0, 150, 600])}</Group>`))).toEqual([[{ x0: 100, y0: 100, x1: 150, y1: 200 }, { x0: 0, y0: 0, x1: 150, y1: 600 }]]);
    expect(boxesOf(shape("f", [100, 100, 200, 200], picture([210, 100, 300, 200])))).toEqual([]);
    expect(boxesOf(`<Group>${picture([0, 0, 400, 600])}</Group>`)).toEqual([{ x0: 0, y0: 0, x1: 400, y1: 600 }]);
  });
});

describe("what a model says of a page", () => {
  const items: Item[] = [{ id: "P1", kind: "picture" }, { id: "P2", kind: "drawing" }, { id: "T1", kind: "text" }];
  it.each([
    ["no reply", null],
    ["a number left out", saying([{ parts: ["P1"], kind: "photo" }])],
    ["a number said twice", saying([{ parts: ["P1"], kind: "photo" }], ["P1", "P2"])],
    ["a number that was not shown", saying([{ parts: ["P1", "P9"], kind: "photo" }], ["P2"])],
    ["words for a picture", saying([{ parts: ["P1", "T1"], kind: "photo" }], ["P2"])],
    ["a picture for words", saying([{ parts: ["P1"], kind: "photo", caption: ["P2"] }], ["P2"])],
    ["the same words twice", saying([{ parts: ["P1"], kind: "photo", caption: ["T1"], words: ["T1"] }], ["P2"])],
    ["an unknown kind", saying([{ parts: ["P1"], kind: "map" }], ["P2"])],
  ])("counts for nothing with %s", (_, reply) => {
    expect(parsePictureResponse(reply, items)).toBeNull();
    expect(settle(pageOf(...items), reply)).toEqual({ judged: [], decoration: [], unsure: [{ ids: ["P1", "P2"], reason: "no-reply" }], refused: [] });
    const apart = pageOf({ id: "P1", kind: "picture" }, { id: "P2", kind: "drawing", box: { x0: 200, y0: 0, x1: 300, y1: 100 } }, { id: "T1", kind: "text" });
    expect(settle(apart, reply).unsure).toHaveLength(2);
  });

  it("is settled by the numbers, less tables, ornaments and what the book has", () => {
    const page = pageOf({ id: "P1", kind: "picture" }, { id: "P2", kind: "table" }, { id: "P3", kind: "picture", share: 0.01, repeats: 5 }, { id: "P4", kind: "picture", isTaken: true, box: { x0: 200, y0: 0, x1: 300, y1: 100 } }, { id: "P5", kind: "drawing" });
    const got = settle(page, saying([{ parts: ["P1"], kind: "plate" }, { parts: ["P2"], kind: "table" }, { parts: ["P3"], kind: "photo" }, { parts: ["P4"], kind: "photo" }], [], ["P5"]));
    expect(got.judged).toEqual([{ kind: "plate", parts: ["P1"], box, caption: [], words: [] }]);
    expect(got.decoration).toEqual(["P3"]);
    expect(got.unsure).toEqual([{ ids: ["P5"], reason: "unsure" }, { ids: ["P2"], reason: "table" }]);
  });

  it("knows a picture chosen whole and by its half for one, and counts those in doubt by picture", () => {
    const half = { x0: 0, y0: 0, x1: 50, y1: 100 };
    const page = pageOf({ id: "P1", kind: "picture", box: half }, { id: "P2", kind: "picture" }, { id: "P3", kind: "picture", box: { x0: 200, y0: 0, x1: 300, y1: 100 } });
    const got = settle(page, saying([{ parts: ["P1"], kind: "photo" }, { parts: ["P2"], kind: "photo" }, { parts: ["P3"], kind: "photo" }]));
    expect(got.judged.map((one) => largerOf(one, got.judged).map(({ parts }) => parts))).toEqual([[["P2"]], [], []]);
    expect(settle(page, saying([], [], ["P1", "P2", "P3"])).unsure).toEqual([{ ids: ["P2", "P1"], reason: "unsure" }, { ids: ["P3"], reason: "unsure" }]);
  });

  it("has those within a picture that cannot go in, as it shows one that the book has", () => {
    // Three photographs that touch, offered as one too.
    const page = pageOf(
      { id: "P1", kind: "picture", box: { x0: 100, y0: 100, x1: 390, y1: 570 } },
      { id: "P2", kind: "picture", box: { x0: 100, y0: 100, x1: 270, y1: 390 } },
      { id: "P3", kind: "picture", box: { x0: 250, y0: 330, x1: 390, y1: 530 } },
      { id: "P4", kind: "picture", isTaken: true, box: { x0: 100, y0: 395, x1: 230, y1: 570 } },
      { id: "T1", kind: "text", box: { x0: 285, y0: 110, x1: 380, y1: 146 } },
      { id: "T2", kind: "text", box: { x0: 235, y0: 560, x1: 360, y1: 572 } },
    );
    const got = settle(page, saying([{ parts: ["P1"], kind: "photo", caption: ["T1", "T2"] }], ["P2", "P3", "P4"]));
    expect([got.judged, got.unsure, got.refused.map(({ reason }) => reason)]).toEqual([[], [], ["taken"]]);
    const parts = ["P2", "P3", "P1", "T1"].map((id) => partOf(got.refused[0]!.one, id, page.candidates));
    expect(parts.map((one) => one && [one.parts, one.caption])).toEqual([[["P2"], ["T1"]], [["P3"], []], null, null]);
  });

  it("is asked with numbers, places and the first words alone", () => {
    const page = pageOf({ id: "P1", kind: "picture", share: 0.01, repeats: 4 }, { id: "T1", kind: "text" });
    page.candidates[1]!.text = "甲".repeat(500);
    const [picture, text] = pictureContents(judgeItems(page)).split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(picture).toEqual({ id: "P1", kind: "picture", place: "0,0,25,17", share: 0.01, repeats: 4 });
    expect(text!.text).toBe(`${"甲".repeat(199)}…`);
  });

  it("is shown the trimmed page with a box on each item", () => {
    const page = { ...pageOf({ id: "P1", kind: "picture" }), trim: { x0: 10, y0: 20, x1: 410, y1: 620 } };
    const scale = judgedScale(page);
    const size = { width: Math.ceil(430 * scale), height: Math.ceil(650 * scale) };
    const shown = numberedPage({ ...size, data: new Uint8ClampedArray(size.width * size.height * 4).fill(255) }, page, scale);
    expect([shown.width, shown.height]).toEqual([683, 1024]);
    const colours = new Set(Array.from({ length: shown.width }, (_, x) => shown.data[(100 * shown.width + x) * 4 + 1]));
    expect(colours).toEqual(new Set([0, 255]));
  });
});

describe("the letters of a page that no paragraph beginning there has", () => {
  const story = "body";
  const text = (words: string, page: number, more: object = {}): object => ({ story, page, place: null, inlines: [{ kind: "text", text: words, marks: {} }], ...more });
  const GOING_ON = "這一段由上一頁開始，一直寫到這一頁才完結，說的是山谷的往事。";
  /** Each piece on page 12 with where it stands. */
  const origins = (pieces: [string, number, number][], paragraphs: object[] = [text(GOING_ON, 0)], { head = "山谷鐘聲", notes = [] as [string, object[]][], owned = [] as [number, number][], names = ["11", "12", "13"], frames = [] as object[] } = {}): Origin[] => {
    const at = pieces.flatMap(([words, x, y]) => [...lettersOf(words)].map(() => [x, y] as const));
    const letters = pieces.map(([words]) => lettersOf(words)).join("");
    const size = { width: 400, height: 600 };
    const found = originsOf({
      paragraphs, notes: new Map(notes), leftOut: [{ reason: "running-head", text: head, page: "12" }], match: { offset: 0 },
      layout: { pages: names.map((name) => ({ name, ...size })), frames: [...frames, { story, page: 1, box: { x0: 150, y0: 40, x1: 360, y1: 560 } }] },
      print: [{}, { letters, x: at.map(([x]) => x), y: at.map(([, y]) => y) }],
    } as unknown as Parameters<typeof originsOf>[0], 1, new Map(owned));
    let i = 0;
    return pieces.map(([words]) => {
      const own = new Set([...lettersOf(words)].map(() => found.get(i++)!));
      expect(own.size).toBe(1);
      return [...own][0]!;
    });
  };
  it.each<[string, [string, number, number][], Origin[], object[]?]>([
    ["text that goes on, between a head and a folio", [["山谷鐘聲", 200, 20], ["一直寫到這一頁才完結說的是山谷的往事", 200, 60], ["12", 200, 580]], ["head", "text", "head"]],
    ["the last letters of it", [["往事", 200, 60]], ["text"]],
    ["text around the number of a note", [["一直寫到這一頁才完結", 200, 100], ["3", 200, 100], ["說的是山谷的往事", 200, 100]], ["text", "text", "text"]],
    ["the folios of a spread", [["1213", 200, 580]], ["head"]],
    ["the numbers of a chart at the edge", [["10", 40, 200], ["2025", 200, 580]], ["file", "file"]],
    ["a label of letters that a head has too", [["山", 30, 300]], ["file"]],
    ["a label said elsewhere in the book", [["香港特別行政區", 200, 300]], ["file"], [text("香港特別行政區的山谷。", 0), text(GOING_ON, 0), text(GOING_ON, 0), text(GOING_ON, 0)]],
    ["lines too short to be looked for", [["是的", 200, 300], ["不", 200, 320]], ["text", "text"], [text("是的。", 1), text("不！", 1)]],
    ["a label that a short line on the page says too", [["甲", 60, 300], ["是的", 200, 300]], ["file", "file"], [text("甲", 1), text("是的。", 1)]],
    ["a label said more often than the short line", [["甲", 200, 300], ["甲", 200, 400]], ["file", "file"], [text("甲", 1)]],
    ["a label of the letters some text ends with", [["正文正文", 200, 60], ["12", 200, 580], ["往事", 60, 300]], ["file", "head", "file"]],
  ])("tells %s", (_, pieces, expected, paragraphs) => {
    expect(origins(pieces, paragraphs)).toEqual(expected);
  });

  it("tells a head with a number of its own, and a folio with noughts before it", () => {
    expect(origins([["Chapter3", 200, 20], ["012", 200, 580]], undefined, { head: "Chapter 3" })).toEqual(["head", "head"]);
    expect(origins([["Chapter3山谷鐘聲", 200, 20], ["12", 200, 580]], undefined, { head: "Chapter 3 山谷鐘聲" })).toEqual(["head", "head"]);
    expect(origins([["012", 200, 580]])).toEqual(["head"]);
    expect(origins([["007", 200, 580]], undefined, { names: ["006", "007", "008"] })).toEqual(["head"]);
    expect(origins([["012013", 200, 580]])).toEqual(["head"]);
    expect(origins([["099", 200, 580]])).toEqual(["file"]);
  });

  it("tells a short line in a frame over the fold, or in one within the text", () => {
    const other = { ...text("是的。", 1), story: "other" };
    expect(origins([["是的", 60, 300]], [other], { frames: [{ story: "other", page: 0, box: { x0: 300, y0: 280, x1: 500, y1: 320 } }] })).toEqual(["text"]);
    expect(origins([["是的", 60, 300]], [other], { frames: [{ story: "other", page: 0, box: { x0: 100, y0: 280, x1: 300, y1: 320 } }] })).toEqual(["file"]);
    expect(origins([["是的", 60, 300]], [other])).toEqual(["text"]);
  });

  it("tells a note said on another page", () => {
    const note = "見上一冊的附錄，當中有詳細的說明和地圖。";
    expect(origins([[note, 200, 300]], undefined, { notes: [["n1", [text(note, 0)]]] })).toEqual(["text"]);
  });

  it("tells the last few letters after a paragraph that goes on over the page", () => {
    const last = (words: string, end = "12", across = 200) => {
      const found = originsOf({
        paragraphs: [{ ...text(words, 1), place: { page: 1, at: 0 } }], notes: new Map(), leftOut: [], match: { offset: 0 }, layout: { pages: [{ name: "1", width: 400, height: 600 }, { name: "2", width: 400, height: 600 }], frames: [] },
        print: [{}, { letters: `木橋旁邊的老榕樹${end}`, x: [...Array(8).fill(200), ...Array(12).fill(across)], y: Array(20).fill(300) }],
      } as unknown as Parameters<typeof originsOf>[0], 1, new Map(Array.from({ length: 8 }, (_, i) => [i, 0])));
      return [...new Set(found.values())];
    };
    expect(last("木橋旁邊的老榕樹下孩子圍坐聽故事")).toEqual(["text"]);
    expect(last("木橋旁邊的老榕樹")).toEqual(["file"]);
    // A label beside the text.
    expect(last("木橋旁邊的老榕樹下孩子圍坐聽故事", "甲", 90)).toEqual(["file"]);
    expect(last("木橋旁邊的老榕樹下孩子圍坐聽故事", "山谷地圖")).toEqual(["file"]);
  });

  it("tells the last letters of a paragraph that the numbers of its notes put off", () => {
    const words = "木橋旁邊的老榕樹";
    const owner = { ...text(words, 1), place: { page: 1, at: 0 }, inlines: [{ kind: "text", text: words, marks: {} }, { kind: "note", id: "n1" }] };
    const print: [string, number, number][] = [["木橋旁邊1", 200, 300], ["的老榕", 200, 300], ["樹", 200, 300]];
    const found = originsOf({
      paragraphs: [owner], notes: new Map(), leftOut: [], match: { offset: 0 }, layout: { pages: [{ name: "1", width: 400, height: 600 }, { name: "2", width: 400, height: 600 }], frames: [] },
      print: [{}, { letters: print.map(([one]) => one).join(""), x: Array(9).fill(200), y: Array(9).fill(300) }],
    } as unknown as Parameters<typeof originsOf>[0], 1, new Map(Array.from({ length: 8 }, (_, i) => [i, 0])));
    expect([...found]).toEqual([[8, "text"]]);
  });
});

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "村口的老榕樹下，孩子圍坐聽故事。", "黃昏時分，遠處傳來悠長的鐘聲。"];
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LARGE = [0, 0, 400, 600];

/** Text over three pages, the second opening a chapter, with pictures only the PDF has. */
async function make({ stories = {}, items = [], texts = [], images, reply, change }: {
  stories?: Record<string, string>; items?: ItemSpec[]; texts?: [number, number, string][]; images: number[][]; reply: (page: PageCandidates) => unknown; change?: (pdf: PdfSource) => void;
}): Promise<{ built: IdmlBuildResult; html: string; book: IdmlBook; pdf: PdfSource; judged: JudgedPage[] }> {
  const frame = (page: number, id: string, previous: string, next: string): ItemSpec => ({ page, id, previous, next, story: "body", box: [40, 60, 360, 540] });
  const idml = await makeIdml({
    pages: 3, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
    stories: { body: [para("第一章　山谷", { style: "title", size: 20 }), para(LINES[0]!), para("第二章　鐘聲", { style: "title", size: 20 }), para(LINES[1]!), para(LINES[2]!)].join(""), ...stories },
    items: [frame(0, "f1", "n", "f2"), frame(1, "f2", "f1", "f3"), frame(2, "f3", "f2", "n"), ...items],
  });
  const pdf = fakePdf([[[40, 80, "第一章　山谷"], [40, 110, LINES[0]!]], [[40, 80, "第二章　鐘聲"], [40, 110, LINES[1]!], [40, 500, LINES[2]!], ...texts], []], { images: { 2: images.map((own) => ({ box: own, size: [1600, 2400] })) } });
  change?.(pdf);
  const book = await readIdml({ idml, pdf });
  const judged: JudgedPage[] = await Promise.all(pagesToJudge(book).map(async (number) => {
    const page = await pageCandidates(book, pdf, number);
    return { page, reply: reply(page) };
  }));
  const built = await buildIdmlWith({ book, pdf, meta, judged, structure: [{ index: 0, role: "h1" }, { index: 2, role: "h1" }], options: { hasTextOpeners: true } }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return { built, book, pdf, judged, html: (await Promise.all(files.map((path) => zip.file(path)!.async("string")))).join("") };
}
const find = (built: IdmlBuildResult, code: string) => built.report.find((one) => one.code === code);
const all = (kind: string) => ({ candidates }: PageCandidates) => saying(candidates.filter((one) => one.kind !== "text").map(({ id }) => ({ parts: [id], kind })));
const idOf = ({ candidates }: PageCandidates, text: string): string => candidates.find((one) => one.kind === "text" && one.text.includes(text))!.id;

/** One picture with the text that is of it. */
const labelled = (kind: string, ...texts: string[]) => (page: PageCandidates) => saying(page.candidates.filter((one) => one.kind !== "text").map(({ id }) => ({ parts: [id], kind, words: texts.map((text) => idOf(page, text)) })));

describe("photographs that print lays over each other", () => {
  const CORNER = [[107, 120, 277, 390], [247, 326, 388, 531]];
  const OVER = [[217, 160, 390, 270], [112, 222, 377, 480]];
  /** Offers each photograph by itself, as where the file has a frame for each. */
  const photosOn = (page: PageCandidates, boxes: number[][]): string[] => {
    const [first] = page.candidates.filter(({ kind }) => kind === "picture");
    const area = areaOf(page.trim);
    const own = boxes.map(([x0, y0, x1, y1], i) => ({ ...first!, id: `P${i + 1}`, box: { x0: x0!, y0: y0!, x1: x1!, y1: y1! }, share: areaOf({ x0: x0!, y0: y0!, x1: x1!, y1: y1! }) / area }));
    page.candidates = [...own, ...page.candidates.filter(({ kind }) => kind !== "picture")];
    return own.map(({ id }) => id);
  };
  const parted = (page: PageCandidates, pictures: Parameters<typeof saying>[0]): unknown => saying(pictures, page.candidates.filter(({ id, kind }) => kind !== "text" && !pictures.some(({ parts }) => parts.includes(id))).map(({ id }) => id));
  const each = (boxes: number[][]) => (page: PageCandidates): unknown => parted(page, photosOn(page, boxes).map((id) => ({ parts: [id], kind: "photo" })));
  const withCaptions = (...names: string[]) => (page: PageCandidates): unknown => parted(page, photosOn(page, OVER).map((id, i) => ({ parts: [id], kind: "photo", caption: names[i] ? [idOf(page, names[i]!)] : [] })));
  const NOTE = { stories: { note: para("圖一　木橋") }, items: [{ page: 1, box: [112, 162, 200, 182], story: "note" }] as ItemSpec[], texts: [[114, 174, "圖一　木橋"]] as [number, number, string][] };

  it("are one picture though a model parts them, with the one caption beside them as text", async () => {
    const { built, html } = await make({ ...NOTE, images: OVER, reply: withCaptions("木橋") });
    expect(built.counts.pictures).toBe(1);
    expect(html.split("圖一\u3000木橋</p>")).toHaveLength(2);
    expect(find(built, "pictures-lapped")).toBeUndefined();
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("stay apart where only their corners meet, or one is within another", async () => {
    expect((await make({ images: CORNER, reply: each(CORNER) })).built.counts.pictures).toBe(2);
    expect(lappedIn([[107, 120, 277, 390], [120, 130, 200, 200]].map(([x0, y0, x1, y1]) => ({ kind: "photo", parts: [], box: { x0: x0!, y0: y0!, x1: x1!, y1: y1! }, caption: [], words: [] })), ({ box: own }) => own)).toEqual([]);
  });

  it("stay apart, and are told of, where each has a caption or the text runs between them", async () => {
    const two = await make({ stories: { ...NOTE.stories, more: para("圖二　鐘樓") }, items: [...NOTE.items, { page: 1, box: [112, 484, 300, 498], story: "more" }], texts: [...NOTE.texts, [114, 494, "圖二　鐘樓"]], images: OVER, reply: withCaptions("木橋", "鐘樓") });
    expect(two.built.counts.pictures).toBe(2);
    expect(find(two.built, "pictures-lapped")).toMatchObject({ level: "yellow", pages: [2] });
    const between = await make({ stories: { more: para("山谷裡的人都記得這一天。") }, items: [{ page: 1, box: [60, 162, 200, 200], story: "more" }], texts: [[114, 174, "山谷裡的人都記得這一天。"]], images: OVER, reply: each(OVER) });
    expect(between.built.counts.pictures).toBe(2);
    expect(find(between.built, "pictures-lapped")).toBeDefined();
    expect(between.html).toContain("山谷裡的人都記得這一天。");
  });

  it("are counted as a whole where one leads to the next, without the ground of the page", async () => {
    const chain = [[40, 160, 200, 260], [150, 180, 300, 320], [250, 200, 380, 330]];
    expect((await make({ images: chain, reply: each(chain) })).built.counts.pictures).toBe(1);
    const photo = (x0: number, y0: number, x1: number, y1: number) => ({ kind: "photo" as const, parts: [], box: { x0, y0, x1, y1 }, caption: [], words: [] });
    expect(lappedIn([photo(0, 0, 100, 100), photo(200, 0, 300, 100), photo(80, 0, 220, 100)], ({ box: own }) => own).map((group) => group.length)).toEqual([3]);
  });

  it("are as large as their images, without the paper around them", () => {
    expect(photographIn({ x0: 0, y0: 0, x1: 100, y1: 100 }, [{ x0: 10, y0: 10, x1: 90, y1: 50 }, { x0: 10, y0: 50, x1: 90, y1: 90 }, { x0: 80, y0: 80, x1: 300, y1: 300 }])).toEqual({ x0: 10, y0: 10, x1: 90, y1: 90 });
  });
});

describe("the pictures a model chose", () => {
  it("stand after the title of their page, cut from under its text, which stays", async () => {
    const drawn = vi.fn();
    const { built, html } = await make({ images: [LARGE], reply: all("plate"), change: (pdf) => {
      const own = pdf.renderWithout!.bind(pdf);
      pdf.renderWithout = (number, scale, what) => (drawn(what), own(number, scale, what));
    } });
    expect(drawn.mock.calls).toEqual([["text"]]);
    expect(html).toMatch(/鐘聲<\/h1>.*?image_001\.jpg.*?村口的老榕樹下/s);
    for (const line of LINES) expect(html.split(line)).toHaveLength(2);
    expect(built.counts).toMatchObject({ pictures: 1, skipped: 0 });
    expect(find(built, "pictures-judged")).toMatchObject({ level: "yellow", pages: [2] });
    expect(find(built, "pdf-only-picture")).toBeUndefined();
    expect(built.report.filter(({ level }) => level === "red").map(({ code }) => code)).toEqual(["cover-missing"]);
  });

  it("stand between the lines they are printed between, with their caption", async () => {
    const { built, html } = await make({
      stories: { note: para("圖一　木橋") }, items: [{ page: 1, box: [100, 410, 300, 430], story: "note" }], texts: [[100, 422, "圖一　木橋"]], images: [[100, 200, 300, 400]],
      reply: (page) => saying([{ parts: ["P1"], kind: "photo", caption: [idOf(page, "木橋")] }]),
    });
    expect(html).toMatch(/村口的老榕樹下.*?image_001\.jpg.*?<p class="caption">圖一\u3000木橋<\/p>.*?黃昏時分/s);
    expect(html).toContain('alt="圖一\u3000木橋"');
    expect(html.split("圖一\u3000木橋")).toHaveLength(3);
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("are named by their chapter, whatever a model that was asked for more says of them", async () => {
    const { built, html } = await make({ images: [LARGE], reply: ({ candidates }) => saying(candidates.filter(({ kind }) => kind !== "text").map(({ id }) => ({ parts: [id], kind: "plate", description: "一隻白貓坐在窗前" }) as never)) });
    expect(html).toMatch(/alt="[^"]*\u3000圖 1"/);
    expect(html).not.toContain("白貓");
    expect(built.counts).toMatchObject({ pictures: 1 });
  });

  it("take the words in a diagram out of the text", async () => {
    const { built, html } = await make({
      stories: { label: para("起點") }, items: [{ page: 1, box: [180, 290, 220, 310], story: "label" }], texts: [[190, 300, "起點"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", "起點"),
    });
    expect(html).toContain("image_001.jpg");
    expect(html).not.toContain("起點");
    expect(find(built, "left-out-in-picture")).toMatchObject({ level: "green" });
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("take many words out where a diagram has each few in a frame of its own, one of them right outside it", async () => {
    const words = Array.from({ length: 8 }, (_, i) => `步驟${"甲乙丙丁戊己庚辛"[i]}把信息傳給下一位`);
    const at = (i: number): [number, number] => [110, i === 7 ? 412 : 215 + 24 * i];
    // Whatever the model calls it.
    for (const kind of ["diagram", "photo", "plate"] as const) {
      const { html } = await make({
        stories: Object.fromEntries(words.map((text, i) => [`w${i}`, para(text)])), items: words.map((_, i): ItemSpec => ({ page: 1, box: [at(i)[0], at(i)[1] - 9, 290, at(i)[1] + 3], story: `w${i}` })),
        texts: words.map((text, i) => [...at(i), text]), images: [[100, 200, 300, 400]], reply: labelled(kind, ...words),
      });
      for (const text of words) expect(html).not.toContain(text);
    }
  });

  it("take out what is laid over a picture in two sentences too, but not where it is set as the running text is", async () => {
    const said = "路由山谷通到湖邊。渡口早已埋在地底。";
    const made = (size: number) => {
      const words = ["地點甲", "地點乙", said];
      const at = (i: number): [number, number] => [110, 215 + 24 * i];
      return make({
        stories: Object.fromEntries(words.map((text, i) => [`w${i}`, para(text, { size })])), items: words.map((_, i): ItemSpec => ({ page: 1, box: [105, at(i)[1] - 9, 299, at(i)[1] + 3], story: `w${i}` })),
        texts: words.map((text, i) => [...at(i), text]), images: [[100, 200, 310, 400]], reply: labelled("diagram", ...words),
      });
    };
    const over = await made(7);
    expect(over.html).not.toContain(said);
    expect(find(over.built, "conservation-failed")).toBeUndefined();
    expect(find(over.built, "pictures-with-text")).toBeUndefined();
    expect((await made(10)).html).toContain(said);
  });

  it("take in the labels that go up the steps of a drawing, though they stand out of it", async () => {
    const steps = ["點燈", "過橋", "上山", "看霧", "聽鐘", "回家"].map((text) => `${text}的人往山谷那邊走去`);
    const stepped = (at: (i: number) => number, lines = steps.map((text, i) => `${i + 1} ${text}`).reverse(), more = "") => make({
      stories: { steps: lines.map((text) => para(text)).join("") + more }, items: [{ page: 1, box: [100, 200, 390, 400], story: "steps" }],
      texts: lines.map((text, i) => [at(i), 220 + 25 * i, text]), images: [[90, 200, 235, 360]], reply: labelled("diagram", ...lines),
    });
    const { built, html } = await stepped((i) => 230 - 24 * i);
    expect(html).not.toContain("點燈");
    expect(find(built, "conservation-failed")).toBeUndefined();
    // Lines one under another are a list, whatever a model says.
    expect((await stepped(() => 110)).html).toContain("<p>1 點燈");
    expect((await stepped((i) => 230 - 24 * i, undefined, para("村民在橋邊等他回來，直到天亮。"))).html).toContain("<p>村民在橋邊等他回來，直到天亮。</p>");
  });

  it("are not there where they are but a pale ground of a page with nothing to read", async () => {
    const PLACE = [60, 180, 340, 460];
    const cut = async (light: number, { text, words = [] as string[], dark = 0 }: { text?: string; words?: string[]; dark?: number } = {}, reply = all("photo")) => {
      const made = await make({ images: [PLACE], reply, change: (pdf) => {
        pdf.render = paintedRender((x, y) => Array<number>(3).fill((x + y) % 100 < dark ? 40 : (x >> 3) % 2 ? light : 252));
        pdf.renderWithout = pdf.render;
      } });
      const paragraphs = made.book.paragraphs.map((para) => ({ ...para, page: para.page === 1 ? 0 : para.page }));
      if (text) paragraphs.push({ ...paragraphs[1]!, page: 2, inlines: [{ ...paragraphs[1]!.inlines[0]!, text } as (typeof paragraphs)[number]["inlines"][number]] });
      const print = made.book.print.map((one) => (one.number === 2 ? { ...one, letters: "", x: [], y: [] } : one));
      const { plates, report } = await cutPlates({ ...made.book, paragraphs, print, lettering: words.map(() => ({ number: 2, box: { x0: 60, y0: 180, x1: 340, y1: 400 } })) }, made.pdf, await nodeImageProcessor(), [{ page: made.judged[0]!.page, reply: made.judged[0]!.reply }], new Set([0]), 0);
      return [plates.length, report.find(({ code }) => code === "pictures-pale")?.pages];
    };
    expect(await cut(220)).toEqual([0, [2]]);
    // Whether a model takes it for a picture or not.
    expect(await cut(220, {}, ({ candidates }: PageCandidates) => saying([], candidates.map(({ id }) => id)))).toEqual([0, [2]]);
    for (const [light, own] of [[150, {}], [220, { dark: 3 }], [220, { text: "見上圖，牧人走過木橋。" }], [220, { words: ["溪"] }], [252, {}]] as const) expect((await cut(light, own as object))[1]).toBeUndefined();
  });

  it("are cut out with their page where that is one tint with nothing else on it", async () => {
    const PLACE = [180, 280, 220, 320];
    const boxOf = async (light: number, { letters = "", spot = false, isFramed = false, isFilled = false } = {}): Promise<Box> => {
      const made = await make({ images: [PLACE], reply: all("logo"), change: (pdf) => {
        const drawn = [isFilled ? [179, 279, 221, 321] : [185, 285, 215, 315], ...(spot ? [[50, 50, 60, 60]] : [])];
        // Of two tones, as what is of one is blank.
        const levelAt = (x: number, y: number): number => (drawn.some(([x0, y0, x1, y1]) => x > x0! && x < x1! && y > y0! && y < y1!) ? (y < 300 ? 60 : 120) : light);
        pdf.render = (number, scale) => paintedRender((x, y) => Array<number>(3).fill(levelAt(x / scale, y / scale)))(number, scale);
        pdf.renderWithout = pdf.render;
      } });
      const paragraphs = made.book.paragraphs.map((para) => ({ ...para, page: para.page === 1 ? 0 : para.page }));
      const print = made.book.print.map((one) => (one.number === 2 ? { ...one, letters, x: [...letters].map(() => 100), y: [...letters].map(() => 100) } : one));
      const shown = made.judged[0]!.page;
      const layout = { ...made.book.layout, frames: made.book.layout.frames.filter(({ page }) => isFramed || page !== 1) };
      const { plates } = await cutPlates({ ...made.book, paragraphs, layout, print, lettering: [] }, made.pdf, await nodeImageProcessor(), [{ page: { ...shown, candidates: shown.candidates.filter(({ kind }) => isFramed || kind !== "text") }, reply: made.judged[0]!.reply }], new Set([0]), 0);
      expect(plates).toHaveLength(1);
      // What is in the file is as wide to its height as the box.
      const { width, height } = await sharp(plates[0]!.image.data).metadata();
      const { x0, y0, x1, y1 } = plates[0]!.box;
      expect(Math.abs(width / height - (x1 - x0) / (y1 - y0))).toBeLessThan(0.02);
      return plates[0]!.box;
    };
    const { x0, x1, y0, y1 } = await boxOf(230);
    // But for the edge of the page, where a crop mark may show.
    expect([x1 - x0, y1 - y0]).toEqual([397, 597]);
    for (const own of [boxOf(255), boxOf(230, { spot: true }), boxOf(230, { letters: "溪" }), boxOf(230, { isFramed: true }), boxOf(230, { isFilled: true })]) expect((await own).x1 - (await own).x0).toBeLessThan(60);
  });

  it("are cut out with the whole of a label at their edge, a column of which a PDF has by the middle of its letters", async () => {
    const column = [..."山谷來信"];
    const { judged } = await make({
      stories: { side: para(column.join("")), foot: para("終點") }, items: [{ page: 1, box: [84, 240, 96, 290], story: "side" }, { page: 1, box: [270, 388, 310, 402], story: "foot" }],
      texts: [...column.map((one, i): [number, number, string] => [90, 240 + 10 * i, one]), [290, 398, "終點"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", "山谷來信", "終點"),
    });
    const [side, foot] = ["山谷來信", "終點"].map((text) => judged[0]!.page.candidates.find((one) => one.text === text)!.whole!);
    expect(side!.x0).toBeLessThanOrEqual(85);
    expect(side!.y1).toBeGreaterThanOrEqual(280);
    expect(foot!.x1).toBeGreaterThanOrEqual(310);
  });

  it("are cut out by less where the letters of something else stand near a label", async () => {
    const near = async (texts: [number, number, string][]): Promise<IdmlBuildResult> => (await make({
      stories: { label: para("起點", { size: 24 }) }, items: [{ page: 1, box: [150, 180, 250, 212], story: "label" }], texts: [[180, 208, "起點"], ...texts], images: [[100, 200, 300, 400]], reply: labelled("diagram", "起點"),
    })).built;
    for (const texts of [[], [[180, 188, "晨霧"]]] as [number, number, string][][]) expect((await near(texts)).counts.pictures).toBe(1);
  });

  it("leave room for the signs that end a label, and for its largest letters", async () => {
    const said = "他說「走！」";
    const { judged } = await make({
      stories: { label: para(said), sum: para(`<Content>共有</Content></CharacterStyleRange><CharacterStyleRange PointSize="24"><Content>8</Content>`) }, items: [{ page: 1, box: [240, 290, 310, 302], story: "label" }, { page: 1, box: [150, 190, 250, 212], story: "sum" }],
      texts: [[240, 300, said], [180, 208, "共有8"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", "他說", "共有"),
    });
    const [label, sum] = ["他說", "共有"].map((text) => judged[0]!.page.candidates.find((one) => one.kind === "text" && one.text.includes(text))!.whole!);
    expect(label!.x1).toBeGreaterThanOrEqual(300);
    expect(sum!.y0).toBeLessThanOrEqual(184);
  });

  it("are there as printed and told of where text to read would be drawn with them, and left out where the page has no letters", async () => {
    const paragraph = "這一整段文字很長，讀者要讀的是文字本身。它不是圖內的標籤，不可變成圖。";
    const inDiagram = await make({
      stories: { label: para(paragraph) }, items: [{ page: 1, box: [110, 290, 290, 310], story: "label" }], texts: [[110, 300, paragraph.slice(0, 18)]], images: [[100, 200, 300, 400]], reply: labelled("diagram", "這一整段"),
    });
    expect(inDiagram.html).toContain(paragraph);
    expect(inDiagram.built.counts.pictures).toBe(1);
    expect(find(inDiagram.built, "pictures-unsure")).toBeUndefined();
    expect(find(inDiagram.built, "pictures-with-text")).toMatchObject({ level: "yellow", pages: [2], detail: expect.stringMatching(/^PDF 第 2 頁：圖和文字未能分開，圖和正文各有一份：「這一整段文字很長.*」$/) });

    // The text of the page is printed as outlines, which pdf.js gives no letters of.
    const drawn = vi.fn();
    const outlined = (kind: string, isMasked = false) => make({ images: [LARGE], reply: all(kind), change: (pdf) => {
      const [page, own, pictures] = [pdf.page.bind(pdf), pdf.renderWithout!.bind(pdf), pdf.pictures!.bind(pdf)];
      if (isMasked) pdf.pictures = async (number) => ({ ...(await pictures(number))!, hasDrawnMask: true });
      pdf.renderWithout = (number, scale, what) => (drawn(what), own(number, scale, what));
      pdf.page = async (number) => {
        const read = await page(number);
        return number === 2 ? { ...read, items: read.items.slice(0, 1) } : read;
      };
    } });
    expect(find((await outlined("diagram")).built, "pictures-unsure")).toMatchObject({ pages: [2] });
    expect(drawn).not.toHaveBeenCalled();
    await outlined("photo", true);
    expect(drawn).not.toHaveBeenCalled();
    expect((await outlined("photo")).built.counts.pictures).toBe(1);
    expect(drawn.mock.calls).toEqual([["all-but-images"]]);

    // Shapes make up most of what is chosen, with a small image among them.
    const lines = await make({ images: [[60, 60, 160, 100]], reply: all("photo"), change: (pdf) => {
      const [page, pictures] = [pdf.page.bind(pdf), pdf.pictures!.bind(pdf)];
      pdf.page = async (number) => (number === 2 ? { ...(await page(number)), items: [] } : page(number));
      pdf.pictures = async (number) => ({ ...(await pictures(number)), ...(number === 2 && { drawings: Array.from({ length: 12 }, (_, i) => [60 + i * 16, 80, 70 + i * 16, 495]), parts: Array(12).fill(90) }) });
    } });
    expect(lines.built.counts.pictures).toBe(0);
    expect(find(lines.built, "pictures-unsure")).toMatchObject({ pages: [2], detail: "PDF 第 2 頁：圖和文字未能分開" });
    expect(find(lines.built, "pdf-only-lettering")).toBeUndefined();

    const cannot = await make({ images: [LARGE], reply: all("plate"), change: (pdf) => void delete pdf.renderWithout });
    expect(cannot.built.counts.pictures).toBe(0);
  });

  it("are drawn once however often the book is built", async () => {
    const { built, book, pdf, judged } = await make({ images: [LARGE], reply: all("plate") });
    const drawn = [vi.spyOn(pdf, "render"), vi.spyOn(pdf, "renderWithout")];
    const again = await buildIdmlWith({ book, pdf, meta, judged, structure: [{ index: 0, role: "h1" }, { index: 2, role: "h2" }], options: { hasTextOpeners: true } }, await nodeImageProcessor());
    expect(again.counts).toEqual(built.counts);
    for (const one of drawn) expect(one).not.toHaveBeenCalled();
  });

  it("leave words drawn as shapes to be told of, unless they are seen in one", async () => {
    const words = [[100, 200, 128, 230], [134, 200, 163, 229], [170, 201, 200, 231], [206, 200, 230, 230]];
    const drawn = (reply: (page: PageCandidates) => unknown, isTint = false) => make({ images: [[100, 250, 160, 300]], reply, change: (pdf) => {
      if (isTint) pdf.render = paintedRender(() => [200, 210, 220]);
      const pictures = pdf.pictures!.bind(pdf);
      pdf.pictures = async (number) => ({ ...(await pictures(number)), ...(number === 2 && { drawings: words }) });
    } });
    const left = await drawn(({ candidates }) => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id)), true);
    expect(find(left.built, "pdf-only-lettering")).toMatchObject({ pages: [2] });
    expect([find(left.built, "small-decoration"), find(left.built, "pictures-decoration")]).toEqual([expect.objectContaining({ message: "AI 認為有 1 個細小圖案是裝飾，沒有放入 EPUB" }), undefined]);
    const chosen = await drawn(({ candidates }) => saying([{ parts: candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id), kind: "logo" }]));
    expect(chosen.built.counts.pictures).toBe(1);
    expect(find(chosen.built, "pdf-only-lettering")).toBeUndefined();
    expect(find(chosen.built, "pdf-only-ornament")).toBeUndefined();

    // An image with words drawn over it is told of for itself.
    const banner = await make({ images: [[95, 365, 235, 405]], reply: ({ candidates }) => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id)), change: (pdf) => {
      pdf.render = paintedRender(() => [200, 210, 220]);
      const pictures = pdf.pictures!.bind(pdf);
      pdf.pictures = async (number) => ({ ...(await pictures(number)), ...(number === 2 && { drawings: words }) });
    } });
    expect([find(banner.built, "small-decoration")?.pages, find(banner.built, "pdf-only-lettering")?.pages]).toEqual([[2], [2]]);

    // Drawn from its images alone, a picture has none of the words over it.
    const without = await make({ images: [LARGE], reply: all("photo"), change: (pdf) => {
      const [page, pictures] = [pdf.page.bind(pdf), pdf.pictures!.bind(pdf)];
      pdf.page = async (number) => (number === 2 ? { ...(await page(number)), items: [] } : page(number));
      pdf.pictures = async (number) => ({ ...(await pictures(number)), ...(number === 2 && { drawings: words.map(([x0, , x1]) => [x0!, 10, x1!, 40 + (x1! % 7)]) }) });
    } });
    expect(without.built.counts.pictures).toBe(1);
    expect(find(without.built, "pdf-only-lettering")).toMatchObject({ pages: [2] });
  });

  it("have a photograph that the model takes for decoration, but no pattern, tint or ground of the page", async () => {
    const none = ({ candidates }: PageCandidates): object => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id));
    const PLACE = [60, 180, 340, 460];
    const seen = (at: (x: number, y: number) => number[], place = PLACE, change?: (pdf: PdfSource) => void) => make({ images: [place], reply: none, change: (pdf) => {
      pdf.render = paintedRender(at);
      pdf.renderWithout = paintedRender(at);
      change?.(pdf);
    } });
    const photo = (x: number, y: number): number[] => Array<number>(3).fill(128 + 60 * Math.sin(x / 9) + 60 * Math.cos(y / 7));
    const kept = await seen(photo);
    expect(kept.built.counts.pictures).toBe(1);
    expect(find(kept.built, "pictures-overruled")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁：約佔版面 33%" });
    expect(find(kept.built, "pictures-decoration")).toBeUndefined();
    // Nothing of it is drawn again for another choice of the user.
    const drawn = [vi.spyOn(kept.pdf, "render"), vi.spyOn(kept.pdf, "renderWithout")];
    await buildIdmlWith({ book: kept.book, pdf: kept.pdf, meta, judged: kept.judged, structure: [{ index: 0, role: "h1" }], options: { hasTextOpeners: true } }, await nodeImageProcessor());
    for (const one of drawn) expect(one).not.toHaveBeenCalled();
    // However small, but for one as small as a sign.
    expect(find((await seen(photo, [60, 180, 120, 260])).built, "pictures-overruled")).toMatchObject({ pages: [2], detail: "PDF 第 2 頁：約佔版面 2%" });
    expect((await seen(photo, [60, 180, 80, 200])).built.counts.pictures).toBe(0);
    const left = [
      await seen((x, y) => Array<number>(3).fill((x >> 3) % 2 === (y >> 3) % 2 ? 230 : 60)),
      await seen(() => [200, 210, 220]),
      await seen((x, y) => Array<number>(3).fill(250 - y / 3)),
      await seen(photo, LARGE),
    ];
    for (const { built } of left) {
      expect(built.counts.pictures).toBe(0);
      expect(find(built, "pictures-decoration")).toMatchObject({ pages: [2] });
    }
  });

  it("tell of what is taken for decoration about a table, but not about a picture cut out with its names, whose ground it is", async () => {
    const { book, pdf, judged } = await make({ images: [LARGE], reply: ({ candidates }) => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id)) });
    const [x0, y0, x1, y1] = LARGE as [number, number, number, number];
    const own = { image: { path: "own" }, page: 1, box: { x0: x0 + 40, y0: y0 + 40, x1: x1 - 40, y1: y1 - 40 }, isFull: false, isImageOnly: false, caption: [], words: [] } as unknown as Plates["plates"][number];
    // It takes less than half of what is about it, or that would be known for the same.
    own.box.x1 = x0 + 40 + (x1 - x0) * 0.4;
    for (const isTable of [true, false]) {
      const { report } = await cutPlates(book, pdf, await nodeImageProcessor(), judged, new Set(), 0, { tables: [{ ...own, isTable }] });
      expect(report.some(({ code }) => code === "pictures-decoration")).toBe(isTable);
    }
  });

  it("have a photograph that the model names together with one that the book has", async () => {
    const [own, free] = [[60, 180, 180, 300], [220, 180, 340, 300]];
    const photo = (x: number, y: number): number[] => Array<number>(3).fill(128 + 60 * Math.sin(x / 9) + 60 * Math.cos(y / 7));
    const both = (at: (x: number, y: number) => number[], kind = "photo") => make({
      stories: { note: para("右圖　木橋") }, texts: [[230, 322, "右圖　木橋"]],
      items: [{ page: 1, box: own as ItemSpec["box"], file: "own.jpg" }, { page: 1, box: [220, 310, 340, 330], story: "note" }], images: [own, free],
      reply: (page) => saying([{ parts: page.candidates.filter((one) => one.kind !== "text").map(({ id }) => id), kind, caption: [idOf(page, "右圖")] }]),
      change: (pdf) => {
        // Its places are points, which the painting is not told of.
        pdf.render = (number, scale) => paintedRender((x, y) => (x / scale < 200 ? photo : at)(x, y))(number, scale);
        pdf.renderWithout = pdf.render;
      },
    });
    const kept = await both(photo);
    expect(kept.book.pictures.size).toBe(1);
    expect(kept.html.match(/<img /g)).toHaveLength(2);
    expect(find(kept.built, "pictures-unsure")).toBeUndefined();
    expect(kept.html).toMatch(/image_002\.jpg"[^>]*>\s*<\/p>\s*<p class="caption">右圖/);
    // What is no photograph, or is of a diagram, may be half of something.
    for (const left of [await both(() => [200, 210, 220]), await both(photo, "diagram")]) {
      expect(left.html.match(/<img /g)).toHaveLength(1);
      expect(find(left.built, "pictures-unsure")).toMatchObject({ pages: [2] });
    }
  });

  it("have a photograph on the ground of a spread that the model takes for decoration", async () => {
    const idml = await makeIdml({ pages: 4, isFacing: true, stories: Object.fromEntries([0, 1, 2].map((i) => [`s${i}`, para(LINES[i]!)])), items: [0, 1, 2].map((i): ItemSpec => ({ page: i, box: [40, 60, 360, 160], story: `s${i}` })) });
    const pdf = fakePdf([[[40, 110, LINES[0]!], [440, 110, LINES[1]!]], [[40, 110, LINES[2]!]]], { isSpread: true, images: { 1: [[0, 0, 800, 600], [80, 250, 320, 450]].map((box) => ({ box, size: [1600, 2400] })) } });
    pdf.render = (_, scale) => {
      const [width, height] = [800 * scale, 600 * scale];
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        const [x, y] = [(i % width) / scale, Math.floor(i / width) / scale];
        const isIn = x >= 80 && x < 320 && y >= 250 && y < 450;
        data.set([...Array<number>(3).fill(isIn ? 128 + 60 * Math.sin(x / 9) + 60 * Math.cos(y / 7) : 220), 255], i * 4);
      }
      return Promise.resolve({ width, height, data });
    };
    pdf.renderWithout = pdf.render;
    const book = await readIdml({ idml, pdf });
    const page = await pageCandidates(book, pdf, 1);
    const reply = saying([], page.candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id));
    const { plates } = await cutPlates(book, pdf, await nodeImageProcessor(), [{ page, reply }], new Set(), 0);
    expect(plates.map(({ page: at, box: { x0, y0, x1, y1 } }) => [at, x0, y0, x1, y1].map(Math.round))).toEqual([[0, 80, 250, 320, 450]]);
  });

  it("go over a spread as one, though only one of its pages was asked about", async () => {
    const MAP = "山谷地圖";
    const idml = await makeIdml({
      pages: 3, isFacing: true, stories: { ...Object.fromEntries([0, 1, 2].map((i) => [`s${i}`, para(LINES[i]!)])), name: para(MAP) },
      items: [...[0, 1, 2].map((i): ItemSpec => ({ page: i, box: [40, 60, 360, 160], story: `s${i}` })), { page: 1, box: [-360, 250, 360, 450], file: "map.eps" }, { page: 1, box: [150, 420, 210, 480], file: "ship.eps" }, { page: 0, box: [100, 300, 180, 320], story: "name" }],
    });
    const pdf = fakePdf([0, 1, 2].map((i): [number, number, string][] => [[40, 110, LINES[i]!], ...(i === 0 ? [[104, 314, MAP] as [number, number, string]] : [])]));
    pdf.render = paintedRender((x, y) => [(x * 7) % 200, (y * 5) % 200, 90]);
    pdf.renderWithout = pdf.render;
    const book = await readIdml({ idml, pdf });
    const page = await pageCandidates(book, pdf, 2);
    const reply = saying([{ parts: page.candidates.filter(({ box, kind }) => kind === "picture" && box.x1 - box.x0 > 300).map(({ id }) => id), kind: "diagram" }], page.candidates.filter(({ box, kind }) => kind !== "text" && box.x1 - box.x0 <= 300).map(({ id }) => id));
    const { plates } = await cutPlates(book, pdf, await nodeImageProcessor(), [{ page, reply }], new Set(), 0);
    // Beside the small one on it.
    const [map, ...others] = plates.filter(({ words }) => words.length);
    expect(others).toEqual([]);
    const { width, height } = await sharp(map!.image.data).metadata();
    expect(width! / height!).toBeCloseTo(720 / 200, 1);
    expect(map!.words.map((index) => textOf(book.paragraphs[index]!))).toEqual([MAP]);
  });

  it("tell by page of what was left out", async () => {
    const none = await make({ images: [LARGE], reply: () => null });
    expect(find(none.built, "pictures-unsure")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁：AI 服務暫時未能回應，圖片可能沒有放入，請稍後再轉一次" });
    expect(none.built.counts).toMatchObject({ pictures: 0, skipped: 1 });
    const refused = await cutPlates(none.book, none.pdf, await nodeImageProcessor(), none.judged.map((one) => ({ ...one, isRefused: true as const })), new Set(), 0);
    expect(refused.report.find(({ code }) => code === "pictures-unsure")!.detail).toBe("PDF 第 2 頁：這一頁不能交給 AI 判斷，再轉一次也一樣，圖片可能沒有放入，請對照 PDF 核對");
    // Told of once.
    expect(find(none.built, "pdf-only-picture")).toBeUndefined();
    const decoration = await make({ images: [LARGE], reply: ({ candidates }) => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id)) });
    expect(find(decoration.built, "pictures-decoration")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁：約佔版面 100%" });
    const table = await make({ images: [LARGE], reply: all("table") });
    expect(find(table.built, "pictures-unsure")!.detail).toContain("表格");
    const unasked = await make({ images: [LARGE], reply: all("plate") });
    const built = await buildIdmlWith({ book: unasked.book, pdf: unasked.pdf, meta }, await nodeImageProcessor());
    expect(find(built, "pdf-only-picture")).toMatchObject({ pages: [2] });
  });
});

describe("a chosen picture", () => {
  const cut = async ({ book, pdf, judged }: Pick<Awaited<ReturnType<typeof make>>, "book" | "pdf" | "judged">): Promise<Plates> => cutPlates(book, pdf, await nodeImageProcessor(), judged, new Set([0, 2]), 0);
  const why = ({ report }: Plates): string | undefined => report.find(({ code }) => code === "pictures-unsure")?.detail;
  const label = (box: ItemSpec["box"], at: [number, number], said = "起點") => ({ stories: { label: para(said) }, items: [{ page: 1, box, story: "label" }], texts: [[...at, said]] as [number, number, string][] });

  it("is drawn as printed where it has a label and the running text beside it, which stays", async () => {
    const made = await make({ ...label([180, 290, 220, 310], [190, 300]), images: [[150, 105, 300, 400]], reply: labelled("diagram", "起點") });
    const { plates, report } = await cut(made);
    // Its label is in it alone.
    expect(plates.map(({ words }) => words.map((index) => textOf(made.book.paragraphs[index]!)))).toEqual([["起點"]]);
    expect(report.map(({ code }) => code)).toEqual(["pictures-judged", "pictures-with-text"]);
  });

  /** Papers drawn on the page, as [left, top, right, bottom]. */
  const withPapers = (...papers: number[][]) => (pdf: PdfSource): void => {
    const own = pdf.pictures!.bind(pdf);
    pdf.pictures = async (number) => ({ ...(await own(number))!, ...(number === 2 && { drawings: papers.map(([x0, y0, x1, y1]) => [x0!, 600 - y1!, x1!, 600 - y0!]) }) });
  };
  const PLACES = ["碼頭街", "天后廟", "渡船街及佐敦道交界"];

  it("is cut out with the names on papers of their own where it is a photograph, whether all are said to be its own or not", async () => {
    const at = PLACES.map((_, i) => [120, 220 + 50 * i, 230, 236 + 50 * i]);
    const made = (change?: (pdf: PdfSource) => void) => make({
      stories: Object.fromEntries(PLACES.map((text, i) => [`p${i}`, para(text)])), items: at.map((box, i) => ({ page: 1, box: box as ItemSpec["box"], story: `p${i}` })),
      texts: PLACES.map((text, i) => [124, 232 + 50 * i, text]), images: [[100, 200, 300, 400]], change,
      reply: (page) => saying([{ parts: page.candidates.filter(({ kind }) => kind === "picture").map(({ id }) => id), kind: "photo", words: [idOf(page, PLACES[0]!), idOf(page, PLACES[1]!)] }], page.candidates.filter(({ kind }) => kind !== "text" && kind !== "picture").map(({ id }) => id)),
    });
    const { html, built } = await made(withPapers(...at));
    for (const text of PLACES) expect(html).not.toContain(text);
    expect(built.counts.pictures).toBe(1);
    expect(find(built, "conservation-failed")).toBeUndefined();
    // Printed on the photograph itself, they stay in the text too.
    const bare = await made();
    for (const text of PLACES) expect(bare.html).toContain(text);
  });

  it("keeps a list beside it in the text, numbers and all, where it is drawn as printed", async () => {
    const key = ["1 茶葉工坊", "2 曬穀場", "3 荷花池，旁邊有涼亭、石橋和花圃，養了大小錦鯉。"];
    const made = await make({
      stories: { key: key.map((text) => para(text)).join(""), label: para("海岸線") }, items: [{ page: 1, box: [110, 300, 290, 380], story: "key" }, { page: 1, box: [150, 220, 200, 236], story: "label" }],
      texts: [...key.map((text, i): [number, number, string] => [112, 315 + 20 * i, text.slice(0, 16)]), [152, 232, "海岸線"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", key[0]!, key[1]!, "海岸線"),
    });
    for (const text of key) expect(made.html).toContain(text.slice(2, 5));
    expect(made.html).not.toContain("海岸線");
    expect(find(made.built, "pictures-with-text")).toMatchObject({ pages: [2] });
    expect(find(made.built, "conservation-failed")).toBeUndefined();
  });

  it("is as printed with the whole of a label that stands out of it, and leaves in the text what is under it in one frame with a label", async () => {
    const key = ["1 茶葉工坊", "2 曬穀場", "3 荷花池，旁邊有涼亭、石橋和花圃，養了大小錦鯉。"];
    const made = await make({
      stories: { key: key.map((text) => para(text)).join(""), label: para("海岸線") + para("攝於某年") }, items: [{ page: 1, box: [110, 300, 290, 380], story: "key" }, { page: 1, box: [150, 220, 200, 436], story: "label" }],
      texts: [...key.map((text, i): [number, number, string] => [112, 315 + 20 * i, text.slice(0, 16)]), [152, 232, "海岸線"], [152, 425, "攝於某年"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", key[0]!, key[1]!, "海岸線"),
    });
    expect(made.html).toContain("攝於某年");
    expect(find(made.built, "conservation-failed")).toBeUndefined();
  });

  it("has a word in Latin letters count as one, as those of a diagram in two languages", async () => {
    const names = ["文本的世界", "The world of the text itself", "讀者的世界", "The world before the reader", "作者的世界", "The world behind the author"];
    const made = await make({
      stories: Object.fromEntries([0, 1, 2].map((i) => [`n${i}`, names.slice(2 * i, 2 * i + 2).map((text) => para(text)).join("")])), items: [0, 1, 2].map((i) => ({ page: 1, box: [104, 210 + 60 * i, 296, 250 + 60 * i], story: `n${i}` })),
      texts: names.map((text, i) => [106, 224 + 30 * i, text]), images: [[100, 200, 390, 400]], reply: labelled("diagram", ...names),
    });
    expect(made.html).not.toContain("The world");
    expect(find(made.built, "pictures-with-text")).toBeUndefined();
    expect(made.built.counts.pictures).toBe(1);
  });

  it("takes along the arrows between its labels, which are a line of the text around", async () => {
    const arrow = `<Polygon Self="arrow"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>${[[0, 2], [7, 2], [7, 0], [10, 2.5], [7, 5], [7, 3], [0, 3]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>`;
    const body = [para("第一章　山谷", { style: "title", size: 20 }), para(LINES[0]!), para("第二章　鐘聲", { style: "title", size: 20 }), para(LINES[1]!), para(arrow), para(LINES[2]!)].join("");
    const made = await make({ stories: { body, from: para("起點"), to: para("終點") }, items: [{ page: 1, box: [110, 290, 150, 310], story: "from" }, { page: 1, box: [240, 290, 280, 310], story: "to" }], texts: [[114, 300, "起點"], [244, 300, "終點"]], images: [[100, 200, 300, 400]], reply: labelled("diagram", "起點", "終點") });
    expect(made.html).not.toMatch(/→|起點|終點/);
    expect(made.built.counts.pictures).toBe(1);
    for (const code of ["conservation-failed", "drawn-arrows"]) expect(find(made.built, code)).toBeUndefined();
  });

  it("keeps its lines where only the running text beside it is to go", async () => {
    const drawn = vi.fn();
    const made = await make({ images: [[150, 105, 300, 400]], reply: all("diagram"), change: (pdf) => {
      const own = pdf.renderWithout!.bind(pdf);
      pdf.renderWithout = (number, scale, what) => (drawn(what), own(number, scale, what));
    } });
    expect(made.built.counts.pictures).toBe(1);
    expect(drawn.mock.calls).toEqual([["text"]]);
  });

  it("is drawn with the words that are in its own file alone, or not at all", async () => {
    const drawn = vi.fn();
    const placed = (kind: string, images: number[][]) => make({ items: [{ page: 1, box: [150, 200, 300, 400], file: "map.pdf" }], texts: [[190, 300, "碼頭"]], images, reply: all(kind), change: (pdf) => void (pdf.renderWithout = drawn) });
    expect(why(await cut(await placed("photo", [])))).toBe("PDF 第 2 頁：圖和文字未能分開");
    expect((await placed("diagram", [[150, 200, 300, 400]])).built.counts.pictures).toBe(1);
    expect(drawn).not.toHaveBeenCalled();
  });

  it("is drawn without the letters of the text that print has twice over", async () => {
    const twice = (x: number) => make({ images: [[150, 105, 300, 400]], texts: [[x, 110, "故"]], reply: all("photo") });
    expect((await twice(177.14)).built.counts.pictures).toBe(1);
    // The same letter beside them is of the picture.
    expect(why(await cut(await twice(230)))).toBe("PDF 第 2 頁：圖和文字未能分開");
  });

  it("is known for an image by all its tiles", async () => {
    const tiles = [[0, 0, 200, 300], [200, 0, 400, 300], [0, 300, 200, 600], [200, 300, 400, 600]];
    const { judged } = await make({ images: tiles, reply: () => null });
    expect(judged[0]!.page.candidates.filter(({ kind, share }) => kind === "picture" && share > 0.9).map(({ image }) => image)).toEqual([1]);
  });

  it("is there as printed where a text in it is not said to be its own, which stays", async () => {
    const made = await make({ ...label([180, 290, 220, 310], [190, 300], "舊碼頭"), images: [[100, 200, 300, 400]], reply: all("diagram") });
    const { plates, report } = await cut(made);
    expect(plates.map(({ words }) => words)).toEqual([[]]);
    expect(report.map(({ code }) => code)).toEqual(["pictures-judged", "pictures-with-text"]);
    expect(made.html).toContain("<p>舊碼頭</p>");
  });

  it("has a mark of a letter or two on a drawing, though no one says it is its own", async () => {
    const { plates } = await cut(await make({ ...label([180, 290, 220, 310], [190, 300]), images: [[100, 200, 300, 400]], reply: all("diagram") }));
    expect(plates.map(({ words }) => words.length)).toEqual([1]);
  });

  it("is cut wide enough for a label that sticks out of it", async () => {
    const { plates } = await cut(await make({ ...label([285, 290, 310, 310], [287, 300]), images: [[100, 200, 300, 400]], reply: labelled("diagram", "起點") }));
    expect(plates).toHaveLength(1);
    expect(plates[0]!.words).toHaveLength(1);
    expect(plates[0]!.box.x1).toBeGreaterThan(300);
  });

  it("gives way to those within it, where the book has one of them already", async () => {
    const made = await make({ images: [LARGE], reply: () => null });
    const [first] = made.judged[0]!.page.candidates;
    const one = (id: string, [x0, y0, x1, y1]: number[], isTaken = false) => ({ ...first!, id, box: { x0: x0!, y0: y0!, x1: x1!, y1: y1! }, share: 0.1, text: "", isTaken });
    made.judged[0]!.page.candidates = [one("P1", [60, 150, 350, 560]), one("P2", [60, 150, 230, 350]), one("P3", [240, 300, 350, 480]), one("P4", [60, 360, 230, 560], true)];
    made.judged[0]!.reply = saying([{ parts: ["P1"], kind: "photo" }], ["P2", "P3", "P4"]);
    const { plates, report } = await cut(made);
    expect(plates.map(({ box: { x0, y0 } }) => [x0, y0])).toEqual([[60, 150], [240, 300]]);
    expect(report.map(({ code }) => code)).toEqual(["pictures-judged"]);
    // One of them that cannot go in is told of.
    const lacks = { ...made, judged: structuredClone(made.judged) };
    lacks.judged[0]!.page.candidates[2]!.isCut = true;
    expect(why(await cut(lacks))).toBe("PDF 第 2 頁：和已放入的圖重疊");
    // Those put back come in the order they are read, before or after what the reply chose.
    const order = { ...made, judged: structuredClone(made.judged) };
    order.judged[0]!.page.candidates = [one("P1", [60, 150, 230, 250]), one("P2", [60, 260, 230, 350]), one("P3", [60, 360, 230, 560])];
    order.judged[0]!.reply = saying([{ parts: ["P2"], kind: "photo" }], ["P1"], ["P3"]);
    order.pdf.render = paintedRender((x, y) => Array<number>(3).fill(128 + 60 * Math.sin(x / 9) + 60 * Math.cos(y / 27)));
    const back = await cut({ ...order, book: { ...order.book } });
    expect(back.plates.map(({ box: { y0 } }) => y0)).toEqual([150, 260, 360]);
    expect(back.report.find(({ code }) => code === "pictures-overruled")).toMatchObject({ level: "yellow", pages: [2] });
  });

  it("is told of where the file has no page for it", async () => {
    const made = await make({ images: [LARGE], reply: all("photo") });
    for (const one of made.judged[0]!.page.candidates) if (one.kind === "picture") one.box = { x0: 500, y0: 0, x1: 700, y1: 300 };
    expect(why(await cut(made))).toBe("PDF 第 2 頁：INDD 沒有這一頁");
  });

  it("does not come between a picture and its caption", async () => {
    const { book } = await make({ images: [LARGE], reply: () => null });
    const plate = { image: {} as never, page: 1, box: { x0: 100, y0: 200, x1: 300, y1: 400 }, isFull: false, caption: [], words: [] };
    const place = (): number => placeOf(plate, book.paragraphs.map((_, i) => [i]), book, ([index]) => index === 2, new Set());
    expect(place()).toBe(4);
    book.paragraphs.push({ ...book.paragraphs[4]! });
    book.paragraphs[4]!.isCaption = true;
    expect(place()).toBe(5);
  });

  it("is cut out without what a reply counts to it from beside the running head", async () => {
    const texts: [number, number, string][] = [[44, 300, "圖例"], [30, 240, "鐘聲集"]];
    const made = await make({ stories: { key: para("圖例") }, items: [{ page: 1, box: [40, 285, 68, 305], story: "key" }], texts, images: [[72, 200, 300, 400]], reply: labelled("diagram", "圖例") });
    made.book.leftOut.push({ reason: "running-head", text: "鐘聲集", page: "2" });
    const { plates } = await cut(made);
    expect(plates.map(({ box: { x0, x1 }, words }) => [Math.round(x0), Math.round(x1), words.length])).toEqual([[72, 300, 0]]);
  });

  it("is all of its parts where a large one stands beside the running head", async () => {
    const made = await make({ texts: [[30, 240, "鐘聲集"]], images: [[72, 330, 300, 560], [40, 100, 300, 230]], reply: ({ candidates }) => saying([{ parts: candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id), kind: "diagram" }]) });
    made.book.leftOut.push({ reason: "running-head", text: "鐘聲集", page: "2" });
    expect((await cut(made)).plates.map(({ box }) => Math.round(box.y0))).toEqual([100]);
  });

  it("is not one the book has, nor half of one that goes on over the page", () => {
    const right = { x0: 200, y0: 0, x1: 300, y1: 100 };
    const page = pageOf({ id: "P1", kind: "picture", isTaken: true }, { id: "P2", kind: "picture", box: { x0: 0, y0: 0, x1: 100, y1: 140 } }, { id: "P3", kind: "picture", box: right }, { id: "P4", kind: "picture", isCut: true, box: { x0: 0, y0: 300, x1: 100, y1: 400 } });
    const got = settle(page, saying([{ parts: ["P2"], kind: "photo" }, { parts: ["P3"], kind: "photo" }, { parts: ["P4"], kind: "photo" }], ["P1"]));
    expect(got.judged).toEqual([{ kind: "photo", parts: ["P3"], box: right, caption: [], words: [] }]);
    expect(got.refused.map(({ one, reason }) => [one.parts, reason])).toEqual([[["P2"], "taken"], [["P4"], "cut"]]);
  });

  it.each([
    ["is all of a picture over the binding where what is drawn on it up to there is named", {}, {}, "P1"],
    ["is itself where it ends before the binding", { box: { x0: 200, y0: 50, x1: 380, y1: 500 } }, {}, "P2"],
    ["is itself where it is but at the other side of the page", { box: { x0: 0, y0: 50, x1: 200, y1: 500 } }, { box: { x0: 0, y0: 0, x1: 400, y1: 600 } }, "P2"],
    ["is itself on a ground that has other words", {}, { text: "山谷\n別的字" }, "P2"],
    ["is itself where the file has it as a picture of its own", { graphics: ["own"] }, {}, "P2"],
  ])("%s", (_, drawn, ground, expected) => {
    const page = pageOf(
      { id: "P1", kind: "picture", isCut: true, cutAt: "x1", graphics: ["map"], text: "山谷", box: { x0: 40, y0: 20, x1: 400, y1: 580 }, ...ground },
      { id: "P2", kind: "picture", text: "山谷", box: { x0: 150, y0: 50, x1: 400, y1: 500 }, ...drawn },
    );
    const got = settle(page, saying([{ parts: ["P2"], kind: "diagram" }], ["P1"]));
    expect([...got.judged, ...got.refused.map(({ one }) => one)].map(({ parts }) => parts)).toEqual([[expected]]);
    expect(got.decoration).toEqual(expected === "P1" ? [] : ["P1"]);
  });

  it("is one where two that are drawn on a picture over the binding are named apart", () => {
    const page = pageOf(
      { id: "P1", kind: "picture", isCut: true, cutAt: "x1", graphics: ["map"], box: { x0: 40, y0: 20, x1: 400, y1: 580 } },
      { id: "P2", kind: "picture", box: { x0: 150, y0: 50, x1: 400, y1: 250 } }, { id: "P3", kind: "picture", box: { x0: 150, y0: 300, x1: 400, y1: 500 } },
      { id: "T1", kind: "text", text: "山谷" }, { id: "T2", kind: "text", text: "渡口" },
    );
    const { refused } = settle(page, saying([{ parts: ["P2"], kind: "table", words: ["T1"] }, { parts: ["P3"], kind: "diagram", words: ["T2"] }], ["P1"]));
    expect(refused).toMatchObject([{ one: { parts: ["P1"], words: ["T1", "T2"] }, reason: "cut" }]);
  });

  it("is not told of as left out where the book has it already", () => {
    const page = pageOf({ id: "P1", kind: "picture", isTaken: true }, { id: "P2", kind: "picture", isTaken: true, box: { x0: 200, y0: 0, x1: 300, y1: 100 } });
    expect(settle(page, { pictures: [], decoration: ["P1"], unsure: ["P2"] })).toEqual({ judged: [], decoration: [], unsure: [], refused: [] });
  });

  it("is not put in without the part the book has already", () => {
    const page = pageOf({ id: "P1", kind: "picture", isTaken: true }, { id: "P2", kind: "drawing", box: { x0: 200, y0: 0, x1: 300, y1: 100 } });
    expect(settle(page, saying([{ parts: ["P1", "P2"], kind: "diagram" }]))).toMatchObject({ judged: [], refused: [{ one: { parts: ["P2"] }, reason: "taken" }] });
  });

  it.each([["the text that goes on from the page before", 'said'], ["a running head and folio", "head"], ["numbers of its own", "chart"]])("tells %s from what is printed in it", async (_, what) => {
    const drawn = vi.fn();
    const long = "這一段由上一頁開始，一直寫到這一頁才完結，說的是山谷的往事。";
    const texts: Record<string, [number, number, string][]> = { said: [[60, 60, long.slice(16)]], head: [[180, 580, "12鐘聲集"]], chart: [[190, 300, "2025"]] };
    const made = await make({ images: [[150, 45, 300, 590]], texts: texts[what]!, reply: all("diagram"), change: (pdf) => {
      const own = pdf.renderWithout!.bind(pdf);
      pdf.renderWithout = (number, scale, how) => (drawn(how), own(number, scale, how));
    } });
    const { book } = made;
    book.paragraphs[1] = { ...book.paragraphs[1]!, inlines: [{ kind: "text", text: long, marks: {} as never }] };
    // The lines of its own page stand clear of the picture.
    made.judged[0]!.page.candidates = made.judged[0]!.page.candidates.filter(({ kind }) => kind !== "text");
    book.leftOut.push({ reason: "running-head", text: "鐘聲集", page: "2" });
    const [own] = made.judged[0]!.page.candidates;
    Object.assign(own!, { box: what === "said" ? { x0: 150, y0: 45, x1: 300, y1: 70 } : what === "head" ? { x0: 150, y0: 520, x1: 300, y1: 590 } : { x0: 150, y0: 200, x1: 300, y1: 400 } });
    drawn.mockClear();
    await cut({ ...made, book: { ...book } });
    expect(drawn.mock.calls).toEqual(what === "chart" ? [] : [["text"]]);
  });

  it("is drawn from its images alone where a title over it is printed as outlines beside live text", async () => {
    const drawn = vi.fn();
    const made = await make({ images: [LARGE], reply: all("plate") });
    made.book.paragraphs[2] = { ...made.book.paragraphs[2]!, place: null };
    // Running text without letters is none of the page's items.
    const { page } = made.judged[0]!;
    page.candidates = page.candidates.filter(({ paragraphs }) => !paragraphs.includes(2));
    made.pdf.renderWithout = (number, scale, how) => (drawn(how), made.pdf.render(number, scale));
    await cut({ ...made, book: { ...made.book } });
    expect(drawn.mock.calls).toEqual([["all-but-images"]]);
  });

  it("is drawn with its page as it is where only a line too short to be looked for has no place", async () => {
    const drawn = vi.fn();
    const made = await make({ images: [LARGE], reply: all("plate") });
    made.book.paragraphs.push({ ...made.book.paragraphs[2]!, place: null, inlines: [{ kind: "text", text: "是的。", marks: {} as never }] });
    made.pdf.renderWithout = (number, scale, how) => (drawn(how), made.pdf.render(number, scale));
    await cut({ ...made, book: { ...made.book } });
    expect(drawn.mock.calls).toEqual([["text"]]);
  });

  it("is told of where print has words of the text in one layer with it", async () => {
    const running = "霧氣沿着山谷慢慢散開，行人走過木橋，鐘聲由對岸傳來，溪水一直流向遠方的村莊。";
    const made = (isMasked: boolean, at = 45) => make({
      stories: { run: para(running) }, items: [{ page: 1, box: [200, 200, 300, 400], file: "umbrella.psd" }, { page: 1, box: [40, 190, 230, 410], story: "run" }],
      // The last of these begins outside of the picture, and is half in it.
      texts: [[at, 300, running.slice(0, 16)]], images: [[200, 200, 300, 400]], reply: () => null,
      change: (pdf) => {
        const pictures = pdf.pictures!.bind(pdf);
        pdf.pictures = async (number) => ({ ...(await pictures(number))!, ...(isMasked && { hasDrawnMask: true }) });
      },
    });
    expect(find((await made(true)).built, "picture-beside-text")).toMatchObject({ level: "yellow", pages: [2] });
    expect(find((await made(false)).built, "picture-beside-text")).toBeUndefined();
    // Text that only ends beside it is none of it.
    expect(find((await made(true, 30)).built, "picture-beside-text")).toBeUndefined();
  });

  it.each([["text", "hasDrawnText"], ["all-but-images", "hasDrawnMask"]])("is left out where drawing it without %s would show or lose something", async (_, flag) => {
    const made = await make({ images: [LARGE], reply: all("plate") });
    if (flag === "hasDrawnMask") made.book.paragraphs[2] = { ...made.book.paragraphs[2]!, place: null };
    const found = await made.pdf.pictures!(2);
    made.pdf.pictures = async () => ({ ...found, [flag]: true });
    const { plates, report } = await cut({ ...made, book: { ...made.book } });
    expect(plates).toEqual([]);
    expect(report.map(({ code }) => code)).toContain("pictures-unsure");
  });

  it("that is but some of the lettering of its page is left out with the rest, while a drawing is not", async () => {
    const made = await make({ images: [LARGE], reply: all("plate") });
    const { page } = made.judged[0]!;
    const own = page.candidates.find(({ kind }) => kind !== "text")!;
    const at = (id: string, y0: number, y1: number): Candidate => ({ ...own, id, kind: "drawing", image: 0, box: { x0: 100, x1: 300, y0, y1 } });
    page.candidates = [at("P1", 200, 220), at("P2", 250, 300)];
    const print = made.book.print.map((one) => (one.number === 2 ? { ...one, letters: "", x: [], y: [] } : one));
    const cutWith = async (named: string[], lines: number[][]): Promise<[number, string | undefined]> => {
      const reply = { pictures: named.map((id) => ({ parts: [id], kind: "logo" })), decoration: ["P1", "P2"].filter((id) => !named.includes(id)), unsure: [] };
      const plates = await cut({ ...made, judged: [{ page, reply }], book: { ...made.book, paragraphs: [], print, lettering: lines.map(([y0, y1]) => ({ number: 2, box: { x0: 100, x1: 300, y0: y0!, y1: y1! } })) } });
      return [plates.plates.length, why(plates)];
    };
    const both = [[200, 220], [250, 300]];
    expect(await cutWith(["P1"], both)).toEqual([0, "PDF 第 2 頁：同頁的字是圖形，EPUB 沒有收入，所以這個也沒有放入"]);
    expect((await cutWith(["P1", "P2"], both))[0]).toBe(2);
    expect((await cutWith(["P2"], [[200, 220]]))[0]).toBe(1);
    // A drawing with some words in it is more than the lettering beside it.
    expect((await cutWith(["P2"], [[200, 220], [280, 295]]))[0]).toBe(1);
  });

  it("of a title page drawn as shapes is all of the page", async () => {
    const made = await make({ images: [LARGE], reply: all("plate") });
    const { page } = made.judged[0]!;
    const own = page.candidates.find(({ kind }) => kind !== "text")!;
    page.candidates = [[200, 220], [250, 300], [500, 510]].map(([y0, y1], i) => ({ ...own, id: `P${i + 1}`, kind: "drawing", image: 0, box: { x0: 100, x1: 300, y0: y0!, y1: y1! } }));
    const print = made.book.print.map((one) => (one.number === 2 ? { ...one, letters: "", x: [], y: [] } : one));
    const reply = { pictures: [{ parts: ["P3"], kind: "logo" }], decoration: ["P1"], unsure: ["P2"] };
    const paragraphs = [{ ...made.book.paragraphs[0]!, page: 2, isPlaced: true }];
    const { plates, report } = await cutPlates({ ...made.book, paragraphs, print, lettering: [{ number: 2, box: { x0: 100, x1: 300, y0: 200, y1: 220 } }] }, made.pdf, await nodeImageProcessor(), [{ page, reply }], new Set([0]), 0);
    expect(plates.map(({ box: { y0, y1 } }) => [Math.round(y0), Math.round(y1)])).toEqual([[200, 510]]);
    expect(report.map(({ code }) => code)).toEqual(["pictures-judged"]);
  });

  it("named whole and by its half is no more of an image for that", async () => {
    const made = await make({ images: [LARGE], reply: all("plate") });
    const { page } = made.judged[0]!;
    const own = page.candidates.find(({ kind }) => kind !== "text")!;
    made.book.paragraphs[2] = { ...made.book.paragraphs[2]!, place: null };
    const takenWith = async (image: number): Promise<number> => {
      page.candidates = [{ ...own, id: "P1", image: 0.6, box: { ...own.box, y1: (own.box.y0 + own.box.y1) / 2 } }, { ...own, id: "P2", image }];
      const { plates } = await cut({ ...made, judged: [{ page, reply: saying([{ parts: ["P1", "P2"], kind: "photo" }]) }], book: { ...made.book } });
      return plates.length;
    };
    expect([await takenWith(0.3), await takenWith(0.9)]).toEqual([0, 1]);
  });

  it("chosen whole and by its half is taken once, the half only where the whole cannot be", async () => {
    const taken = async (isWholeBad: boolean) => {
      const made = await make({ images: [LARGE], reply: all("plate") });
      const { page } = made.judged[0]!;
      const own = page.candidates.find(({ kind }) => kind !== "text")!;
      page.candidates = [{ ...own, id: "P1", box: { ...own.box, y1: own.box.y0 + 200 } }, { ...own, id: "P2" }];
      const judged = [{ page, reply: saying([{ parts: ["P1"], kind: "photo" }, { parts: ["P2"], kind: "photo" }]) }];
      if (isWholeBad) {
        const render = made.pdf.renderWithout!.bind(made.pdf);
        let isFirst = true;
        made.pdf.renderWithout = async (...args) => {
          const raster = await render(...args);
          if (isFirst) raster.data.fill(255);
          isFirst = false;
          return raster;
        };
      }
      const { plates, report } = await cut({ ...made, judged, book: { ...made.book } });
      return [plates.map(({ box: { y0, y1 } }) => Math.round(y1 - y0)), report.find(({ code }) => code === "pictures-unsure")?.detail];
    };
    expect(await taken(false)).toEqual([[600], "PDF 第 2 頁：和已放入的圖重疊"]);
    expect(await taken(true)).toEqual([[200], "PDF 第 2 頁：在 PDF 的位置是空白"]);
  });

  it("that waited for a larger one stays before those the reply reads after it", async () => {
    const made = await make({ images: [LARGE], reply: all("plate") });
    const { page } = made.judged[0]!;
    const own = page.candidates.find(({ kind }) => kind !== "text")!;
    const at = (id: string, y0: number, y1: number): Candidate => ({ ...own, id, box: { ...own.box, y0, y1 } });
    // The rows of a table keep the larger one out.
    page.candidates = [at("P1", 0, 200), at("P2", 0, 450), at("P3", 450, 600), { ...at("T1", 250, 400), kind: "text", paragraphs: [0] }];
    const reply = saying(["P1", "P2", "P3"].map((id) => ({ parts: [id], kind: "photo" })));
    const paragraphs = made.book.paragraphs.map((para, i) => (i ? para : { ...para, table: 0 }));
    const { plates } = await cut({ ...made, judged: [{ page, reply }], book: { ...made.book, paragraphs } });
    expect(plates.map(({ box: { y0, y1 }, image }) => [Math.round(y0), Math.round(y1), image.id])).toEqual([[0, 200, "image_001"], [450, 600, "image_002"]]);
  });

  it("is offered as cut when it goes on over the page, and as no ornament for want of a file", async () => {
    const { book, pdf } = await make({ items: [0, 1, 2].map((page) => ({ page, box: [100, 200, 160, 260], file: "a.jpg" })), images: [], reply: () => null });
    const [first] = (await pageCandidates(book, pdf, 2)).candidates;
    expect(first).toMatchObject({ repeats: 3, isCut: false });
    // Files of one name that are not as large are others.
    const others = await make({ items: [0, 1, 2].map((page) => ({ page, box: [100, 200, 160, 260], file: "a.jpg", fileSize: `0~${page}` })), images: [], reply: () => null });
    expect((await pageCandidates(others.book, others.pdf, 2)).candidates[0]).toMatchObject({ repeats: 1 });
    for (const one of book.layout.graphics) Object.assign(one, { file: "", source: undefined, pages: [one.page, 2] });
    expect((await pageCandidates(book, pdf, 2)).candidates[0]).toMatchObject({ repeats: 0, isCut: true });
  });

  it("may come without captions or words", () => {
    const reply = { pictures: [{ parts: ["P1"], kind: "photo", caption: null, words: null }], decoration: [], unsure: [] };
    expect(parsePictureResponse(reply, [{ id: "P1", kind: "picture" }])!.pictures).toEqual([{ parts: ["P1"], kind: "photo", caption: [], words: [] }]);
  });

  describe("in its book", () => {
    const build = async (pages: { lines: [number, string][]; images?: number[][]; isPlain?: boolean }[], titles: number[], extra = "", isFlow = false, isOwnPage = false): Promise<{ built: IdmlBuildResult; files: string[] }> => {
      const idml = await makeIdml({
        pages: pages.length, stories: Object.fromEntries(pages.map(({ lines }, i) => [`s${i}`, (isOwnPage && i ? lines.map(([, text]) => para(text)).join("").replace("<ParagraphStyleRange ", '<ParagraphStyleRange StartParagraph="NextPage" ') : lines.map(([, text]) => para(text)).join("")) + (i ? "" : extra)])),
        // A story over three frames is running text.
        items: pages.flatMap((_, page): ItemSpec[] => (isFlow
          ? [0, 1, 2].map((k) => ({ page, story: `s${page}`, id: `f${page}${k}`, previous: k ? `f${page}${k - 1}` : "n", next: k < 2 ? `f${page}${k + 1}` : "n", box: [40, 40 + k * 175, 360, 210 + k * 175] }))
          : [{ page, story: `s${page}`, box: [40, 40, 360, 560] }])),
      });
      const pdf = fakePdf(pages.map(({ lines }) => lines.map(([y, text]) => [40, y, text])), { images: Object.fromEntries(pages.map(({ images = [], isPlain }, i) => [i + 1, images.map((own) => ({ box: own, size: [1600, 2400], isPlain }))])) });
      const book = await readIdml({ idml, pdf });
      const judged = await Promise.all(pagesToJudge(book).map(async (number) => {
        const page = await pageCandidates(book, pdf, number);
        return { page, reply: all("photo")(page) };
      }));
      const built = await buildIdmlWith({ book, pdf, meta, judged, structure: titles.map((index) => ({ index, role: "h1" })) }, await nodeImageProcessor());
      const zip = await JSZip.loadAsync(built.epub);
      const paths = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
      return { built, files: await Promise.all(paths.map((path) => zip.file(path)!.async("string"))) };
    };

    it("stands after the imprint it is printed after", async () => {
      const imprint = ["山谷的書", "作　者　甲", "出　版　某某出版社", "出版日期　二〇二五年一月", "國際書號　ISBN 978-0-00-000000-0", "版權所有　翻印必究"];
      const { files } = await build([{ lines: imprint.map((text, i) => [80 + i * 20, text]) }, { lines: [], images: [[100, 100, 300, 400]] }, { lines: [[80, "第一章"], [110, LINES[0]!]] }], [6]);
      const own = files.find((html) => html.includes("翻印必究"))!;
      expect(own).toContain('class="copyright"');
      expect(own).not.toContain("<img");
      expect(files.filter((html) => html.includes("<img"))).toHaveLength(1);
    });

    const IMPRINT: [number, string][] = ["山谷的書", "作　者　甲", "出　版　某某出版社", "出版日期　二〇二五年一月", "國際書號　ISBN 978-0-00-000000-0", "版權所有　翻印必究"].map((text, i) => [80 + i * 20, text]);
    const CHAPTER: [number, string][] = [[80, "第一章"], [110, LINES[0]!]];

    it("is none where it is plain and fills an empty page before the text or after its imprint, which is told of", async () => {
      const paper = { lines: [], images: [[0, 0, 400, 600]], isPlain: true };
      const { built, files } = await build([paper, { lines: CHAPTER }, paper, { lines: [[80, "第二章"], [110, LINES[1]!]] }, { lines: IMPRINT }, paper], [0, 2]);
      expect(files.filter((html) => html.includes("<img"))).toHaveLength(1);
      expect(find(built, "pictures-outside")?.pages).toEqual([1, 6]);
      expect(files.at(-1)).toContain("翻印必究");
      // A photograph is a picture there as elsewhere.
      const photo = await build([{ ...paper, isPlain: false }, { lines: CHAPTER }], [0]);
      expect(photo.built.counts.pictures).toBe(1);
      expect(find(photo.built, "pictures-outside")).toBeUndefined();
    });

    it("stands before an imprint that ends the book", async () => {
      const { built, files } = await build([{ lines: CHAPTER }, { lines: IMPRINT }, { lines: [], images: [[100, 100, 300, 400]] }], [0]);
      expect(files.findIndex((html) => html.includes("<img"))).toBe(files.length - 2);
      expect(files.at(-1)).toContain("翻印必究");
    });

    it.each([["set apart", false], ["of the running text", true]])("goes with the title it stands over, whatever short line %s is between", async (_, isFlow) => {
      const { files } = await build([{ lines: [[80, "第一章"], [110, LINES[0]!]] }, { lines: [[300, "木橋鎮"], [340, "第二章"], [380, LINES[1]!]], images: [[100, 80, 300, 250]] }], [0, 3], "", isFlow);
      const own = files.find((html) => html.includes("<h1") && html.includes("第二章"))!;
      expect(own).toContain("木橋鎮");
      expect(own).toContain("<img");
    });

    it("goes with the title below the words quoted over it on a page of their own", async () => {
      const { files } = await build([{ lines: [[80, "第一章"], [110, LINES[0]!]] }, { lines: [[280, LINES[2]!], [310, "他終於回家了。"], [340, "第二章"], [380, LINES[1]!]], images: [[100, 80, 300, 250]] }], [0, 4], "", true, true);
      const own = files.find((html) => html.includes("<h1") && html.includes("第二章"))!;
      expect(own).toContain("<img");
    });

    it("stays with the last line of the chapter before, under it", async () => {
      const { files } = await build([{ lines: [[80, "第一章"], [110, LINES[0]!]] }, { lines: [[300, "他終於回家了。"], [340, "第二章"], [380, LINES[1]!]], images: [[100, 80, 300, 250]] }], [0, 3], "", true);
      const own = files.find((html) => html.includes("<h1") && html.includes("第二章"))!;
      expect(own).not.toContain("他終於回家了");
    });

    it("goes with the first title of the book too", async () => {
      const { files } = await build([{ lines: [[300, "木橋鎮"], [340, "第一章"], [380, LINES[1]!]], images: [[100, 80, 300, 250]] }, { lines: [[80, "第二章"], [110, LINES[0]!]] }], [1, 3]);
      const own = files.find((html) => html.includes("<h1") && html.includes("第一章"))!;
      expect(own).toMatch(/<img.*木橋鎮/s);
      expect(files).toHaveLength(2);
    });

    it("is not told of as missing", async () => {
      const anchored = `<Rectangle Self="r"><Properties><PathGeometry><GeometryPathType><PathPointArray>${["0 0", "0 200", "200 200", "200 0"].map((at) => `<PathPointType Anchor="${at}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image><Link LinkResourceURI="file:/x/a.jpg"/></Image></Rectangle>`;
      const { built } = await build([{ lines: [[80, "第一章"], [110, LINES[0]!]], images: [[100, 200, 300, 400]] }], [0], para(anchored));
      expect(built.counts.pictures).toBe(1);
      expect(find(built, "picture-between-text")).toBeUndefined();
    });
  });
});

describe("the lines that dress the pages", () => {
  const LINE = [360, 300, 400, 300];
  const pagesWith = (count: number, of = 10): Parameters<typeof runningLines>[0] => Array.from({ length: of }, (_, i) => ({ images: [], drawings: [], rules: i < count ? [LINE, [10, 10, 90, 90]] : [] }));

  it("are thin ones in one place on many pages", () => {
    expect([...runningLines(pagesWith(5))]).toEqual([LINE.join()]);
    expect(runningLines(pagesWith(4)).size).toBe(0);
    expect(runningLines(pagesWith(5, 50)).size).toBe(0);
    // Every other page is all that one side of the spread has.
    const onLeft = (count: number): Parameters<typeof runningLines>[0] => Array.from({ length: 60 }, (_, i) => ({ images: [], drawings: [], rules: i % 2 === 0 && i < 2 * count ? [LINE] : [] }));
    expect([runningLines(onLeft(6)).size, runningLines(onLeft(5)).size]).toEqual([1, 0]);
    // One of the other side by chance takes nothing from that.
    const [first, second, ...rest] = onLeft(8);
    expect(runningLines([first!, { ...second!, rules: [LINE] }, ...rest]).size).toBe(1);
  });

  it("are the same where they are cut short, but not where they go on or stand elsewhere", () => {
    const isOne = (...rule: number[]): boolean => isRunningLine(new Set([LINE.join()]), rule);
    expect([isOne(370, 300.3, 390, 300.3), isOne(350, 300, 390, 300), isOne(370, 304, 390, 304), isOne(370, 280, 370, 320)]).toEqual([true, false, false, false]);
  });

  it("are none of the sides of a table, though one lies along them", async () => {
    const { book, pdf } = await make({ images: [[100, 200, 300, 400], [360, 300, 400, 300.4]], reply: all("photo") });
    const widthOf = async (sides: number[][]): Promise<number> => {
      pdf.pictures = () => Promise.resolve({ images: [], sizes: [], drawings: [[100, 200, 400, 400]], rules: [LINE, ...sides] });
      const { data } = await cutter({ ...book, running: new Set(["340,300,420,300"]) }, pdf, await nodeImageProcessor())(2, { x0: 0, y0: 150, x1: 400, y1: 450 });
      const { width, height } = await sharp(data!).metadata();
      return width / height;
    };
    expect(await widthOf([])).toBeLessThan(1.2);
    expect(await widthOf([[400, 300, 400, 380]])).toBeGreaterThan(1.3);
  });

  it("do not make a picture near them wider", async () => {
    const { book, pdf } = await make({ images: [[100, 200, 300, 400], [360, 300, 400, 300.4]], reply: all("photo") });
    const widthOf = async (running: Set<string>, images = [[100, 200, 300, 400]]): Promise<number> => {
      pdf.pictures = () => Promise.resolve({ images, sizes: images.map(() => [800, 800]), drawings: [], rules: [LINE] });
      const { data } = await cutter({ ...book, running }, pdf, await nodeImageProcessor())(2, { x0: 0, y0: 150, x1: 400, y1: 450 });
      const { width, height } = await sharp(data!).metadata();
      return width / height;
    };
    expect(await widthOf(new Set())).toBeCloseTo(1.5, 1);
    expect(await widthOf(new Set([LINE.join()]))).toBeCloseTo(1, 1);
    // One within an image is of it.
    expect(await widthOf(new Set([LINE.join()]), [[100, 200, 402, 400]])).toBeCloseTo(1.5, 1);
    // One that runs on past an image is of the page, though it has bare paper there.
    expect(await widthOf(new Set([LINE.join()]), [[100, 200, 300, 400], [365, 290, 395, 310]])).toBeCloseTo(1, 1);
    // At the edge of the page it can go no further, where an image may.
    expect(await widthOf(new Set([LINE.join()]), [[100, 200, 300, 400], [365, 290, 409, 310]])).toBeCloseTo(1, 1);
  });
});
