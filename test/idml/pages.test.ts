import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { betweenArrows, inReadingOrder, joinedByLines, printedBox, type Placed } from "../../src/idml/order.js";
import { oversetFrom } from "../../src/idml/overset.js";
import { byCaption, wayOf } from "../../src/idml/pictures.js";
import { hiddenIn, lettersOf, type PrintedPage } from "../../src/idml/print.js";
import { readIdml, type BookPara } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { ownersOf } from "../../src/idml/print.js";
import type { Graphic, StoryPara, TextFrame } from "../../src/idml/types.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import type { ReportItem } from "../../src/types.js";
import { PAGE, fakePdf, makeIdml, para, type BookSpec } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "村口的老榕樹下，孩子圍坐聽故事。", "黃昏時分，遠處傳來悠長的鐘聲。", "夜裡下起細雨，屋簷滴滴答答作響。"];
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];

async function make(spec: BookSpec, pdf: PdfSource): Promise<{ read: Awaited<ReturnType<typeof readIdml>>; texts: string[]; html: string; item: (code: string) => { level: string; detail?: string; pages?: number[]; message: string } | undefined }> {
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  const built = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  const html = (await Promise.all(files.map((path) => zip.file(path)!.async("string")))).join("\n");
  return { read, texts: read.paragraphs.map((one) => (one.isPicture ? "圖" : textOf(one).trim())).filter(Boolean), html, item: (code) => built.report.find((one) => one.code === code) };
}

/** A page with these lines on it, each from where it stands. */
function printOf(lines: [x: number, y: number, text: string][]): PrintedPage {
  const page: PrintedPage = { letters: "", x: [], y: [], before: [], number: 1, view: [0, 0, 400, 600], left: 0, top: 0 };
  for (const [x, y, text] of lines) {
    for (const letter of lettersOf(text)) {
      page.before!.push(page.letters.length);
      page.letters += letter;
      page.x.push(x);
      page.y.push(y);
    }
  }
  return page;
}

describe("frames side by side", () => {
  /** Frames from the lines in each, a line having its own height when given. */
  const order = (frames: { x: number; width: number; lines: [y: number, text: string][] }[], isVertical = false): { read: string[]; isUnsure: boolean } => {
    const print = printOf(frames.flatMap(({ x, lines }) => lines.map(([y, text]): [number, number, string] => [x, y, text])));
    let at = 0;
    const placed = frames.map(({ x, width, lines }): Placed => ({
      box: { x0: x, x1: x + width, y0: lines[0]![0] - 10, y1: lines.at(-1)![0] + 2 },
      paragraphs: lines.map(([, text]) => {
        const para = { inlines: [{ kind: "text", text }], place: { page: 0, at }, size: 10, table: null, isPlaced: true } as unknown as BookPara;
        at += lettersOf(text).length;
        return para;
      }),
    }));
    const { order: own, isUnsure } = inReadingOrder(placed, [print], isVertical);
    return { read: own.flatMap(({ paragraphs }) => paragraphs.map(textOf)), isUnsure };
  };
  const column = (x: number, y: number, texts: string[], width = 150): { x: number; width: number; lines: [number, string][] } => ({ x, width, lines: texts.map((text, i) => [y + i * 20, text]) });

  it("are read one column to its end before the next, each under its head", () => {
    const [left, right] = [["把麵粉過篩後放入大碗。", "加水慢慢搓成麵團。"], ["先把鍋燒熱再下油。", "小火煎至兩面金黃。"]];
    expect(order([column(40, 100, ["麵團"]), column(220, 100, ["煎餅"]), column(40, 130, left), column(220, 130, right)])).toEqual({ read: ["麵團", ...left, "煎餅", ...right], isUnsure: false });
  });

  it("take all the lines of their paragraphs, and not the first of each alone", () => {
    const print = printOf([[40, 80, LINES[0]!], [40, 100, LINES[1]!], [40, 120, LINES[2]!]]);
    const paragraphs = [{ inlines: [{ kind: "text", text: LINES.slice(0, 3).join("") }], place: { page: 0, at: 0 }, size: 10 }] as unknown as BookPara[];
    expect(printedBox({ box: { x0: 40, x1: 190, y0: 0, y1: 500 }, paragraphs } as Placed, [print])).toMatchObject({ y0: 70, y1: 120 });
  });

  it("are read from the top where one stands over another in a book set vertically", () => {
    // The mark shares just half its width with the title, and stands further to the right.
    expect(order([{ x: 256, width: 76, lines: [[300, "標記"]] }, { x: 136, width: 163, lines: [[170, "木橋"], [190, "漁網"]] }, { x: 131, width: 163, lines: [[53, "附錄曲目"]] }], true).read).toEqual(["附錄曲目", "木橋", "漁網", "標記"]);
  });

  it("put each label with what is on its line, and the heads of the columns in a row", () => {
    const rows = order([
      column(100, 80, ["兩人份"], 40),
      column(150, 80, ["四人份"], 40),
      column(40, 100, ["麵粉", "砂糖", "清水"], 50),
      column(100, 100, ["一杯", "兩匙", "半杯"], 40),
      column(150, 100, ["兩杯", "四匙", "一杯"], 40),
    ]);
    expect(rows).toEqual({ read: ["兩人份\u3000四人份", "麵粉\u3000一杯\u3000兩杯", "砂糖\u3000兩匙\u3000四匙", "清水\u3000半杯\u3000一杯"], isUnsure: false });
  });

  it("are told of where a list far from another may be of it or not", () => {
    const [names, numbers] = [["山谷", "鐘聲", "細雨"], ["一杯", "兩匙", "半杯"]];
    expect(order([column(40, 100, names, 50), column(240, 100, numbers, 50)])).toEqual({ read: [...names, ...numbers], isUnsure: true });
  });

  it("are read one after the other where both have lines, as a poem in two columns, and told of", () => {
    const [left, right] = [["晨霧籠罩山谷", "牧人趕着羊群", "走過那道木橋"], ["黃昏時分遠處", "傳來悠長鐘聲", "夜裡下起細雨"]];
    expect(order([column(40, 100, left, 65), column(115, 100, right, 65)])).toEqual({ read: [...left, ...right], isUnsure: true });
  });

  it("are told of where a table has a head over its labels too", () => {
    const table = [column(40, 80, ["材料"], 50), column(100, 80, ["兩人份"], 40), column(150, 80, ["四人份"], 40), column(40, 100, ["麵粉", "砂糖", "清水"], 50), column(100, 100, ["一杯", "兩匙", "半杯"], 40), column(150, 100, ["兩杯", "四匙", "一杯"], 40)];
    expect(order(table).isUnsure).toBe(true);
  });

  it("know the letters of every cell of a row for its own", () => {
    const cell = (text: string, at: number): BookPara => ({ inlines: [{ kind: "text", text }], place: { page: 0, at } }) as unknown as BookPara;
    const print = printOf([[40, 100, "麵粉"], [40, 120, "砂糖"], [100, 100, "一杯"]]);
    const row = { ...cell("麵粉\u3000一杯", 0), cells: [cell("麵粉", 0), cell("一杯", 4)] };
    expect([...ownersOf([row], [print]).get(0)!.keys()]).toEqual([0, 1, 4, 5]);
  });

  it("are left alone where the lines of one are not those of the other", () => {
    const [labels, text] = [["山谷", "鐘聲", "細雨"], [LINES[0]!, LINES[1]!]];
    expect(order([column(40, 100, labels, 50), { x: 100, width: 200, lines: [[107, text[0]!], [131, text[1]!]] }]).read).toEqual([...labels, ...text]);
  });
});

describe("frames a drawing ties together", () => {
  const words = (text: string, more: object = {}): BookPara => ({ story: "s", inlines: [{ kind: "text", text }], place: null, size: 10, table: null, ...more }) as unknown as BookPara;
  const frame = (paragraphs: BookPara[], x0: number, y0: number, x1: number, y1: number): Placed => ({ box: { x0, y0, x1, y1 }, paragraphs });

  it("stand between the arrows of a line, the steps in turn", () => {
    const print = printOf([[40, 100, LINES[0]!], [40, 200, LINES[1]!]]);
    const own = (count: number): string[] => {
      const text = [words(LINES[0]!, { place: { page: 0, at: 0 } }), words("  →    → "), words(LINES[1]!, { place: { page: 0, at: lettersOf(LINES[0]!).length } })];
      const steps = ["鐘聲", "山谷", "細雨"].slice(0, count).map((one, i) => frame([words(one, { story: one })], [150, 50, 250][i]!, 140, [200, 100, 300][i]!, 160));
      const all = [...text, ...steps.flatMap(({ paragraphs }) => paragraphs)];
      betweenArrows(all, steps, [{ story: "s", box: { x0: 40, y0: 80, x1: 360, y1: 500 } }], [print], false);
      return all.map((para) => textOf(para).trim());
    };
    expect(own(3)).toEqual([LINES[0], "山谷", "→", "鐘聲", "→", "細雨", LINES[1]]);
    // Too few to say which arrow leads where.
    expect(own(2)).toEqual([LINES[0], "→    →", LINES[1], "鐘聲", "山谷"]);
  });

  it("are one line where a line is drawn from a name to its amount, but not from a number to a title", () => {
    const joined = (size: number, y = 105, amount = "八百里"): string[] =>
      joinedByLines([frame([words("路程")], 40, 100, 80, 110), frame([words(amount, { size })], 200, 100, 240, 110)], [{ x0: 85, y0: y, x1: 195, y1: y + 1 }], false).flatMap(({ paragraphs }) => paragraphs.map(textOf));
    expect(joined(10)).toEqual(["路程\u3000八百里"]);
    expect(joined(20)).toEqual(["路程", "八百里"]);
    expect(joined(10, 130)).toEqual(["路程", "八百里"]);
    // As in a list of contents.
    expect(joined(10, 105, "12")).toEqual(["路程", "12"]);
  });
});

describe("text past the end of its last frame", () => {
  const long = (letter: string): string => letter.repeat(400);
  const own = (texts: string[], found: (number | null)[]): (StoryPara & { place: { page: number; at: number } | null })[] =>
    texts.map((text, i) => ({ inlines: [{ kind: "text", text }], size: 10, place: found[i] === null || found[i] === undefined ? null : { page: 0, at: found[i] } }) as unknown as StoryPara & { place: { page: number; at: number } | null });
  const frame = (y1: number): TextFrame => ({ story: "s", page: 0, box: { x0: 40, y0: 60, x1: 360, y1 } }) as unknown as TextFrame;

  it("begins after the last paragraph the page has", () => {
    const print = [printOf([[40, 80, LINES[0]!], [40, 100, LINES[1]!]])];
    const paragraphs = own([LINES[0]!, LINES[1]!, long("雨"), "短句"], [0, lettersOf(LINES[0]!).length]);
    expect(oversetFrom(paragraphs, [frame(110)], print, 0, false)).toBe(2);
  });

  it("is none where the frame has room for it, as it may be printed as outlines", () => {
    const print = [printOf([[40, 80, LINES[0]!]])];
    expect(oversetFrom(own([LINES[0]!, LINES[1]!], [0]), [frame(500)], print, 0, false)).toBeNull();
  });

  it("is none where nothing of the story is found, or a later frame's page is not in the PDF", () => {
    const print = [printOf([[40, 80, LINES[0]!]])];
    expect(oversetFrom(own([long("山"), long("雨")], []), [frame(110)], print, 0, false)).toBeNull();
    expect(oversetFrom(own([LINES[0]!, long("雨")], [0]), [frame(110), { ...frame(110), page: 1 }], print, 0, false)).toBeNull();
  });

  it("is none while a column beside the last letter, or of its frame, may hold it", () => {
    const print = [printOf([[40, 80, LINES[0]!]])];
    const left = { ...frame(110), box: { x0: 40, y0: 60, x1: 190, y1: 85 } };
    const right = { ...frame(110), box: { x0: 210, y0: 60, x1: 360, y1: 500 } };
    const paragraphs = own([LINES[0]!, LINES[1]!.repeat(5)], [0]);
    expect(oversetFrom(paragraphs, [left], print, 0, false)).toBe(1);
    expect(oversetFrom(paragraphs, [left, right], print, 0, false)).toBeNull();
    expect(oversetFrom(paragraphs, [{ ...left, box: { ...left.box, y0: -300 }, columns: 2 }], print, 0, false)).toBeNull();
  });

  it("begins after what there is room for, unless that is in print elsewhere", () => {
    const paragraphs = own([LINES[0]!, LINES[1]!, long("雨")], [0]);
    expect(oversetFrom(paragraphs, [frame(110)], [printOf([[40, 80, LINES[0]!]])], 0, false)).toBe(2);
    expect(oversetFrom(paragraphs, [frame(110)], [printOf([[40, 80, LINES[0]!]]), printOf([[40, 80, LINES[1]!]])], 0, false)).toBe(1);
  });

  it("is none where the rest is Latin, which takes half the room", () => {
    const print = [printOf([[40, 80, LINES[0]!]])];
    expect(oversetFrom(own([LINES[0]!, "The bells rang over the quiet valley. ".repeat(38)], [0]), [frame(390)], print, 0, false)).toBeNull();
  });

  it("does not take a short line printed right after for one of it", () => {
    const print = [printOf([[40, 80, LINES[0]!], [40, 100, "短句"]])];
    expect(oversetFrom(own([LINES[0]!, "短句", long("雨")], [0]), [frame(110)], print, 0, false)).toBe(2);
  });

  it("stays in the book where that has it nowhere else, and is told of with its page, beginning and length", async () => {
    const { texts, item } = await make(
      { pages: 1, stories: { body: [para(LINES[0]!), para(LINES[1]!), para(LINES[2]!.repeat(30))].join("") }, items: [{ page: 0, box: [40, 60, 360, 112], story: "body" }] },
      fakePdf([[[40, 80, LINES[0]!], [40, 100, LINES[1]!]]]),
    );
    expect(texts).toEqual([LINES[0], LINES[1], LINES[2]!.repeat(30)]);
    expect(item("overset-kept")).toMatchObject({ level: "yellow", pages: [1] });
    expect(item("overset-kept")!.detail).toContain(LINES[2]!.slice(0, 8));
  });
});

describe("text past the end of its frame that the book has elsewhere", () => {
  const LONG = LINES.join("") + "孩子收起了漁網，船夫提着燈籠走過橋頭，山谷重歸寧靜。";
  const left = async (text: string): Promise<ReportItem[]> => {
    const { read } = await make(
      { pages: 2, stories: { body: [para(LINES[0]!), para(text), para("雨水".repeat(200))].join(""), other: para(LONG.slice(0, 40)) + para(LONG.slice(40)) }, items: [{ page: 0, box: [40, 60, 360, 90], story: "body" }, { page: 1, box: [40, 60, 360, 540], story: "other" }] },
      fakePdf([[[40, 80, LINES[0]!]], [[40, 80, LONG.slice(0, 40)], [40, 100, LONG.slice(40)]]]),
    );
    return read.report.filter(({ code }) => code.includes("overset"));
  };

  it("is told apart from what is nowhere", async () => {
    // An earlier draft differs in a word, and is one paragraph where the book has two.
    for (const text of [LONG, LONG.replace("黃昏時分", "傍晚")]) {
      const [lost, again] = await left(text);
      expect(lost).toMatchObject({ level: "yellow", code: "overset-kept", message: expect.stringContaining("共 400 字") });
      expect(again).toMatchObject({ level: "green", code: "overset-repeated", detail: expect.stringContaining("正文在 PDF 第 2 頁"), pages: [2] });
    }
  });

  it("is told of where some of it is new", async () => {
    const [lost, again] = await left(`${LONG}燈火映着遠方的船影緩緩移動，岸上的人揮手道別，直到看不見為止。`);
    expect(lost).toMatchObject({ code: "overset-kept" });
    expect(lost!.detail).toContain(LONG.slice(0, 20));
    expect(again).toBeUndefined();
  });
});

describe("words that stand again and again", () => {
  it("are of the text within its area, and running heads beyond it", async () => {
    const pages = [0, 1, 2, 3];
    const lines = pages.map((i) => LINES[i]!);
    const { texts } = await make(
      {
        pages: 4,
        stories: { body: lines.map((line) => para(line)).join(""), ...Object.fromEntries(pages.flatMap((i) => [[`in${i}`, para("旅程資料")], [`out${i}`, para("山谷故事")]])) },
        items: pages.flatMap((page) => [
          { page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 3 ? `f${page + 1}` : "n", story: "body", box: [40, 60, 360, 540] as [number, number, number, number] },
          { page, story: `in${page}`, box: [40, 300, 120, 315] as [number, number, number, number] },
          { page, story: `out${page}`, box: [40, 20, 120, 35] as [number, number, number, number] },
        ]),
      },
      fakePdf(lines.map((line) => [[40, 30, "山谷故事"], [40, 80, line], [40, 312, "旅程資料"]])),
    );
    expect(texts.filter((text) => text === "旅程資料")).toHaveLength(4);
    expect(texts).not.toContain("山谷故事");
  });
});

describe("a running head beside a note in the margin", () => {
  it("is still one", async () => {
    const lines = LINES.map((line) => line.repeat(3));
    const pages = [0, 1, 2, 3];
    const note = LINES[0]!.repeat(3).slice(0, 48);
    const { texts } = await make(
      {
        pages: 4,
        stories: { body: lines.map((line) => para(line)).join(""), note: para(note), ...Object.fromEntries(pages.map((i) => [`head${i}`, para("山谷故事")])) },
        items: [
          ...pages.flatMap((page) => [
            { page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 3 ? `f${page + 1}` : "n", story: "body", box: [40, 100, 300, 540] as [number, number, number, number] },
            { page, story: `head${page}`, box: [200, 20, 280, 35] as [number, number, number, number] },
          ]),
          { page: 0, story: "note", box: [310, 10, 390, 95] },
        ],
      },
      fakePdf(lines.map((line, i) => [[200, 30, "山谷故事"], [40, 120, line], ...(i ? [] : [[310, 40, note] as [number, number, string]])])),
    );
    expect(texts).not.toContain("山谷故事");
    expect(texts).toContain(note);
  });
});

describe("a picture over two pages", () => {
  const wide = (captions: Record<string, string> = {}, items: BookSpec["items"] = []): BookSpec => ({
    pages: 2,
    isFacing: true,
    stories: { body: para(LINES[0]!) + para(LINES[1]!), ...captions },
    items: [
      { page: 0, id: "f0", next: "f1", story: "body", box: [40, 60, 360, 200] },
      { page: 1, id: "f1", previous: "f0", story: "body", box: [40, 60, 360, 200] },
      { page: 0, id: "wide", file: "a.jpg", box: [200, 250, 600, 450] },
      ...items,
    ],
  });
  const halves = { 1: [{ box: [200, 250, 400, 450], size: [1000, 1000] }], 2: [{ box: [0, 250, 200, 450], size: [1000, 1000] }] };

  it("is joined at the fold, without what is outside the cut", async () => {
    const print: Parameters<typeof fakePdf>[0] = [[[40, 80, LINES[0]!]], [[40, 80, LINES[1]!]]];
    const { read, item, html } = await make(wide(), fakePdf(print, { bleed: 10, images: halves }));
    expect(read.skipped).toEqual([]);
    expect([...read.pictures.values()]).toMatchObject([{ pages: [0, 1], box: { x0: 200, y0: 250, x1: 600, y1: 450 } }]);
    expect(item("picture-failed")).toBeUndefined();
    const [, width, height] = /<img[^>]*width="(\d+)"[^>]*height="(\d+)"/.exec(html) ?? [];
    if (width) expect(Number(width) / Number(height)).toBeCloseTo(2, 1);
  });

  it("is as coarse as the coarser of its halves", async () => {
    const print: Parameters<typeof fakePdf>[0] = [[[40, 80, LINES[0]!]], [[40, 80, LINES[1]!]]];
    const of = async (right: number): Promise<unknown> => (await make(wide(), fakePdf(print, { images: { ...halves, 2: [{ box: [0, 250, 200, 450], size: [right, right] }] } }))).item("picture-low-resolution");
    expect(await of(1000)).toBeUndefined();
    expect(await of(100)).toMatchObject({ level: "yellow", pages: [1] });
  });

  it("goes where its caption is", async () => {
    const print: Parameters<typeof fakePdf>[0] = [[[40, 80, LINES[0]!]], [[40, 80, LINES[1]!], [20, 465, "圖一：木橋"]]];
    const { texts } = await make(wide({ caption: para("圖一：木橋") }, [{ page: 1, story: "caption", box: [20, 455, 190, 470] }]), fakePdf(print, { images: halves }));
    expect(texts).toEqual([LINES[0], LINES[1], "圖", "圖一：木橋"]);
  });

  it("is left for someone to see where the PDF has half of it, caption or not", async () => {
    const spec = wide({ caption: para("圖一：木橋") }, [{ page: 0, story: "caption", box: [220, 400, 390, 420] }]);
    const { read } = await make(spec, fakePdf([[[40, 80, LINES[0]!], [220, 415, "圖一：木橋"]]], { images: { 1: halves[1] } }));
    expect(read.pictures.size).toBe(0);
    expect(read.skipped).toHaveLength(1);
  });

  it("is drawn without the caption printed over it, which stands after it", async () => {
    const spec = wide({ caption: para("圖一：木橋") }, [{ page: 0, story: "caption", box: [220, 400, 390, 420] }]);
    const { read, texts } = await make(spec, fakePdf([[[40, 80, LINES[0]!], [220, 415, "圖一：木橋"]], [[40, 80, LINES[1]!]]], { images: halves }));
    expect([...read.pictures.values()]).toMatchObject([{ isUnderCaption: true }]);
    expect(texts).toEqual([LINES[0], "圖", "圖一：木橋", LINES[1]]);
  });

  it("stays on its own page when no page has a caption for it", () => {
    const graphic = { id: "g", page: 0, pages: [0, 1], box: { x0: 200, y0: 250, x1: 600, y1: 450 } } as unknown as Graphic;
    const layout = { pages: [0, 1].map((i) => ({ left: i * PAGE.width, top: 0, ...PAGE })) } as unknown as Parameters<typeof byCaption>[1];
    expect(byCaption(graphic, layout, () => [])).toBe(graphic);
  });
});

describe("a caption for pictures in a row", () => {
  it("tells which way they go only when it names two sides", () => {
    expect(["左至右：木橋、老榕樹", "由右到左", "圖一：木橋", "左至左"].map(wayOf)).toEqual(["right", "left", null, null]);
  });

  it("puts them in that order over the fold, and stands after the last", async () => {
    const box = (x: number): [number, number, number, number] => [x, 250, x + 170, 400];
    const { read, texts } = await make(
      {
        pages: 2,
        isFacing: true,
        stories: { one: para(LINES[0]!), two: para(LINES[1]!), caption: para("右至左：木橋、榕樹、鐘樓") },
        items: [
          { page: 0, story: "one", box: [40, 60, 360, 200] },
          { page: 1, story: "two", box: [40, 60, 360, 200] },
          { page: 0, id: "a", file: "a.jpg", box: box(40) },
          { page: 0, id: "b", file: "b.jpg", box: box(220) },
          { page: 1, id: "c", file: "c.jpg", box: box(10) },
          { page: 1, story: "caption", box: [40, 405, 300, 420] },
        ],
      },
      fakePdf([[[40, 80, LINES[0]!]], [[40, 80, LINES[1]!], [40, 415, "右至左：木橋、榕樹、鐘樓"]]], {
        images: { 1: [40, 220].map((x) => ({ box: box(x), size: [800, 800] })), 2: [{ box: box(10), size: [800, 800] }] },
      }),
    );
    expect(read.paragraphs.flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "graphic" ? [one.id] : [])))).toEqual(["c", "b", "a"]);
    expect(texts.slice(texts.indexOf("圖"), texts.indexOf("圖") + 4)).toEqual(["圖", "圖", "圖", "右至左：木橋、榕樹、鐘樓"]);
  });
});

describe("a picture beside a row that has a caption for all", () => {
  it("stays with its own caption", async () => {
    const box = (x: number): [number, number, number, number] => [x, 250, x + 150, 400];
    const { texts } = await make(
      {
        pages: 2,
        isFacing: true,
        stories: { one: para(LINES[0]!), two: para(LINES[1]!), caption: para("左至右：木橋、榕樹"), other: para("圖三：鐘樓") },
        items: [
          { page: 0, story: "one", box: [40, 60, 360, 200] },
          { page: 1, story: "two", box: [40, 60, 360, 200] },
          { page: 0, id: "a", file: "a.jpg", box: box(40) },
          { page: 0, id: "b", file: "b.jpg", box: box(220) },
          { page: 1, id: "c", file: "c.jpg", box: box(10) },
          { page: 0, story: "caption", box: [40, 405, 300, 420] },
          { page: 1, story: "other", box: [10, 405, 160, 420] },
        ],
      },
      fakePdf([[[40, 80, LINES[0]!], [40, 415, "左至右：木橋、榕樹"]], [[40, 80, LINES[1]!], [10, 415, "圖三：鐘樓"]]], {
        images: { 1: [40, 220].map((x) => ({ box: box(x), size: [800, 800] })), 2: [{ box: box(10), size: [800, 800] }] },
      }),
    );
    expect(texts.join()).toContain("圖,圖,左至右：木橋、榕樹");
    expect(texts.slice(-2)).toEqual(["圖", "圖三：鐘樓"]);
  });
});

describe("letters under a picture", () => {
  const page = printOf([[40, 80, "山谷"], [40, 90, "鐘聲"], [300, 80, "細雨"]]);
  const image = { x0: 0, y0: 0, x1: 200, y1: 120 };
  it("are hidden where they are drawn before it and lie within it", () => {
    const isHidden = hiddenIn(page, [image], { hides: [2] });
    expect([...page.letters].filter((_, i) => isHidden(i)).join("")).toBe("山谷");
  });
  it("show where it lets them, or where that is not known", () => {
    for (const hides of [[0], undefined]) expect([...page.letters].some((_, i) => hiddenIn(page, [image], { hides })(i))).toBe(false);
  });
});

describe("a picture in place of a letter", () => {
  it("is told of with the words on either side", async () => {
    const sign = `<Rectangle Self="sign"><Properties><PathGeometry><GeometryPathType><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="0 10"/><PathPointType Anchor="10 10"/><PathPointType Anchor="10 0"/></PathPointArray></GeometryPathType></PathGeometry></Properties><Polygon Self="shape"/></Rectangle>`;
    const [before, after] = ["牧人趕着羊群走過木橋，抬頭看見", "字在山谷上空，久久不散。"];
    const { item } = await make(
      { pages: 1, stories: { body: para(LINES[1]!) + para(`<Content>${before}</Content>${sign}<Content>${after}</Content>`) }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }] },
      fakePdf([[[40, 80, LINES[1]!], [40, 110, before + after]]]),
    );
    expect(item("picture-in-text")).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁「⋯⋯群走過木橋，抬頭看見〔圖〕字在山谷上空，久久不⋯⋯」" });
  });
});

describe("a running head within a frame of the text that reaches to the foot of its page", () => {
  const LONG = `${LINES.join("")}孩子收起了漁網，船夫提着燈籠走過橋頭。`;
  type At = [number, number, number, number];
  const [TOP, FOOT]: At[] = [[40, 60, 360, 480], [200, 520, 360, 535]];
  const said = (own: string) => make({
    pages: 5,
    stories: { body: LINES.slice(0, 4).map((line) => para(line)).join(""), more: para(LONG), ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`h${i}`, para(i === 4 ? own : "山谷故事", { size: 7 })])) },
    items: [
      ...[0, 1, 2, 3].map((page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 3 ? `f${page + 1}` : "n", story: "body", box: TOP })),
      { page: 4, story: "more", box: [40, 200, 360, 540] as At },
      ...[0, 1, 2, 3, 4].map((page) => ({ page, story: `h${page}`, box: FOOT })),
    ],
  }, fakePdf([0, 1, 2, 3, 4].map((i) => [[40, 80 + (i === 4 ? 140 : 0), i === 4 ? LONG : LINES[i]!], [200, 530, i === 4 ? own : "山谷故事"]])));

  it("is one where it says what the others there do, and else is of the text", async () => {
    expect((await said("山谷故事")).texts).not.toContain("山谷故事");
    expect((await said("資料來源")).texts).toContain("資料來源");
  });
});

describe("a running head with a number typed by hand", () => {
  const LEVEL: [number, number, number, number] = [40, 20, 200, 32];
  const made = (heads: string[], box = LEVEL) => make({
    pages: heads.length,
    stories: { body: para("山谷故事", { size: 16 }) + heads.map((_, i) => para(LINES[i]!)).join(""), ...Object.fromEntries(heads.map((head, i) => [`h${i}`, para(head, { size: 7 })])) },
    items: heads.flatMap((_, page) => [{ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < heads.length - 1 ? `f${page + 1}` : "n", story: "body", box: [40, 60, 360, 540] as typeof LEVEL }, { page, story: `h${page}`, box }]),
  }, fakePdf(heads.map((head, i) => [[40, box[1] + 10, head], ...(i ? [] : [[40, 70, "山谷故事"] as [number, number, string]]), [40, 110, LINES[i]!]])));

  it("is one though the number is not the name of its page, and has zeros before it", async () => {
    const heads = ["007　山谷故事", "山谷故事　008", "009　山谷故事", "010　後記"];
    const { texts, item } = await made(heads);
    expect(texts).toEqual(["山谷故事", ...LINES.slice(0, 4)]);
    for (const head of heads) expect(item("left-out-running-head")?.detail).toContain(head.replace("　", " "));
  });

  it.each([
    ["do not go up with the pages", ["7　山谷故事", "7　山谷故事", "12　山谷故事", "30　山谷故事"]],
    ["are of what no title says", ["圖　7", "圖　8", "圖　9", "圖　10"]],
  ])("is none where the numbers %s", async (_, heads) => {
    expect((await made(heads)).texts).toEqual(expect.arrayContaining(heads));
  });
});

describe("a running head said but once", () => {
  const LEVEL: [number, number, number, number] = [40, 20, 200, 32];
  const title = para("後記：山谷仍在", { size: 16 });
  const book = (story: string, box: typeof LEVEL, size = 7): BookSpec => ({
    pages: 4,
    stories: { body: LINES.slice(0, 3).map((line) => para(line)).join("") + title + para(LINES[3]!), own: para(story, { size }), ...Object.fromEntries([0, 1, 2].map((i) => [`h${i}`, para("山谷故事", { size: 7 })])) },
    items: [
      ...[0, 1, 2, 3].map((page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 3 ? `f${page + 1}` : "n", story: "body", box: [40, 60, 360, 540] as typeof LEVEL })),
      ...[0, 1, 2].map((page) => ({ page, story: `h${page}`, box: LEVEL })),
      { page: 3, story: "own", box },
    ],
  });
  const print = (story: string, y: number): Parameters<typeof fakePdf>[0] => [...[0, 1, 2].map((i) => [[40, 30, "山谷故事"], [40, 80, LINES[i]!]] as [number, number, string][]), [[40, y, story], [40, 80, "後記：山谷仍在"], [40, 120, LINES[3]!]]];

  it("is one where it is how a title begins, level with those of other pages", async () => {
    const { texts, item } = await make(book("後記", LEVEL), fakePdf(print("後記", 30)));
    expect(texts).not.toContain("後記");
    expect(texts).toContain("後記：山谷仍在");
    expect(item("left-out-running-head")?.detail).toContain("後記");
    expect(item("margin-notes")).toBeUndefined();
  });

  it.each(["後記　4", "4　後記"])("is one with the number of its page typed beside it, as %s", async (story) => {
    const { texts } = await make(book(story, LEVEL), fakePdf(print(story, 30)));
    expect(texts).not.toContain(story);
    expect(texts).toContain("後記：山谷仍在");
  });

  it("is none where the number beside it is not that of its page", async () => {
    expect((await make(book("後記　9", LEVEL), fakePdf(print("後記　9", 30)))).texts).toContain("後記　9");
  });

  it("is one where it has the number of the chapter before the title", async () => {
    const pages = print("三、後記：山谷仍在", 30);
    expect((await make(book("三、後記：山谷仍在", LEVEL), fakePdf(pages))).texts).not.toContain("三、後記：山谷仍在");
  });

  it("is one where it is in the frame of the others, though the title it says has one letter", async () => {
    const spec = book("序", LEVEL);
    spec.stories!.body = spec.stories!.body!.replace("後記：山谷仍在", "序");
    const { texts, item } = await make(spec, fakePdf([...print("序", 30).slice(0, 3), [[40, 30, "序"], [40, 80, "序"], [40, 110, LINES[3]!]]]));
    expect(texts.filter((text) => text === "序")).toHaveLength(1);
    expect(item("left-out-running-head")?.detail).toContain("序");
  });

  it("is one where it has the number of an appendix before the title", async () => {
    const spec = book("附錄二：山谷索引", LEVEL);
    spec.stories!.body = spec.stories!.body!.replace("後記：山谷仍在", "山谷索引");
    const pages = print("附錄二：山谷索引", 30);
    pages[3]![1] = [40, 80, "山谷索引"];
    const { texts, item } = await make(spec, fakePdf(pages));
    expect(texts).not.toContain("附錄二：山谷索引");
    expect(texts).toContain("山谷索引");
    expect(item("left-out-running-head")?.detail).toContain("附錄二");
  });

  it.each([
    ["says something else", "舊橋", LEVEL, 30, 7],
    ["is not level with them", "後記", [40, 34, 200, 48], 44, 7],
    ["is of another size", "後記", LEVEL, 30, 9],
  ] as const)("stays where it %s", async (_, story, box, y, size) => {
    const { texts } = await make(book(story, [...box] as typeof LEVEL, size), fakePdf(print(story, y)));
    expect(texts).toContain(story);
  });
});
