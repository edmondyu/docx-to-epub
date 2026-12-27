import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { descriptionsIn, pageToDescribe, type PictureDescription } from "../../src/idml/index.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { parseDescriptionResponse } from "../../src/rules/index.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";
import { LINES, TITLE, plain } from "../helpers/make-book.js";
import JSZip from "jszip";

const ITEMS = [{ id: "P1", kind: "picture" as const }, { id: "P2", kind: "picture" as const }, { id: "T1", kind: "text" as const }];

describe("a reply that says what pictures show", () => {
  it("keeps what it says of each picture shown, once", () => {
    const descriptions = [{ id: "P2", text: "木橋" }, { id: "P2", text: "又一座橋" }, { id: "P9", text: "沒有這幅" }, { id: "T1", text: "文字" }, { id: "P1" }, null, "P1"];
    expect(parseDescriptionResponse({ descriptions }, ITEMS)).toEqual({ descriptions: [{ id: "P2", text: "木橋" }] });
    for (const wrong of [null, "x", {}, { descriptions: "木橋" }]) expect(parseDescriptionResponse(wrong, ITEMS)).toBeNull();
  });

  it("is read by the ids of the pictures, without what is of no use or said twice", () => {
    const said = (...texts: string[]) => descriptionsIn({ ids: { P1: "a", P2: "b" }, items: ITEMS as never }, { descriptions: texts.map((text, i) => ({ id: `P${i + 1}`, text })) }, "zh-TW");
    expect([...said("牧人趕着羊羣", "照片")]).toEqual([["a", "牧人趕着羊羣"]]);
    expect([...said("牧人趕着羊羣", "牧人趕着羊羣。")]).toEqual([["a", "牧人趕着羊羣"]]);
    expect([...descriptionsIn({ ids: {}, items: [] }, null)]).toEqual([]);
  });
});

describe("the pictures nothing in the book tells of", () => {
  const boxes: ItemSpec["box"][] = [[60, 200, 180, 300], [60, 320, 180, 420]];
  const setUp = async () => {
    const frame = (page: number): ItemSpec => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 2 ? `f${page + 1}` : "n", story: "s", box: [40, 60, 360, 540] });
    const idml = await makeIdml({ pages: 3, styles: TITLE, stories: { s: LINES.slice(0, 3).map((line, i) => para(`第${"一二三"[i]}章`, { style: "title", size: 20 }) + para(line)).join("") }, items: [frame(0), frame(1), frame(2), ...boxes.map((box, i): ItemSpec => ({ page: 1, box, file: `${i}.jpg`, id: `g${i}` }))] });
    const pdf = fakePdf(LINES.slice(0, 3).map((line, i) => [[40, 80, `第${"一二三"[i]}章`], plain(line)]), { images: { 2: boxes.map((box) => ({ box: [...box], size: [900, 900] })) } });
    const book = await readIdml({ idml, pdf });
    const images = await nodeImageProcessor();
    const build = async (descriptions?: Record<string, PictureDescription>) => {
      const built = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者", lang: "zh-TW" }, descriptions: new Map(Object.entries(descriptions ?? {})) }, images);
      const zip = await JSZip.loadAsync(built.epub);
      const html = (await Promise.all(Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort().map((path) => zip.file(path)!.async("string")))).join("");
      return { built, alts: [...html.matchAll(/<img[^>]*alt="([^"]*)"/g)].map(([, alt]) => alt), find: (code: string) => built.report.find((one) => one.code === code) };
    };
    return { book, pdf, images, build };
  };

  it("are given with their pages, shown to a model by numbers, and described as it says", async () => {
    const { book, pdf, images, build } = await setUp();
    const { built, alts, find } = await build();
    expect(alts).toEqual(["圖片", "圖片"]);
    expect(built.nameless).toMatchObject([{ number: 2, description: "", image: { mediaType: "image/jpeg" } }, { number: 2, description: "" }]);
    expect(find("pictures-unnamed")).toBeDefined();
    const page = (await pageToDescribe({ book, pdf, number: 2, pictures: built.nameless, images }))!;
    expect(page.ids).toEqual({ P1: built.nameless[0]!.id, P2: built.nameless[1]!.id });
    expect(page.items.map(({ id, kind }) => [id, kind])).toEqual([["P1", "picture"], ["P2", "picture"], ...page.items.slice(2).map(({ id }) => [id, "text"])]);
    expect(page.image.length).toBeGreaterThan(0);
    expect(await pageToDescribe({ book, pdf, number: 1, pictures: built.nameless, images })).toBeNull();

    const said = descriptionsIn(page, { descriptions: [{ id: "P1", text: "牧人趕着羊羣走過木橋" }] }, "zh-TW");
    const again = await build(Object.fromEntries([...said].map(([id, text]) => [id, { text }])));
    expect(again.alts).toEqual(["牧人趕着羊羣走過木橋", "圖片"]);
    expect(again.built.nameless.map(({ id, description }) => [id, description])).toEqual([[page.ids.P1, "牧人趕着羊羣走過木橋"], [page.ids.P2, ""]]);
    expect(again.find("pictures-described")).toMatchObject({ level: "yellow", pages: [2] });
    expect(again.built.counts).toEqual(built.counts);
  });

  it("are described as whoever makes the book says, which is not told of", async () => {
    const { build } = await setUp();
    const [first, second] = (await build()).built.nameless.map(({ id }) => id) as [string, string];
    const { alts, find } = await build({ [first]: { text: " 橋 ", isByUser: true }, [second]: { text: "", isByUser: true } });
    expect(alts).toEqual(["橋", "圖片"]);
    expect(find("pictures-described")).toBeUndefined();
    expect(find("pictures-unnamed")).toMatchObject({ pages: [2] });
  });
});
