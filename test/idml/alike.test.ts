import { describe, expect, it } from "vitest";
import { agreed, alikeOn, firstLike, likeJudged } from "../../src/idml/alike.js";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { pageCandidates, pagesToJudge, type PageCandidates } from "../../src/idml/candidates.js";
import { pageToJudge } from "../../src/idml/index.js";
import type { JudgedPage } from "../../src/idml/plates.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PictureJudgement } from "../../src/rules/index.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LINE = "晨霧籠罩山谷，牧人趕着羊群慢慢走過村口的老木橋，孩子圍坐在樹下聽老人說故事，黃昏時分傳來悠長的鐘聲。";
const NAMES = ["山谷", "鐘聲", "木橋", "榕樹"];

/** Four chapters, each opening on a page of its own with a picture only the PDF has; `shade` paints that of each page. */
async function make({ isOpener = true, shade = () => 120, hasPart = false }: { isOpener?: boolean; shade?: (number: number) => number; hasPart?: boolean } = {}): Promise<{ book: IdmlBook; pdf: PdfSource }> {
  const title = (i: number): string => `第${"一二三四"[i]}章　${NAMES[i]}`;
  const items = Array.from({ length: 8 }, (_, page): ItemSpec => ({ page, box: [40, 60, 360, 540], story: `s${page}` }));
  const body = (i: number): string => `${NAMES[i]}的故事。${LINE}`;
  const stories = Object.fromEntries(NAMES.flatMap((_, i) => [
    [`s${2 * i}`, para(title(i), { style: "title", size: 20 }) + (isOpener ? "" : para(body(i)))],
    [`s${2 * i + 1}`, para(`${body(i)}${LINE}`)],
  ]));
  const idml = await makeIdml({ pages: 8, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`, stories, items });
  const print = NAMES.flatMap((_, i): [number, number, string][][] => [[[40, 80, title(i)], ...(isOpener ? [] : [[40, 110, body(i)] as [number, number, string]])], [[40, 80, `${body(i)}${LINE}`]]]);
  const pdf = fakePdf(print, { images: Object.fromEntries([1, 3, 5, 7].map((number) => [number, [{ box: hasPart ? [0, 0, 400, 600] : [50, 300, 350, 500], size: [1200, 800] }]])) });
  if (hasPart) {
    const own = pdf.pictures!.bind(pdf);
    pdf.pictures = async (number) => ({ ...(await own(number)), drawings: number % 2 ? [[100, 150, 250, 250]] : [] });
  }
  const painted = async (number: number, scale: number): ReturnType<PdfSource["render"]> => {
    const [width, height] = [Math.round(400 * scale), Math.round(600 * scale)];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    // The same ground on every page, and a corner that may differ.
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.fill(x < 100 * scale && y < 340 * scale ? shade(number) : 60 + (x % 90), (y * width + x) * 4, (y * width + x) * 4 + 3);
    return { data, width, height };
  };
  pdf.render = painted;
  pdf.renderWithout = painted;
  return { book: await readIdml({ idml, pdf }), pdf };
}

const say = ({ candidates }: PageCandidates, isKept: boolean): unknown => {
  const ids = candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id);
  return { pictures: isKept ? ids.map((id) => ({ parts: [id], kind: "plate", caption: [], words: [] })) : [], decoration: isKept ? [] : ids, unsure: [] };
};

async function build({ book, pdf }: { book: IdmlBook; pdf: PdfSource }, kept: Record<number, boolean>): Promise<IdmlBuildResult> {
  const judged: JudgedPage[] = [];
  for (const [number, isKept] of Object.entries(kept)) {
    const page = await pageCandidates(book, pdf, Number(number));
    judged.push({ page, reply: say(page, isKept) });
  }
  return buildIdmlWith({ book, pdf, meta, judged, structure: book.infos.flatMap(({ index, text }) => (/^第.章/.test(text) ? [{ index, role: "h1" as const }] : [])) }, await nodeImageProcessor());
}
const find = (built: IdmlBuildResult, code: string) => built.report.find((one) => one.code === code);

describe("a picture shown on several pages", () => {
  it("is judged once, and the reply does for them all", async () => {
    const made = await make();
    expect(pagesToJudge(made.book)).toEqual([1, 3, 5, 7]);
    const asked = await Promise.all([1, 3, 5, 7].map((number) => pageToJudge({ ...made, number, images: { toSrgbJpeg: async () => ({ data: new Uint8Array() }) } as never })));
    expect(asked.map((one) => one !== null)).toEqual([true, false, false, false]);
    expect((await build(made, { 1: true })).counts).toMatchObject({ pictures: 4 });
    const none = await build(made, { 1: false });
    expect(none.counts).toMatchObject({ pictures: 0 });
    expect(find(none, "pictures-decoration")).toMatchObject({ message: expect.stringContaining("有 1 個"), detail: expect.stringContaining("PDF 第 1、3、5、7 頁：同一幅圖"), pages: [1, 3, 5, 7] });
  });

  it("is kept everywhere at the openings of chapters when one reply keeps it", async () => {
    for (const kept of [{ 1: true, 3: true, 5: false, 7: true }, { 1: false, 3: false, 5: true, 7: false }]) {
      const built = await build(await make(), kept);
      expect(built.counts).toMatchObject({ pictures: 4 });
      expect(find(built, "pictures-decoration")).toBeUndefined();
      expect(find(built, "pictures-alike")).toMatchObject({ level: "yellow", pages: [1, 3, 5, 7] });
    }
  });

  it("goes by most replies elsewhere, and stays when they are even", async () => {
    const made = await make({ isOpener: false });
    expect((await build(made, { 1: true, 3: false, 5: false, 7: false })).counts).toMatchObject({ pictures: 0 });
    expect((await build(made, { 1: true, 3: false, 5: false, 7: true })).counts).toMatchObject({ pictures: 4 });
  });

  it("has the same part of it kept on all pages", async () => {
    const made = await make({ hasPart: true });
    const page = await pageCandidates(made.book, made.pdf, 1);
    const [whole, part] = page.candidates.filter(({ kind }) => kind !== "text").sort((a, b) => b.share - a.share);
    const reply = { pictures: [{ parts: [part!.id], kind: "plate", caption: [], words: [] }], decoration: [whole!.id], unsure: [] };
    const like = await likeJudged(made.book, made.pdf, [{ page, reply }]);
    expect(like.map(({ page: { number } }) => number)).toEqual([3, 5, 7]);
    for (const one of like) expect(one.reply).toEqual(reply);
  });

  it("goes by the replies of pages that were asked about alone", async () => {
    const { pdf } = await make();
    const page = (number: number, isKept: boolean): JudgedPage => {
      const own = { number, trim: { x0: 0, y0: 0, x1: 400, y1: 600 }, candidates: [{ id: "P1", kind: "picture", box: { x0: 50, y0: 100, x1: 350, y1: 300 }, share: 0.25, repeats: 0, text: "", paragraphs: [], isTaken: false }] } as PageCandidates;
      return { page: own, reply: say(own, isKept) };
    };
    const { differing } = await agreed(pdf, [page(1, true), page(3, false), page(5, false)], [page(7, true)], () => false);
    expect(differing.map(({ isKept }) => isKept)).toEqual([false]);
  });

  it("is not described by what a reply says of a part of it", async () => {
    const { pdf } = await make();
    const box = { x0: 50, y0: 100, x1: 350, y1: 300 };
    const page = (number: number, parts: string[], description: string): JudgedPage => {
      const own = { number, trim: { x0: 0, y0: 0, x1: 400, y1: 600 }, candidates: [box, { ...box, x1: 110 }].map((one, i) => ({ id: `P${i + 1}`, kind: "picture", box: one, share: i ? 0.03 : 0.25, repeats: 0, text: "", paragraphs: [], isTaken: false })) } as unknown as PageCandidates;
      return { page: own, reply: { pictures: [{ parts, kind: "plate", description }], decoration: ["P1", "P2"].filter((id) => !parts.includes(id)), unsure: [] } };
    };
    const { judged } = await agreed(pdf, [page(1, ["P1"], "樹下的孩子和小鳥"), page(3, ["P2"], "一隻小鳥")], [], () => true);
    const said = judged.map(({ reply }) => (reply as PictureJudgement).pictures.map(({ parts, description }) => [parts, description]));
    expect(said).toEqual([[[["P1"], "樹下的孩子和小鳥"]], [[["P1"], undefined]]]);
  });

  it("is another where a part of it differs", async () => {
    const { book, pdf } = await make({ shade: (number) => number * 30 });
    expect(await firstLike(book, pdf, 3)).toBeNull();
    expect(await alikeOn(pdf, await Promise.all([1, 3, 5, 7].map((number) => pageCandidates(book, pdf, number))))).toEqual([]);
  });
});
