import { describe, expect, it } from "vitest";
import { LINES, make } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

const chapter = (name: string, line: string): Parameters<typeof make>[0][number] => ({ story: para(name, { style: "title", size: 20 }) + para(line), print: [[40, 80, name], [40, 110, line]] });
const structure = [0, 2].map((index) => ({ index, role: "h1" as const }));
type Frame = [said: string, size: number, box: ItemSpec["box"]];
/** A book of two chapters, and a page after them with these frames and pictures. */
const withLast = (frames: Frame[], images: number[][]): ReturnType<typeof make> =>
  make([chapter("第一章　山谷", LINES[0]), chapter("第二章　木橋", LINES[1]), { story: "", print: [] }], {
    structure,
    stories: Object.fromEntries(frames.map(([said, size], i) => [`ad${i}`, para(said, { size })])),
    items: frames.map(([, , box], i) => ({ page: 2, story: `ad${i}`, box })),
    images: { 3: images.map((box) => ({ box, size: [800, 1200] })) },
  });
const PIECES: Frame[] = [["河邊  燈", 30, [240, 80, 300, 260]], ["的", 30, [280, 140, 310, 175]]];
const NOTE: Frame = ["同一作者的前作《河邊的燈》，現已出版。", 10, [60, 400, 130, 560]];
const alts = (html: string): string[] => [...html.matchAll(/alt="([^"]*)"/g)].map(([, alt]) => alt!);

describe("an advertisement after the last chapter", () => {
  it("goes in whole where its text is over a picture, with its title put together", async () => {
    const { html, report, files } = await withLast([...PIECES, NOTE], [[0, 0, 400, 600]]);
    expect(alts(html)).toEqual(["第二章　木橋　圖 1"]);
    expect(html.replace(/<[^>]*>/g, "")).not.toContain("前作");
    expect(files.get("nav.xhtml")).not.toContain("河邊");
    expect(report.find(({ code }) => code === "advert-pages")).toMatchObject({ level: "green", pages: [3] });
    expect(report.map(({ code }) => code)).not.toContain("advert-title-pieced");
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });

  it("has a table on it within its picture alone", async () => {
    // Only its lines tell that these four are of a table.
    const cells: Frame[] = [["河邊的燈", 10, [60, 400, 160, 420]], ["九十元正", 10, [160, 400, 260, 420]], ["山上的雪", 10, [60, 420, 160, 440]], ["八十元正", 10, [160, 420, 260, 440]]];
    const line = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, 600 - y1, x1, 600 - y0];
    const rules = { 3: [...[400, 420, 440].map((y) => line(60, y, 260, y + 0.5)), ...[60, 160, 260].map((x) => line(x, 400, x + 0.5, 440))] };
    const frames = [...PIECES, NOTE, ...cells];
    const { html, report } = await make([chapter("第一章　山谷", LINES[0]), chapter("第二章　木橋", LINES[1]), { story: "", print: cells.map(([said, , [x, y]]): [number, number, string] => [x + 4, y + 14, said]) }], {
      structure, rules, images: { 3: [{ box: [0, 0, 400, 600], size: [800, 1200] }] },
      stories: Object.fromEntries(frames.map(([said, size], i) => [`ad${i}`, para(said, { size })])), items: frames.map(([, , box], i) => ({ page: 2, story: `ad${i}`, box })),
    });
    expect(report.map(({ code }) => code)).toContain("advert-pages");
    expect(html.match(/<img/g)).toHaveLength(1);
    for (const code of ["conservation-failed", "tables-pictured"]) expect(report.map((one) => one.code)).not.toContain(code);
  });

  it("stays text where it is a list with a small picture, or with none", async () => {
    const list: Frame = ["同一作者的其他作品：河邊的燈、山上的雪。", 10, [60, 400, 340, 500]];
    expect((await withLast([list], [[0, 0, 400, 600]])).html).toContain("<img");
    for (const images of [[], [[60, 60, 160, 200]]]) {
      const { html, report } = await withLast([list], images);
      expect(html).toContain("同一作者的其他作品");
      expect(report.map(({ code }) => code)).not.toContain("advert-pages");
    }
  });

  it("is no page where the last chapter goes on over a picture", async () => {
    const { report } = await make([chapter("第一章　山谷", LINES[0]), chapter("第二章　木橋", LINES[1]), { story: para(LINES[2]), print: [[40, 110, LINES[2]]] }], { structure, images: { 3: [{ box: [0, 0, 400, 600], size: [800, 1200] }] } });
    expect(report.map(({ code }) => code)).not.toContain("advert-pages");
  });

  it("is no page where its last paragraph does, with a note beside the picture", async () => {
    const last = LINES.join("");
    const { html, report } = await make([chapter("第一章　山谷", LINES[0]), { story: para("第二章　木橋", { style: "title", size: 20 }) + para(last), print: [[40, 80, "第二章　木橋"], [40, 110, last.slice(0, 30)]] }, { story: "", print: [[40, 110, last.slice(30)], [64, 414, "註"]] }], {
      structure, isThread: true, stories: { note: para("註") }, items: [{ page: 2, story: "note", box: [60, 400, 130, 420] }], images: { 3: [{ box: [0, 0, 400, 600], size: [800, 1200] }] },
    });
    expect(html).toContain(last);
    expect(report.map(({ code }) => code)).not.toContain("advert-pages");
  });
});
