import { describe, expect, it } from "vitest";
import { readIdml } from "../../src/idml/read.js";
import { fakePdf, makeIdml, para, run } from "../helpers/make-idml.js";
import { FRAME, LINES, make, plain } from "../helpers/make-book.js";

const placed = (id: string, width: number, height: number, file = `${id}.png`): string =>
  `<Rectangle Self="${id}" ItemTransform="1 0 0 1 20 -20"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>${[[0, 0], [0, height], [width, height], [width, 0]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image Self="${id}i"><Link Self="${id}l" LinkResourceURI="file:/${file}"/></Image></Rectangle>`;
const noteWith = (text: string, drawn: string): string => `<Footnote>${para(`<Content>${text}</Content>${drawn}`)}</Footnote>`;
const noted = (own: string): string => para(`<Content>${LINES[1]}</Content>${own}${run("")}`);
const image = (x: number, y: number, width: number, height: number) => ({ box: [x, y, x + width, y + height], size: [600, 600] });

const NOTE = "見木橋的網頁。";
const read = (own: string, images: ReturnType<typeof image>[], ...more: string[]) =>
  make([{ story: para("山谷", { style: "title", size: 20 }) + noted(own) + more.join("") + para(LINES[2]), print: [[40, 80, "山谷"], plain(LINES[1]), plain(LINES[2], 1), [40, 480, NOTE]] }], { images: { 1: images } });
const withoutPictures = (report: { code: string }[]): string[] => report.map(({ code }) => code).filter((code) => /picture/.test(code));

describe("a picture that stands in a note", () => {
  it("comes after the words of its note, as small as in print, and is told of nowhere as missing", async () => {
    const { html, report, css } = await read(noteWith(NOTE, placed("code", 57, 57)), [image(300, 470, 57, 57)]);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toMatch(/<div class="footnote"[^>]*>.*見木橋的網頁。<\/p><p class="word-wrap-break-word note-picture"><img class="fit wide-[^"]+" src="[^"]+" alt="[^"]+"\/><\/p><\/div>/);
    expect(css).toMatch(/img\.fit\.wide-\S+ \{ width: 5\.5em/);
    expect(withoutPictures(report)).toEqual([]);
  });

  it("is left to be told of where print has nothing of its size, or more than it can be", async () => {
    for (const images of [[image(300, 440, 90, 90)], [image(300, 470, 57, 57), image(200, 470, 57, 57)]]) {
      const { html, report } = await read(noteWith(NOTE, placed("code", 57, 57)), images);
      expect(html).not.toContain("<img ");
      expect(withoutPictures(report)).toContain("pdf-only-picture");
    }
  });
});

describe("a picture that stands in the text", () => {
  it("is put before its paragraph, those of one size in the order of print", async () => {
    const own = [placed("first", 90, 60), placed("second", 90, 60)].map((one) => para(one)).join("");
    const { html, report } = await read("", [image(60, 260, 90, 60), image(60, 180, 90, 60)], own);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html.indexOf("<img ")).toBeGreaterThan(html.indexOf(LINES[1]!));
    expect(html.lastIndexOf("<img ")).toBeLessThan(html.indexOf(LINES[2]!));
    expect(withoutPictures(report)).toEqual([]);
  });
});

describe("a caption in the running text", () => {
  const styles = ["title", "caption"].map((name) => `<ParagraphStyle Self="ParagraphStyle/${name}" Name="${name}" PointSize="${name === "title" ? 20 : 8}"/>`).join("");
  const LONG = LINES.join("").repeat(4);
  const cap = (text: string): string => para(text, { style: "caption", size: 8 });
  const book = (own: string, below: number) => make([
    { story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]) + own + para(LINES[2]), print: [[40, 80, "山谷"], [40, 110, LINES[1]], [45, below, "清晨的榕樹"], [40, 540, LINES[2]]] },
    { story: para(LONG), print: [plain(LONG), [45, 415, "黃昏的木橋"]] },
    { story: para(LONG), print: [plain(LONG)] },
  ], {
    isThread: true,
    styles, stories: { c: cap("黃昏的木橋") }, items: [{ page: 1, box: [40, 300, 200, 400], file: "bridge.jpg" }, { page: 1, box: [40, 405, 200, 420], story: "c" }],
    images: { 1: [image(40, 180, 90, 60), image(40, 260, 90, 60)], 2: [image(40, 300, 160, 100)] },
  });

  it("goes in the box of its own picture, and names it alone", async () => {
    const { html, report } = await book(para(placed("first", 90, 60)) + para(placed("second", 90, 60)) + cap("清晨的榕樹"), 335);
    expect(html).toMatch(/alt="[^"]*圖 1"\/><\/p><div class="figure"><p[^>]*><img [^>]*alt="清晨的榕樹"\/><\/p><p class="caption">清晨的榕樹<\/p><\/div>/);
    expect(html).not.toContain("parted");
    expect(report.find(({ code }) => code === "captions-in-text")).toMatchObject({ level: "green", pages: [1] });
  });

  it("stays in the text, and is not lost, where the picture has words with it", async () => {
    const { html, report } = await book(para(`${placed("first", 90, 60)}<Content>${LINES[0]}</Content>`) + cap("清晨的榕樹"), 270);
    expect(html).toContain("清晨的榕樹</p>");
    expect(html).not.toContain('<p class="caption">清晨的榕樹');
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });
});

describe("pictures in the text of a PDF of spreads", () => {
  it("are each looked for on their own page", async () => {
    const page = (at: number): string => para(LINES[at]!) + para(placed(`p${at}`, 90, 60));
    const idml = await makeIdml({ pages: 4, stories: Object.fromEntries([0, 1, 2, 3].map((at) => [`s${at}`, at < 2 ? page(at) : para(LINES[at]!)])), items: [0, 1, 2, 3].map((at) => ({ page: at, box: FRAME, story: `s${at}` })) });
    const line = (at: number, x = 0): [number, number, string] => [40 + x, 110, LINES[at]!];
    const pdf = fakePdf([[line(0), line(1, 400)], [line(2), line(3, 400)]], { isSpread: true, images: { 1: [image(60, 180, 90, 60), image(460, 180, 90, 60)] } });
    expect([...(await readIdml({ idml, pdf })).pictures.values()].map(({ id, page }) => [id, page]).sort()).toEqual([["p0", 0], ["p1", 1]]);
  });
});

describe("a paragraph that is a picture alone", () => {
  it("has it from the next page, where print has it there", async () => {
    const { html, report } = await make([
      { story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]) + para(placed("next", 90, 60)) + para(LINES[2]), print: [[40, 80, "山谷"], plain(LINES[1])] },
      { story: "", print: [[40, 330, LINES[2]]] },
    ], { images: { 2: [image(60, 180, 90, 60)] } });
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(withoutPictures(report)).toEqual([]);
  });
});

describe("a scale to mark, which is as low as an ornament", () => {
  const asked = "以 0 至 10 來評分，你的位置在哪裏？";
  const scale = (id: string): string => para(LINES[id === "one" ? 1 : 2]!) + para(asked) + para(placed(id, 170, 27, "scale.pdf"));
  const printed = (y: number): [number, number, string][] => [[40, y + 20, asked]];
  const story = para("山谷", { style: "title", size: 20 }) + scale("one") + para(placed("two", 170, 27, "scale.pdf")) + para(placed("three", 170, 27, "scale.pdf"));
  const print: [number, number, string][] = [[40, 80, "山谷"], plain(LINES[1]), ...printed(110)];

  it("is a picture with a name each time, and parts no scenes", async () => {
    // Drawn from one side to the other, with room above alone.
    const { html, report, css } = await make([{ story, print }], { images: { 1: [180, 260, 340].map((y) => image(60, y, 170, 26)) } });
    expect([...html.matchAll(/<img class="fit wide-17em" src="[^"]+" alt="([^"]*)"/g)].map(([, alt]) => alt)).toEqual(["測試書　圖 1", "測試書　圖 2", "測試書　圖 3"]);
    expect(html).toContain(`<p class="with-next">${asked}</p>`);
    expect(css).toMatch(/\.with-next \{[^}]*break-after: avoid/);
    expect(html).not.toContain('class="star"');
    expect(withoutPictures(report)).toEqual([]);
  });

  it("is told of by its page where print has none of its size, and no stars stand for it", async () => {
    const { html, report } = await make([{ story, print }]);
    expect(html).not.toMatch(/class="star"|<img /);
    expect(report.find(({ code }) => code === "picture-between-text")).toMatchObject({ level: "yellow", pages: [1] });
  });
});

describe("where a picture in the text goes", () => {
  const books = (pages: string[], images: Record<number, ReturnType<typeof image>[]>, structure?: { index: number; role: "h1" }[]) =>
    make(pages.map((story, i) => ({ story, print: [...(i ? [] : [[40, 80, "山谷"] as [number, number, string]]), plain(LINES[i + 1]!)] })), { images, structure });
  const title = para("山谷", { style: "title", size: 20 });
  const alone = (id: string): string => para(placed(id, 90, 60));

  it("is each on its own page, where pages in a row have one of the size", async () => {
    const { html, order } = await books([title + para(LINES[1]) + alone("a"), para(LINES[2]) + alone("b")], { 1: [image(60, 300, 90, 60)], 2: [image(60, 300, 90, 60)] });
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(order).toBeDefined();
    expect(html.indexOf("<img ")).toBeLessThan(html.indexOf(LINES[2]!));
    expect(html.lastIndexOf("<img ")).toBeGreaterThan(html.indexOf(LINES[2]!));
  });

  it("is on one page with another of the size that stands among words", async () => {
    const { html } = await books([title + para(`<Content>${LINES[1]}</Content>${placed("a", 90, 60)}`) + alone("b"), para(LINES[2])], { 1: [image(60, 200, 90, 60), image(60, 300, 90, 60)] });
    expect(html.match(/<img /g)).toHaveLength(2);
  });

  it("is under a title that it stands in, and is not lost", async () => {
    const { html } = await books([para(`<Content>山谷</Content>${placed("a", 90, 60)}`, { style: "title", size: 20 }) + para(LINES[1])], { 1: [image(60, 300, 90, 60)] }, [{ index: 0, role: "h1" }]);
    expect(html).toMatch(/<\/h1>\s*<p class="align-[a-z]+"><img /);
  });

  it("is within the box that its paragraph is in", async () => {
    const ruled = '<ParagraphStyleRange ParagraphBorderOn="true" ParagraphBorderLeftLineWeight="2" LeftIndent="10" ';
    const words = [0, 1, 2].map((i) => para(`${i === 1 ? placed("a", 90, 60) : ""}<Content>${LINES[i + 1]}</Content>`).replace("<ParagraphStyleRange ", ruled));
    const { html } = await make([{ story: title + para(LINES[0]) + words.join(""), print: [[40, 80, "山谷"], plain(LINES[0]), ...[1, 2, 3].map((i) => plain(LINES[i]!, i))] }], { images: { 1: [image(60, 400, 90, 60)] } });
    expect(html.match(/<div class="box box-left/g)).toHaveLength(1);
    expect(/<div class="box box-left[^]*?<\/div>/.exec(html)![0]).toContain("<img ");
  });

  it("stays on the page of the line that tells where it is from", async () => {
    const source = para("——林溪").replace("<ParagraphStyleRange ", '<ParagraphStyleRange Justification="RightAlign" ');
    const { html } = await books([title + para(LINES[1]) + alone("a") + source, para(LINES[2])], { 1: [image(60, 300, 90, 60)] });
    expect(html).toMatch(/<p class="[^"]*with-next[^"]*"><img [^>]*><\/p>\s*<p class="align-right/);
  });

  it("has the size that a group around it gives it", async () => {
    const group = `<Group Self="g" ItemTransform="0.5 0 0 0.5 0 0">${placed("a", 180, 120)}</Group>`;
    const { html } = await books([title + para(`<Content>${LINES[1]}</Content>${group}`)], { 1: [image(60, 300, 90, 60)] });
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  it("leaves the other small pictures of its paragraph to be told of", async () => {
    const sign = '<Polygon Self="sign"><Properties><PathGeometry><GeometryPathType><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="0 9"/><PathPointType Anchor="9 9"/></PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>';
    const { html, report } = await books([title + para(`${placed("a", 90, 60)}<Content>${LINES[1]}</Content>${sign}`)], { 1: [image(60, 300, 90, 60)] });
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(report.map(({ code }) => code)).toContain("picture-in-text");
  });

  it("is as small as in print and has a name in a note that has nothing else", async () => {
    const { html } = await read(noteWith("", placed("code", 57, 57)), [image(300, 470, 57, 57)]);
    expect(html).toMatch(/<a href="#back_note_[^>]*>1<\/a> <img class="fit wide-[^"]+" src="[^"]+" alt="[^"]+"\/>/);
  });
});

describe("a line too short to be looked for", () => {
  it("stands on the page where print has it, after the picture it is under", async () => {
    const { html } = await make([
      { story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]), print: [[40, 80, "山谷"], plain(LINES[1])] },
      { story: para("蓖麻籽") + para(LINES[2]), print: [[40, 300, "蓖麻籽"], [40, 330, LINES[2]]] },
      { story: para(LINES[3]), print: [plain(LINES[3])] },
    ], { isThread: true, items: [{ page: 0, box: [60, 300, 300, 500], file: "a.png" }], images: { 1: [image(60, 300, 240, 200)] } });
    expect(html.indexOf("<img ")).toBeGreaterThan(html.indexOf(LINES[1]!));
    expect(html.indexOf("<img ")).toBeLessThan(html.indexOf("蓖麻籽"));
  });
});
