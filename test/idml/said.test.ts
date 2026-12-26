import { describe, expect, it } from "vitest";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { saidInPicture, saidInRows } from "../../src/idml/said.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

const BODY = "黃昏時分，遠處傳來悠長的鐘聲，牧人趕着羊群走過木橋。";

interface Frame { box: ItemSpec["box"]; lines: string[]; isUpright?: boolean; story?: string; attributes?: string }

/** What is said of a picture whose words are in `frames`, each line of theirs a paragraph; those that name a story share it. */
async function said(frames: Frame[], { isJoined = false } = {}): Promise<string> {
  const stories: Record<string, string> = { body: para(BODY) };
  const items: ItemSpec[] = [{ page: 0, box: [40, 20, 390, 60], story: "body" }];
  const printed: [number, number, string][] = [[40, 40, BODY]];
  frames.forEach(({ box, lines, isUpright, story = `s${items.length}`, attributes }, i) => {
    stories[story] = (stories[story] ?? "") + (isJoined ? para(lines.join("\u2028"), { attributes }) : lines.map((line) => para(line, { attributes })).join(""));
    const chain = (at: number): string => (frames[at]?.story === story ? `f${at}` : "n");
    items.push({ page: 0, box, story, id: `f${i}`, next: chain(i + 1), previous: chain(i - 1) });
    lines.forEach((line, row) => [...line].forEach((letter, at) => printed.push(isUpright ? [box[2] - 12 - row * 14, box[1] + 10 + at * 10, letter] : [box[0] + 2 + at * 10, box[1] + 10 + row * 14, letter])));
  });
  const book: IdmlBook = await readIdml({ idml: await makeIdml({ pages: 1, stories, items }), pdf: fakePdf([printed]) });
  return saidInPicture(book, book.paragraphs.filter(({ story }) => story !== "body"));
}

describe("the words of a picture", () => {
  it("are read frame by frame, the lines of one together, and row by row", async () => {
    const frames: Frame[] = [
      { box: [200, 100, 300, 140], lines: ["準備晚飯", "和熱茶"] },
      { box: [40, 105, 140, 140], lines: ["牧人回家"] },
      { box: [40, 200, 140, 240], lines: ["孩子入睡"] },
    ];
    expect(await said(frames)).toBe("圖中文字：牧人回家、準備晚飯和熱茶；孩子入睡");
    expect(await said(frames, { isJoined: true })).toBe("圖中文字：牧人回家、準備晚飯和熱茶；孩子入睡");
  });

  it("are apart where one story runs through several frames", async () => {
    expect(await said([
      { box: [40, 100, 140, 120], lines: ["清晨出發"], story: "one" },
      { box: [200, 100, 300, 120], lines: ["中午休息"], story: "one" },
      { box: [40, 200, 140, 220], lines: ["傍晚歸來"], story: "one" },
    ])).toBe("圖中文字：清晨出發、中午休息；傍晚歸來");
  });

  it("go from the right where the letters of most frames run down", async () => {
    expect(await said([
      { box: [40, 100, 60, 180], lines: ["傍晚歸來"], isUpright: true },
      { box: [200, 200, 220, 280], lines: ["中午休息"], isUpright: true },
      { box: [200, 100, 220, 180], lines: ["清晨出發"], isUpright: true },
    ])).toBe("圖中文字：清晨出發、中午休息；傍晚歸來");
  });

  it("are all apart alike where no rows can be told", async () => {
    // The tall one in the middle is level with both beside it, which are not with each other.
    expect(await said([
      { box: [40, 100, 140, 120], lines: ["清晨出發"] },
      { box: [160, 100, 260, 170], lines: ["中午休息", "吃過飯後", "繼續趕路"] },
      { box: [280, 128, 380, 150], lines: ["傍晚歸來"] },
    ])).toBe("圖中文字：清晨出發、中午休息吃過飯後繼續趕路、傍晚歸來");
  });

  it("have no words before them where there is one frame", async () => {
    expect(await said([{ box: [40, 100, 140, 140], lines: ["牧人回家", "準備晚飯"] }])).toBe("牧人回家準備晚飯");
  });

  it("keep the items of a list in one frame apart", async () => {
    const listed = para("木橋").replace("<ParagraphStyleRange ", '<ParagraphStyleRange BulletsAndNumberingListType="BulletList" ');
    const stories = { body: para(BODY), list: listed + listed.replace("木橋", "鐘樓"), other: para("村口景色") };
    const items: ItemSpec[] = [{ page: 0, box: [40, 20, 390, 60], story: "body" }, { page: 0, box: [40, 100, 140, 140], story: "list" }, { page: 0, box: [200, 100, 300, 140], story: "other" }];
    const pdf = fakePdf([[[40, 40, BODY], [42, 110, "•木橋"], [42, 124, "•鐘樓"], [202, 110, "村口景色"]]]);
    const book = await readIdml({ idml: await makeIdml({ pages: 1, stories, items }), pdf });
    expect(saidInPicture(book, book.paragraphs.filter(({ story }) => story !== "body"))).toBe("圖中文字：木橋、鐘樓；村口景色");
  });
});

describe("cells in rows", () => {
  it.each([
    [[["甲", "乙"], ["丙"]], "甲、乙；丙"],
    [[["甲、乙", "丙"], ["丁"]], "甲、乙；丙。丁"],
    [[["甲。", "乙。"], ["丙。"]], "甲、乙；丙。"],
    [[["甲\n乙", "丙\t丁"]], "甲 乙、丙 丁"],
    [[["", "甲"], []], "甲"],
  ])("%j are said as %s", (rows, expected) => expect(saidInRows(rows)).toBe(expected));
});
