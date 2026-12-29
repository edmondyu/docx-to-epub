import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildIdmlWith, type IdmlBuildInput, type IdmlBuildResult } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { PAGE, fakePdf, makeIdml, para, type BookSpec, type ItemSpec } from "../helpers/make-idml.js";

const BODY = "晨霧籠罩山谷，牧人趕着羊群走過木橋，村口的老榕樹下，孩子圍坐聽故事。";
const NEXT = "黃昏時分鐘聲響起，漁船陸續回港，碼頭上的人說着今天的風浪和收成。";
type Line = [x: number, y: number, text: string];
type Shape = { box: [number, number, number, number]; size: [number, number]; isPlain?: boolean };
const drawing = (...box: Shape["box"]): Shape => ({ box, size: [1200, 1200] });

/** A PDF whose text shows as black squares, but in its pages without text; that of the pages `outlined` is there without its letters. */
function printed(pages: Line[][], images: Record<number, Shape[]>, { isSpread = false, outlined = [] as number[] } = {}): PdfSource {
  const pdf = fakePdf(pages.map((lines, i) => (outlined.includes(i + 1) ? [] : lines)), { images, isSpread });
  const bare = pdf.render.bind(pdf);
  return {
    ...pdf,
    renderWithout: (number, scale) => bare(number, scale),
    render: async (number, scale) => {
      const raster = await bare(number, scale);
      for (const [x, y, text] of pages[number - 1]!) {
        for (let i = 0; i < text.length; i += 1) {
          for (let down = Math.round((y - 7) * scale); down < y * scale; down += 1) for (let across = Math.round((x + i * 10 + 2) * scale); across < (x + i * 10 + 8) * scale; across += 1) raster.data.set([0, 0, 0, 255], (down * raster.width + across) * 4);
        }
      }
      return raster;
    },
  };
}

/** Builds a book with one title made a chapter. */
async function build(spec: BookSpec, pdf: PdfSource, title: string | Record<string, "h1" | "h2">, { options, meta = {} }: { options?: IdmlBuildInput["options"]; meta?: { title?: string; author?: string } } = {}): Promise<{ built: IdmlBuildResult; html: string[]; sizeOf: (name: string) => Promise<{ width?: number; height?: number }>; edgeOf: (name: string) => Promise<number> }> {
  const book = await readIdml({ idml: await makeIdml(spec), pdf });
  const structure = book.infos.flatMap(({ index, text }) => {
    const role = typeof title === "string" ? (text === title.trim() ? "h1" : undefined) : title[text];
    return role ? [{ index, role }] : [];
  });
  const built = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "某某人", ...meta }, structure, options }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return {
    built, html: await Promise.all(files.map((path) => zip.file(path)!.async("string"))),
    sizeOf: async (name) => sharp(await zip.file(`OEBPS/Images/${name}`)!.async("uint8array")).metadata(),
    /** The red of the pixel halfway down its left edge. */
    edgeOf: async (name) => {
      const { data, info } = await sharp(await zip.file(`OEBPS/Images/${name}`)!.async("uint8array")).raw().toBuffer({ resolveWithObject: true });
      return data[Math.floor(info.height / 2) * info.width * info.channels]!;
    },
  };
}

const styles = `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`;

/** A book whose first chapter opens on a page of its own, on which `lines` are printed, and goes on over the next. */
async function make({ title = "第一章　山谷", lines = [[150, 100, "第一章　山谷"]], images = {}, others = [], items = [], stories = {}, options, meta = {}, change, ...print }: {
  title?: string; lines?: Line[]; images?: Record<number, Shape[]>; others?: string[]; items?: ItemSpec[]; stories?: Record<string, string>; options?: IdmlBuildInput["options"]; meta?: { title?: string; author?: string }; outlined?: number[]; change?: (pdf: PdfSource) => void;
}): ReturnType<typeof build> {
  const frame = (page: number, id: string, previous: string, next: string): ItemSpec => ({ page, id, previous, next, story: "body", box: [40, 60, 360, 540] });
  const pdf = printed([lines, [[40, 80, BODY]], [[40, 80, "第二章　鐘聲"], [40, 110, NEXT]], []], images, print);
  change?.(pdf);
  return build({
    pages: 4, styles,
    stories: { body: [para(title, { style: "title", size: 20 }), ...others.map((text) => para(text)), para(BODY), para("第二章　鐘聲", { style: "title", size: 20 }), para(NEXT)].join(""), ...stories },
    items: [frame(0, "f1", "n", "f2"), frame(1, "f2", "f1", "f3"), frame(2, "f3", "f2", "f4"), frame(3, "f4", "f3", "n"), ...items],
  }, pdf, title, { options, meta });
}
const find = ({ report }: IdmlBuildResult, code: string) => report.find((one) => one.code === code);
const BELOW = { 1: [drawing(100, 200, 300, 400)] };

describe("a page that opens a chapter", () => {
  it("goes in as a picture where its title and an illustration are all it has, its title unseen", async () => {
    const { built, html, sizeOf } = await make({ images: BELOW, items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg" }] });
    expect(html[0]).toMatch(/<h1 class="displaynone">第一章\u3000山谷<\/h1>\n<div class="figure">\n<p[^>]*><img[^>]*alt="第一章\u3000山谷"\/><\/p>\n<\/div>\n<p class="nextpage">晨霧/);
    // The illustration is seen in it, and not again.
    expect(html.join("").split("<img")).toHaveLength(2);
    expect(built.contents.map(({ title }) => title)).toContain("第一章　山谷");
    expect(built.counts).toMatchObject({ pictures: 1, skipped: 0 });
    expect(find(built, "opener-pages")).toMatchObject({ level: "green", pages: [1] });
    expect(find(built, "conservation-failed")).toBeUndefined();
    // Without the paper around: from the title to the foot of the drawing.
    const { width, height } = await sizeOf(/Images\/([^"]+)"/.exec(html[0]!)![1]!);
    expect(width! / height!).toBeCloseTo(212 / 319, 1);
  });

  it("takes the number of its first section with it, which is no title of another level there", async () => {
    const names = ["山谷", "鐘聲", "渡口"];
    const stories = names.flatMap((name) => [para(name, { size: 20 }) + para("1", { style: "c" }), para(BODY) + para("2", { style: "c" }) + para(NEXT)]);
    const lines = names.flatMap((name): Line[][] => [[[150, 100, name], [200, 130, "1"]], [[40, 80, BODY], [200, 110, "2"], [40, 140, NEXT]]]);
    const pdf = printed(lines, { 1: BELOW[1], 3: BELOW[1], 5: BELOW[1] });
    const book = await readIdml({ idml: await makeIdml({
      pages: 6, styles: '<ParagraphStyle Self="ParagraphStyle/c" Name="c" Justification="CenterAlign"/>',
      stories: Object.fromEntries(stories.map((story, i) => [`s${i}`, story])),
      items: stories.map((_, page): ItemSpec => ({ page, story: `s${page}`, box: [40, 60, 360, 540] })),
    }), pdf });
    expect(book.sections.size).toBe(6);
    const built = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "某某人" } }, await nodeImageProcessor());
    expect(find(built, "opener-pages")).toMatchObject({ level: "green", pages: [1, 3, 5] });
  });

  it("takes a line or two with it into the picture", async () => {
    const { built, html } = await make({ images: BELOW, others: ["橋下的水流過去了。"], lines: [[150, 100, "第一章　山谷"], [150, 130, "橋下的水流過去了。"]] });
    // What nobody can find in the text is told of its picture.
    expect(html[0]).toContain("alt=\"第一章　山谷　橋下的水流過去了。\"");
    expect(html.join("").replace(/<[^>]*>/g, "")).not.toContain("橋下的水");
    expect(find(built, "left-out-in-picture")).toBeDefined();
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("keeps all of a page with a ground, to its edges", async () => {
    const { html, sizeOf } = await make({ images: { 1: [{ ...drawing(0, 0, PAGE.width, PAGE.height), isPlain: true }] } });
    expect(html[0]).toContain("displaynone");
    const { width, height } = await sizeOf(/Images\/([^"]+)"/.exec(html[0]!)![1]!);
    expect(width! / height!).toBeCloseTo(PAGE.width / PAGE.height, 2);
  });

  it("cuts such a page within its trim, where a crop mark may show", async () => {
    const { html, edgeOf } = await make({ images: { 1: [{ ...drawing(0, 0, PAGE.width, PAGE.height), isPlain: true }] }, change: (pdf) => {
      const render = pdf.render.bind(pdf);
      pdf.render = async (number, scale) => {
        const raster = await render(number, scale);
        for (let y = 0; y < raster.height; y += 1) for (let x = 0; x < scale; x += 1) raster.data.set([0, 0, 0, 255], (y * raster.width + x) * 4);
        return raster;
      };
    } });
    // The ground, not the black line a point wide.
    expect(await edgeOf(/Images\/([^"]+)"/.exec(html[0]!)![1]!)).toBeGreaterThan(150);
  });

  it("knows a ground that the PDF tells of as a plain box", async () => {
    const { html } = await make({ images: { 1: [{ ...drawing(0, 0, PAGE.width, PAGE.height), isPlain: true }] }, change: (pdf) => {
      const pictures = pdf.pictures!.bind(pdf);
      pdf.pictures = async (number) => {
        const found = await pictures(number);
        return { ...found, images: [], sizes: [], rules: found.images };
      };
    } });
    expect(html[0]).toContain("displaynone");
  });

  it("finds a title of one letter, printed twice in one place", async () => {
    const { html } = await make({ title: "壹", images: BELOW, lines: [[150, 100, "壹"], [150, 100, "壹"]] });
    expect(html[0]).toContain("<h1 class=\"displaynone\">壹</h1>");
    expect(html[0]).toContain("alt=\"壹\"");
  });

  it("has its title as text and its illustration beside where someone wants it so", async () => {
    const { built, html } = await make({ images: BELOW, items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg" }], options: { hasTextOpeners: true } });
    expect(html[0]).toMatch(/<h1[^>]*>第一章\u3000山谷<\/h1>.*<img/s);
    expect(html[0]).not.toContain("displaynone");
    expect(find(built, "opener-pages")).toBeUndefined();
  });

  it.each<[string, Parameters<typeof make>[0]]>([
    ["with nothing but its title", {}],
    ["with a small sign", { images: { 1: [drawing(195, 200, 205, 210)] } }],
    ["with running text", { images: BELOW, others: [NEXT.repeat(3)], lines: [[150, 100, "第一章　山谷"], [40, 420, NEXT.repeat(3).slice(0, 34)], [40, 440, NEXT.repeat(3).slice(34, 68)], [40, 460, NEXT.repeat(3).slice(68)]] }],
  ])("is text %s", async (_, spec) => {
    const { built, html } = await make(spec);
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")).toBeUndefined();
  });

  it("is text, and told of, where its title is not known to be in the picture", async () => {
    const { built, html } = await make({ images: BELOW, outlined: [1] });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁：未能在印刷頁確認標題的位置" });
  });
});

describe("a title that print has as shapes", () => {
  const names = ["一　山谷", "二　海邊的家", "三　鐘樓", "四　雪山"];
  const GRID: [number, number, number, number] = [60, 80, 340, 380];
  /** A chapter for each name, on a grid of its own over a saying, then its text. `em` is how far apart its letters are. */
  const chapters = async ({ em = 22, saying = "出發以前，誰也不知道路有多遠。", sayings = {} as Record<number, string>, top = 420, only = 4, grids = names.length, band = false } = {}): ReturnType<typeof build> => {
    const used = names.slice(0, only);
    const pdf = printed([...used.flatMap((): Line[][] => [[], [[40, 80, BODY], [40, 110, NEXT]]]), []], {});
    pdf.pictures = async (number) => {
      const at = (number - 1) / 2;
      if (!Number.isInteger(at) || !used[at]) return { images: [], drawings: [], rules: [] };
      const flat = ([x0, y0, x1, y1]: number[]): number[] => [x0!, PAGE.height - y1!, x1!, PAGE.height - y0!];
      return { images: at < grids ? [flat(GRID)] : [], drawings: [flat([190, 101, 209, 101 + em * used[at].length]), flat([62, top + 2, 300, top + 18])], rules: [] };
    };
    const paint = (raster: Awaited<ReturnType<PdfSource["render"]>>, number: number, scale: number): typeof raster => {
      if (number % 2 === 0 || !used[(number - 1) / 2]) return raster;
      const [x0, y0, x1, y1] = (number - 1) / 2 < grids ? GRID : [190, 101, 209, 180];
      for (let y = y0 * scale; y < y1 * scale; y += 1) for (let x = x0 * scale; x < x1 * scale; x += 1) if (x % (20 * scale) < 3 * scale) raster.data.set([120, 120, 120, 255], (y * raster.width + x) * 4);
      // As a gradient is, which the PDF does not tell of.
      if (band) for (let y = 540 * scale; y < 560 * scale; y += 1) for (let x = 60 * scale; x < 340 * scale; x += 1) raster.data.set([90, 90, 90, 255], (y * raster.width + x) * 4);
      return raster;
    };
    const [render, without] = [pdf.render, pdf.renderWithout!];
    pdf.render = async (number, scale) => paint(await render(number, scale), number, scale);
    pdf.renderWithout = async (number, scale, ...more) => paint(await without(number, scale, ...more), number, scale);
    return build({
      pages: used.length * 2 + 1, styles,
      stories: Object.fromEntries(used.flatMap((name, i) => [[`t${i}`, para(name, { style: "title", size: 20 })], [`s${i}`, para(sayings[i] ?? saying)], [`b${i}`, para(BODY) + para(NEXT)]])),
      items: used.flatMap((_, i): ItemSpec[] => [{ page: i * 2, story: `t${i}`, box: [189, 100, 211, 370] }, { page: i * 2, story: `s${i}`, box: [60, top, 340, top + 80] }, { page: i * 2 + 1, story: `b${i}`, box: [40, 60, 360, 540] }]),
    }, pdf, Object.fromEntries(used.map((name) => [name, "h1" as const])));
  };

  it("goes in with the pattern it is in, what is outside that staying text", async () => {
    const { built, html, sizeOf } = await chapters();
    expect(html[0]).toMatch(/<h1 class="displaynone">一　山谷<\/h1>[^]*alt="一　山谷"[^]*<p[^>]*>出發以前/);
    const { width, height } = await sizeOf(/Images\/([^"]+)"/.exec(html[0]!)![1]!);
    expect(width! / height!).toBeCloseTo(284 / 304, 1);
    expect(built.counts.openers).toBe(4);
    expect(find(built, "opener-drawn")).toMatchObject({ level: "yellow", pages: [1, 3, 5, 7] });
  });

  it("has room between the last of what is outside and the text of the next page", async () => {
    const { html } = await chapters({ sayings: { 1: "他說。\n她說。" } });
    for (const page of html.slice(0, 4)) {
      expect(page.match(/m-bottom-2em/g)).toHaveLength(1);
    }
    expect(html[0]).toMatch(/m-bottom-2em[^"]*">出發以前/);
  });

  it("stays text where its shapes are not as long as its words", async () => {
    const { built, html } = await chapters({ em: 40 });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")!.detail).toContain("未能在印刷頁確認標題的位置");
  });

  it("is not cut from its page where something else is drawn there, though the PDF does not tell of it", async () => {
    const { built, html } = await chapters({ band: true });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")).toBeDefined();
  });

  it("has more beside it only where the others of its level are kept", async () => {
    const more = "他說。她說。他們都說。海也說。";
    expect((await chapters({ sayings: { 3: more } })).built.counts.openers).toBe(4);
    expect((await chapters({ sayings: { 1: more }, only: 2 })).built.counts.openers).toBe(1);
  });

  it("is kept on all pages of its level or on none, by whether most can be", async () => {
    const { built, html } = await chapters({ grids: 3 });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")!.detail).toContain("多數不能保留整頁設計");
  });
});

/** A book of four pages with one story to each, its titles as told by `roles`. */
async function pagesOf(stories: string[], lines: Line[][], images: Record<number, Shape[]>, roles: Record<string, "h1" | "h2">, items: ItemSpec[] = []): ReturnType<typeof build> {
  return build({
    pages: 4, styles, stories: Object.fromEntries(stories.map((story, i) => [`s${i}`, story])),
    items: [...stories.map((_, i): ItemSpec => ({ page: i, story: `s${i}`, box: [40, 60, 360, 540] })), ...items],
  }, printed(lines, images), roles);
}
const big = (text: string, size = 20): string => para(text, { style: "title", size });

describe("what a designed page has beside a title of one line", () => {
  const picture = [drawing(100, 200, 300, 400)];

  it("keeps the name in sight that is on the page after its number", async () => {
    const { html } = await pagesOf([big("第一章"), big("山谷") + para(BODY), para(NEXT)], [[[150, 100, "第一章"]], [[40, 80, "山谷"], [40, 110, BODY]], [[40, 80, NEXT]]], { 1: picture }, { 第一章: "h1", 山谷: "h1" });
    expect(html.join("")).toMatch(/<h1>第一章.*山谷<\/h1>/);
    expect(html.join("").split("<img")).toHaveLength(2);
  });

  it("goes in once where it has two titles, the second in sight", async () => {
    const { html } = await pagesOf([big("山谷的早晨") + big("海邊的黃昏"), para(BODY), para(NEXT)], [[[150, 100, "山谷的早晨"], [150, 130, "海邊的黃昏"]], [[40, 80, BODY]], [[40, 80, NEXT]]], { 1: picture }, { 山谷的早晨: "h1", 海邊的黃昏: "h1" });
    expect(html.join("").split("<img")).toHaveLength(2);
    expect(html.join("")).toContain("<h1 class=\"displaynone\">山谷的早晨</h1>");
    expect(html.join("")).toContain("<h1>海邊的黃昏</h1>");
  });

  it("keeps a picture that goes on over the facing page", async () => {
    const { width: across } = PAGE;
    const run = (to: number) => build({
      pages: 4, isFacing: true, styles, stories: { name: big("山谷的早晨"), body: para(BODY) + para(NEXT) },
      items: [{ page: 0, story: "name", box: [40, 60, 360, 120] }, { page: 1, story: "body", box: [40, 420, 360, 540] }, { page: 0, box: [100, 200, to, 400], file: "a.jpg" }],
    }, printed([[[150, 100, "山谷的早晨"]], [[40, 440, BODY], [40, 470, NEXT]], [], []], { 1: [drawing(100, 200, Math.min(to, across), 400)], 2: to > across ? [drawing(0, 200, to - across, 400)] : [] }), "山谷的早晨");
    expect((await run(300)).html.join("").split("<img")).toHaveLength(2);
    const { built, html } = await run(across + 200);
    expect(html.join("")).toContain("displaynone");
    expect(html.join("").split("<img")).toHaveLength(3);
    expect(built.counts).toMatchObject({ pictures: 2, openers: 1 });
  });

  it("is text where the name is too small, however large its number", async () => {
    const { built, html } = await pagesOf([big("1", 60) + big("山谷的早晨", 9), para(BODY), para(NEXT)], [[[150, 100, "1"], [150, 130, "山谷的早晨"]], [[40, 80, BODY]], [[40, 80, NEXT]]], { 1: [{ ...drawing(0, 0, PAGE.width, PAGE.height), isPlain: true }] }, { 1: "h1", 山谷的早晨: "h1" });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")!.detail).toContain("標題太小");
  });

  it("stays whole with a second name in small letters under the first", async () => {
    const { html } = await pagesOf([big("山谷的早晨", 24) + big("Morning in the valley", 6), para(BODY), para(NEXT)], [[[150, 100, "山谷的早晨"], [150, 130, "Morning in the valley"]], [[40, 80, BODY]], [[40, 80, NEXT]]], { 1: [{ ...drawing(0, 0, PAGE.width, PAGE.height), isPlain: true }] }, { 山谷的早晨: "h1", "Morning in the valley": "h1" });
    expect(html.join("")).toContain("displaynone");
  });

  it("is text where most of its level have but their titles", async () => {
    const { built, html } = await pagesOf(["一號山谷", "二號海邊", "三號城市"].map((text) => big(text)).concat(para(BODY)), [[[150, 100, "一號山谷"]], [[150, 100, "二號海邊"]], [[150, 100, "三號城市"]], [[40, 80, BODY]]], { 1: picture }, { 一號山谷: "h1", 二號海邊: "h1", 三號城市: "h1" });
    expect(html.join("")).not.toContain("displaynone");
    expect(find(built, "opener-unsure")!.detail).toContain("多數不能保留整頁設計");
  });

  it("is where the contents lead to if its title starts no file", async () => {
    const { html } = await pagesOf([big("第一章　山谷") + para(BODY), big("山腰的小屋"), para(NEXT)], [[[40, 80, "第一章　山谷"], [40, 110, BODY]], [[150, 100, "山腰的小屋"]], [[40, 80, NEXT]]], { 2: picture }, { "第一章　山谷": "h1", 山腰的小屋: "h2" });
    expect(html[0]).toMatch(/<h2 class="displaynone">山腰的小屋<\/h2>\n<div class="figure" id="nav1">/);
  });

});

describe("a spread that opens a chapter", () => {
  const title = "第一章　山谷";
  const { width: across, height: down } = PAGE;
  /** The photograph is on the left, the title on the right. */
  const spread = (ground: Shape["box"], left: Line[] = []) => build({
    pages: 4, isFacing: true, styles,
    stories: { name: para(title, { style: "title", size: 30 }), body: para(BODY) + para(NEXT), ...(left.length && { left: para(left[0]![2]) }) },
    items: [{ page: 1, story: "name", box: [100, 80, 360, 120] }, { page: 2, story: "body", box: [40, 60, 360, 540] }, ...(left.length ? [{ page: 0, story: "left", box: [40, 60, 360, 90] as ItemSpec["box"] }] : [])],
  }, printed([[...left, [across + 150, 100, title]], [[40, 80, BODY], [40, 110, NEXT]]], { 1: [{ ...drawing(...ground), isPlain: true }, drawing(80, 100, 380, 500)] }, { isSpread: true }), title);
  const shapeOf = async ({ html, sizeOf }: Awaited<ReturnType<typeof build>>): Promise<number> => {
    const { width, height } = await sizeOf(/Images\/([^"]+)"/.exec(html.join(""))![1]!);
    return width! / height!;
  };

  it("goes in whole where both its pages are on one ground", async () => {
    const made = await spread([0, 0, 2 * across, down]);
    expect(made.html.join("")).toContain("displaynone");
    expect(await shapeOf(made)).toBeCloseTo((2 * across) / down, 2);
    expect(made.html.join("").split("<img")).toHaveLength(2);
  });

  it("goes in without the page beside where that has text", async () => {
    const made = await spread([0, 0, 2 * across, down], [[40, 80, "上一章的最後一句話在這裏"]]);
    expect(await shapeOf(made)).toBeCloseTo(across / down, 2);
    expect(made.html.join("")).toContain("上一章的最後一句話在這裏");
  });
});

describe("a title page", () => {
  const letter = '<Content>山谷來</Content><Polygon Self="letter"><Properties><PathGeometry><GeometryPathType><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="20 20"/></PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>';
  const title = "第一章　山谷";
  const front = (lines: Line[], stories: Record<string, string>, images: Shape[], meta: { title: string; author: string }) => build({
    pages: 3, styles,
    stories: { ...stories, body: [para(title, { style: "title", size: 20 }), para(BODY), para(NEXT)].join("") },
    items: [...Object.keys(stories).map((story, i): ItemSpec => ({ page: 0, story, box: [40, 60 + 40 * i, 360, 90 + 40 * i] })), { page: 1, story: "body", box: [40, 60, 360, 540] }],
  }, printed([lines, [[40, 80, title], [40, 110, BODY], [40, 140, NEXT]], []], { 1: images }), title, { meta });
  const meta = { title: "山谷來信", author: "林晚晴" };

  it("goes in as a picture where its title is drawn, of the book", async () => {
    const { built, html } = await front([[60, 500, "林晚晴著"]], { name: para("林晚晴著") }, [drawing(100, 100, 300, 400)], meta);
    expect(html[0]).toMatch(/<div class="photo">\n<p[^>]*><img[^>]*alt="山谷來信　圖 1"\/><\/p>/);
    expect(html[0]).not.toMatch(/<h\d/);
    expect(built.contents.map((one) => one.title)).toEqual([title]);
    expect(find(built, "title-pages")).toMatchObject({ level: "yellow", pages: [1] });
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("goes in whole where a letter of its title is a picture, though little is drawn there", async () => {
    const drawn = await front([[60, 80, "山谷來"], [60, 500, "林晚晴著"]], { title: para(letter), name: para("林晚晴著") }, [drawing(100, 70, 104, 74)], { ...meta, title: "山谷來信：晨霧" });
    expect(drawn.html[0]).toMatch(/<p[^>]*><img[^>]*alt="山谷來信：晨霧　圖 1"\/><\/p>/);
    expect(drawn.html[0]).not.toContain("山谷來</p>");
    const typed = await front([[60, 80, "山谷來信"], [60, 500, "林晚晴著"]], { title: para("山谷來信"), name: para("林晚晴著") }, [drawing(100, 70, 104, 74)], meta);
    expect(typed.html[0]).toContain("山谷來信</p>");
    const logo = await front([[60, 80, "山谷來信"], [60, 500, "林晚晴著"]], { title: para("山谷來信"), name: para(letter.replace("山谷來", "林晚晴著")) }, [drawing(100, 70, 104, 74)], meta);
    expect(logo.html[0]).toContain("山谷來信</p>");
    // The page of the title alone has no subtitle to lack, whatever is drawn beside it.
    const half = await front([[60, 80, "山谷來信"]], { title: para(letter.replace("山谷來", "山谷來信")) }, [drawing(100, 70, 104, 74)], { ...meta, title: "山谷來信：晨霧" });
    expect(half.html[0]).toContain("山谷來信</p>");
    expect(find(half.built, "title-page-lacks")).toBeUndefined();
    const near = await front([[60, 80, "山谷來信"]], { title: para(letter.replace("山谷來", "山谷來信")) }, [drawing(100, 70, 104, 74)], { ...meta, title: "山谷來信：山谷的信" });
    expect(near.html[0]).toContain("山谷來信</p>");
  });

  it("goes in whole where a letter of its subtitle is a picture, though the subtitle was not typed in", async () => {
    const imprint = ["書名：山谷來信──晨霧之書", "作者：林晚晴", "出版：某某出版社", "電話：2000 0000", "版次：2024 年初版", "ISBN 978-988-00-0000-1", "版權所有　翻印必究"];
    const { html } = await build({
      pages: 3, styles,
      stories: { title: para("山谷來信"), under: para(letter.replace("山谷來", "晨霧之")), name: para("林晚晴著"), body: [para(title, { style: "title", size: 20 }), para(BODY), para(NEXT)].join(""), imprint: imprint.map((line) => para(line)).join("") },
      items: [...["title", "under", "name"].map((story, i): ItemSpec => ({ page: 0, story, box: [40, 60 + 40 * i, 360, 90 + 40 * i] })), { page: 1, story: "body", box: [40, 60, 360, 540] }, { page: 2, story: "imprint", box: [40, 60, 360, 540] }],
    }, printed([[[60, 80, "山谷來信"], [60, 120, "晨霧之"], [60, 160, "林晚晴著"]], [[40, 80, title], [40, 110, BODY], [40, 140, NEXT]], imprint.map((line, i): Line => [40, 80 + 20 * i, line])], { 1: [drawing(100, 110, 104, 114)] }), title, { meta });
    expect(html[0]).toMatch(/<div class="photo">\n<p[^>]*><img/);
    expect(html[0]).not.toContain("晨霧之");
  });

  it("is known by a title on two lines without its subtitle, and by one picture of two letters", async () => {
    const parted = await front([[60, 80, "山谷"], [60, 120, "來信"]], { a: para("山谷"), b: para("來信") }, [drawing(100, 200, 300, 500)], { ...meta, title: "山谷來信：晨霧" });
    expect(parted.html[0]).toContain('alt="山谷來信：晨霧　圖 1"');
    const one = await front([[60, 80, "山谷"], [60, 500, "林晚晴著"]], { title: para(letter.replace("山谷來", "山谷")), name: para("林晚晴著") }, [drawing(100, 70, 104, 74)], meta);
    expect(one.html[0]).toContain('alt="山谷來信　圖 1"');
  });

  it("is none for a word of its title among others", async () => {
    const { html } = await front([[60, 500, "獻給山谷裡的牧人"]], { name: para("獻給山谷裡的牧人") }, [drawing(100, 100, 300, 400)], { ...meta, title: "山谷：晨霧之書" });
    expect(html.join("")).toContain("獻給山谷裡的牧人</p>");
  });

  /** Pages before the text with lettering drawn this high, or with this printed. */
  const lettered = async (pages: (number | [size: number, text: string])[], own: Partial<typeof meta> = {}): ReturnType<typeof build> => {
    const letters = (high: number): Shape[] => [100, 180, 260].map((x, i): Shape => drawing(x, 100, x + 56 + i, 100 + high - i));
    const last = pages.length;
    const typed = pages.flatMap((one, page) => (typeof one === "number" ? [] : [{ page, size: one[0], text: one[1] }]));
    const pdf = printed([...pages.map((one): [number, number, string][] => (typeof one === "number" ? [] : [[60, 80, one[1]]])), [[40, 80, title], [40, 110, BODY], [40, 140, NEXT]], []], Object.fromEntries(pages.flatMap((one, i) => (typeof one === "number" ? [[i + 1, letters(one)]] : []))));
    const known = pdf.pictures!;
    pdf.pictures = async (number) => { const found = await known(number); return { images: [], drawings: found.images, rules: [], parts: found.images.map(() => 1) }; };
    return build({
      pages: last + 2, styles,
      stories: { body: [para(title, { style: "title", size: 20 }), para(BODY), para(NEXT)].join(""), ...Object.fromEntries(typed.map(({ page, size, text }) => [`front${page}`, para(text, { size })])) },
      items: [...typed.map(({ page }) => ({ page, story: `front${page}`, box: [60, 60, 340, 540] as [number, number, number, number] })), { page: last, story: "body", box: [40, 60, 360, 540] }],
    }, pdf, title, { meta: { ...meta, ...own } });
  };

  it("is known by its lettering where all of it is drawn, but not by the small lettering of an imprint", async () => {
    const large = await lettered([33]);
    expect(large.html[0]).toContain('alt="山谷來信　圖 1"');
    expect(find(large.built, "title-pages")).toMatchObject({ level: "yellow", pages: [1] });
    expect(find((await lettered([9])).built, "title-pages")).toBeUndefined();
  });

  it("is not the cover before it, nor a drawn page where the title is set in type", async () => {
    expect(find((await lettered([60, 33])).built, "title-pages")).toMatchObject({ pages: [2] });
    const set = await lettered([33, [24, `山谷來信${"晨霧與牧人的故事".repeat(12)}`]]);
    expect(find(set.built, "title-pages")).toBeUndefined();
  });

  it("is told of where it lacks its title, though another page is kept as it", async () => {
    const { built } = await lettered([33, [12, "林晚晴著"]]);
    expect(find(built, "title-pages")).toMatchObject({ pages: [1] });
    expect(find(built, "title-page-lacks")).toMatchObject({ level: "yellow", pages: [2] });
  });

  it("is told of where print has neither the title nor the author typed in", async () => {
    const page = (own: typeof meta): ReturnType<typeof front> => front([[60, 100, "山谷來信"], [60, 500, "林晚晴著"]], { title: para("山谷來信"), name: para("林晚晴著") }, [], own);
    const wrong = await page({ title: "海邊的燈塔", author: "周遠" });
    expect(find(wrong.built, "title-page-unfound")).toMatchObject({ level: "yellow", message: "找不到書名頁：書內的文字沒有你輸入的書名「海邊的燈塔」和作者「周遠」，可能是資料填錯，也可能是圖形字，請核對" });
    for (const own of [meta, { ...meta, title: "海邊的燈塔" }, { ...meta, author: "周遠" }]) expect(find((await page(own)).built, "title-page-unfound")).toBeUndefined();
  });

  it("is told of where only the printed contents name the book and its author", async () => {
    const names = ["木橋", "漁網", "燈塔"];
    const box = [40, 60, 360, 540] as [number, number, number, number];
    const made = (top: string, isText: boolean) => build({
      pages: 4, styles,
      stories: { ...(isText && { top: para(top) }), list: [para("目錄", { size: 14 }), ...names.map((name, i) => para(`${name}　${i ? "" : "林晚晴　"}${i + 2}`))].join(""), ...Object.fromEntries(names.map((name, i) => [name, para(name, { style: "title", size: 20 }) + para([BODY, NEXT, BODY + NEXT][i]!)])) },
      items: [...(isText ? [{ page: 0, story: "top", box: [40, 20, 360, 40] as typeof box }] : []), { page: 0, story: "list", box }, ...names.map((name, i) => ({ page: i + 1, story: name, box }))],
    }, printed([
      [[40, 30, top], [40, 80, "目錄"], ...names.map((name, i): Line => [40, 110 + 30 * i, `${name}　${i ? "" : "林晚晴　"}${i + 2}`])],
      ...names.map((name, i): Line[] => [[40, 80, name], [40, 120, [BODY, NEXT, BODY + NEXT][i]!]]),
    ]), Object.fromEntries(names.map((name) => [name, "h1" as const])), { meta });
    const { built } = await made("山谷來信", false);
    expect(find(built, "contents-dropped")).toBeDefined();
    expect(find(built, "title-page-unfound")).toMatchObject({ level: "yellow" });
    // What the text says there beside its contents does name it.
    expect(find((await made("山谷來信", true)).built, "title-page-unfound")).toBeUndefined();
  });

  it("is text where it has nothing but that, and is told of where that lacks the title", async () => {
    const whole = await front([[60, 100, "山谷來信"], [60, 500, "林晚晴著"]], { title: para("山谷來信"), name: para("林晚晴著") }, [], meta);
    expect(whole.html.join("")).not.toContain("<img");
    expect(find(whole.built, "title-page-lacks")).toBeUndefined();
    const part = await front([[60, 500, "林晚晴著"]], { name: para("林晚晴著") }, [], meta);
    expect(find(part.built, "title-page-lacks")).toMatchObject({ level: "yellow" });
  });
});

describe("the title of the book over that of a part", () => {
  const PARTS = ["人間", "山河", "歸途"];
  /** Parts of a white page each, on which the master has `shown`, each letter taking the room of `wide` of the text. */
  const parted = (shown: string, { size = 30, wide = 3, y = 200, meta = "晨霧：山谷紀事", at = [80, 80, 80] } = {}): ReturnType<typeof build> => {
    const lines = PARTS.flatMap((name, i): Line[][] => [[[at[i]!, y, shown, shown.length * wide] as unknown as Line, [200, 300, name]], [[40, 80, `${i}${BODY}`]]]);
    return build({
      pages: 6, styles, masterStories: ["m"],
      stories: { m: para(shown, { size }), body: PARTS.map((_, i) => para(`${i}${BODY}`)).join(""), ...Object.fromEntries(PARTS.map((name, i) => [`t${i}`, para(name, { style: "title", size: 24 })])) },
      items: PARTS.flatMap((_, i): ItemSpec[] => [
        { page: 2 * i, story: `t${i}`, box: [190, 280, 300, 310] },
        { page: 2 * i + 1, id: `f${i}`, previous: i ? `f${i - 1}` : "n", next: i < 2 ? `f${i + 1}` : "n", story: "body", box: [40, 60, 360, 540] },
      ]),
    }, printed(lines, {}), Object.fromEntries(PARTS.map((name) => [name, "h1"])), { meta: { title: meta } });
  };

  it("is one design with it, though all is text on white paper, and is not said of each", async () => {
    const { built, html } = await parted("晨霧");
    expect(find(built, "opener-pages")).toMatchObject({ pages: [1, 3, 5] });
    expect(html.join("")).toMatch(/<h1 class="displaynone">山河<\/h1>[^]*?alt="山河"/);
  });

  it("is so near the edge of the page, with more under it, and in Latin letters too", async () => {
    for (const { built } of [await parted("晨霧", { y: 60 }), await parted("晨霧筆記", { meta: "晨霧" }), await parted("Mist", { wide: 1.5, meta: "Morning Mist" })]) {
      expect(find(built, "opener-pages")).toMatchObject({ pages: [1, 3, 5] });
    }
  });

  it("is told of where the words are not of the title", async () => {
    const { built } = await parted("鐘聲");
    expect(find(built, "opener-pages")).toBeUndefined();
    expect(find(built, "opener-unsure")).toMatchObject({ level: "yellow", pages: [1, 3, 5] });
  });

  it("is no design where it is as small as a running head, or is elsewhere on each page", async () => {
    // Set wide apart, small letters are small still.
    for (const { built } of [await parted("晨霧", { size: 9 }), await parted("晨霧", { size: 9, wide: 1 }), await parted("晨霧", { at: [80, 120, 160] })]) for (const code of ["opener-pages", "opener-unsure"]) expect(find(built, code)).toBeUndefined();
  });
});
