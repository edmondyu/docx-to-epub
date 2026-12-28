import { describe, expect, it } from "vitest";
import { PictureNames, finishPictures } from "../../src/idml/figures.js";

const image = (n: number): string => `<p class="align-center"><img class="fit" src="../Images/image_00${n}.jpg" alt=""/></p>`;
const caption = (text: string): string => `<p class="caption">${text}</p>`;
const figure = (...parts: string[]): string[] => ['<div class="figure">', ...parts, "</div>"];
const alts = (parts: string[], { names = new PictureNames("山谷來信"), subnav = [] as { id: string; title: string; level: number }[] } = {}): string[] => {
  finishPictures({ parts, subnav }, new Map(), names);
  return [...parts.join("").matchAll(/ alt="([^"]*)"/g)].map(([, alt]) => alt!);
};

describe("a picture with a caption", () => {
  it("is described as that says, all its lines on one, without the numbers of notes", () => {
    const note = '<sup><small><a epub:type="noteref" class="noteref" href="#note_3" id="a">3</a></small></sup>';
    expect(alts(figure(image(1), caption(`圖 1　<b>木橋</b>${note}<br/>“A bridge” &amp; more`), caption("來源：林溪")))).toEqual(["圖 1　木橋 “A bridge” &amp; more 來源：林溪"]);
  });

  it("shares it with the others in its box, but for one with a number or a place for each", () => {
    expect(alts(figure(image(1), image(2), caption("木橋"), caption("林溪攝")))).toEqual(["木橋 林溪攝", "木橋 林溪攝"]);
    expect(alts(figure(image(1), image(2), caption("圖 1　木橋"), caption("林溪攝"), caption("圖 2　榕樹")))).toEqual(["圖 1　木橋 林溪攝", "圖 2　榕樹"]);
    expect(alts(figure(image(1), image(2), image(3), caption("上｜木橋"), caption("下｜榕樹")))).toEqual(Array(3).fill("上｜木橋 下｜榕樹"));
    // A credit is no place.
    expect(alts(figure(image(1), image(2), caption("圖 1　木橋和榕樹"), caption("攝影｜林溪")))).toEqual(Array(2).fill("圖 1　木橋和榕樹 攝影｜林溪"));
    for (const sign of ["图", "図", "照片"]) expect(alts(figure(image(1), image(2), caption(`${sign} 1　木桥`), caption(`${sign} 2　榕树`)))).toEqual([`${sign} 1　木桥`, `${sign} 2　榕树`]);
  });
});

describe("a picture with no caption", () => {
  it("is known by its file, and one with a caption is not", () => {
    const names = new PictureNames("山谷來信");
    alts([...figure(image(1), caption("木橋")), image(2)], { names });
    expect([...names.unnamed]).toEqual(["Images/image_002.jpg"]);
  });
});

describe("a line with a number right over a picture", () => {
  const table = '<p class="align-center"><img data-table="1" class="fit table-picture" src="../Images/image_001.jpg" alt="表格：甲、乙"/></p>';

  it("is its caption, and stays on its page", () => {
    for (const [line, picture] of [["圖 1：木橋，來源：林溪", image(1)], ["表 1：堂數", table]] as const) {
      const parts = [`<p class="indent-0">${line}</p>`, picture];
      expect(alts(parts)).toEqual([line]);
      expect(parts[0]).toBe(`<p class="indent-0 with-next">${line}</p>`);
    }
  });

  it("is not where it is a sentence, or may be that of the picture above it", () => {
    for (const line of ["圖 1指出木橋的長度", "圖 1：木橋很長。", "木橋"]) expect(alts([`<p>${line}</p>`, image(1)])).toEqual(["山谷來信　圖 1"]);
    expect(alts([image(1), "<p>圖 1：木橋</p>", image(2)])).toEqual(["山谷來信　圖 1", "山谷來信　圖 2"]);
  });
});

describe("a picture without a caption", () => {
  it("is called by the last title in the contents, and counted there among those without one", () => {
    const names = new PictureNames("山谷來信");
    expect(alts([image(1)], { names })).toEqual(["山谷來信　圖 1"]);
    names.under("第一章　木橋");
    const parts = [image(2), "<h1>第一章　木橋</h1>", ...figure(image(3), caption("鐘聲")), image(4), '<h2 id="nav1">一、清晨</h2>', image(5)];
    expect(alts(parts, { names, subnav: [{ id: "nav1", title: "一、清晨", level: 2 }] })).toEqual(["第一章　木橋　圖 1", "鐘聲", "第一章　木橋　圖 2", "一、清晨　圖 1"]);
    // A chapter goes on over the page.
    expect(alts([image(6)], { names })).toEqual(["一、清晨　圖 2"]);
  });

  it("is so in the language of the book", () => {
    expect(alts([image(1)], { names: new PictureNames("The Valley", "en") })).toEqual(["The Valley Image 1"]);
    expect(alts([image(1)], { names: new PictureNames("山谷来信", "zh-CN") })).toEqual(["山谷来信　图 1"]);
  });
});

describe("a table set as a picture", () => {
  const table = '<p class="align-center"><img data-table="1" class="fit table-picture" src="../Images/image_001.jpg" alt="表格：甲、乙"/></p>';

  it("is described by its caption, with where it is from, or by a title with a number right beside it", () => {
    expect(alts(figure(caption("表 1　堂數"), table, caption("資料來源：林溪")))).toEqual(["表 1　堂數 資料來源：林溪"]);
    expect(alts(["<p>表 1　堂數</p>", table])).toEqual(["表 1　堂數"]);
    // The next page of a table has none, rather than that of the next table.
    expect(alts(["<p>表 1　堂數</p>", table, table, "<p>表 2　人數</p>", table])).toEqual(["表 1　堂數", "表格：甲、乙", "表 2　人數"]);
  });

  it("is else described by its words, as beside a sentence that leads to it, a title of the text or a source alone", () => {
    for (const parts of [["<p>各班的堂數見下表：</p>", table], ["<h2>表 1　堂數</h2>", table], figure(table, caption("資料來源：林溪")), figure(table, caption("註：括號內為百分比"))]) expect(alts(parts)).toEqual(["表格：甲、乙"]);
  });
});
