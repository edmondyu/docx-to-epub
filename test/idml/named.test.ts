import { describe, expect, it } from "vitest";
import { namedIn } from "../../src/idml/imprint.js";
import type { BookPara } from "../../src/idml/read.js";

const page = (lines: string[], at: number): BookPara[] => lines.map((text, i) => ({ inlines: [{ kind: "text", text }], page: at, opensPage: i === 0, story: `s${at}`, size: 10 }) as unknown as BookPara);
/** The same with sizes of their own for its first lines. */
const sized = (...lines: [string, number][]): ReturnType<typeof namedIn> => namedIn({ paragraphs: page([...lines.map(([text]) => text), "作者：林溪", "印刷：北岸印刷", "版次：初版", "ISBN 978-0-00-000000-0", "版權所有"], 0).map((para, i) => ({ ...para, size: lines[i]?.[1] ?? 8 })) });
const named = (...lines: string[]): ReturnType<typeof namedIn> => namedIn({ paragraphs: [...page(["作者：不是這位", "山谷的早晨。"], 0), ...page([...lines, "印刷：北岸印刷", "發行：北岸發行", "版次：初版", "ISBN 978-0-00-000000-0", "版權所有"], 1)] });

describe("what an imprint calls its book", () => {
  it("is what stands after the words that say so, however these are parted", () => {
    expect(named("書　名：山谷晨霧", "作　　者 —— 林溪")).toEqual({ title: "山谷晨霧", author: "林溪" });
    expect(named("出版：山谷書屋", "電子版：2026年12月")).toEqual({ publisher: "山谷書屋", publisherNames: ["山谷書屋"], date: "2026-12" });
    expect(named("出版發行　山谷書屋", "出版: [北岸市] : 山谷書屋, 2026.12", "電子書出版日期：2026年3月5日")).toEqual({ publisher: "山谷書屋", publisherNames: ["山谷書屋"], date: "2026-03-05" });
    for (const line of ["出版：2026年7月", "出版——2026年7月", "出版：二〇二六年七月", "出 版 人　林溪", "出 版 地 點 北岸市", "出版　總監 林溪"]) expect(named(line)).toEqual({});
    expect(named("出版／發行　山谷書屋")).toEqual({ publisher: "山谷書屋", publisherNames: ["山谷書屋"] });
    expect(named("出版／發行：山谷書屋", "出版：山谷書屋")).toEqual({ publisher: "山谷書屋", publisherNames: ["山谷書屋"] });
    expect(named("出版：人民書屋")).toEqual({ publisher: "人民書屋", publisherNames: ["人民書屋"] });
    expect(named("作者｜林溪、周岸")).toEqual({ author: "林溪、周岸" });
    expect(named("作 者 林溪")).toEqual({ author: "林溪" });
  });
  it("is so in simplified letters", () => {
    expect(named("书名：山谷晨雾", "作者：林溪", "出版发行：山谷书屋", "电子书出版日期：2026年3月5日")).toEqual({ title: "山谷晨雾", author: "林溪", publisher: "山谷书屋", publisherNames: ["山谷书屋"], date: "2026-03-05" });
  });
  it("is nothing where it does not say, or says it in two ways", () => {
    expect(named("山谷晨霧")).toEqual({});
    expect(named("出版日期：2026年12月", "出 版 日 期 2026年12月", "初版一刷：2026年7月", "出版人：林溪")).toEqual({});
    expect(named("出版：山谷書屋", "出版社：北岸書屋")).toEqual({ publishers: ["山谷書屋", "北岸書屋"], publisherNames: ["山谷書屋", "北岸書屋"] });
    expect(named("作者簡介：林溪住在山谷")).toEqual({});
    expect(named("作者：林溪", "作者：周岸")).toEqual({});
  });
  it("is the largest line above whoever made the book where none is labelled, with its subtitle", () => {
    expect(sized(["山谷之下──晨霧中的橋（1945–1974）", 7], ["Under the Valley", 7])).toMatchObject({ title: "山谷之下", subtitle: "晨霧中的橋（1945–1974）", fullTitle: "山谷之下──晨霧中的橋（1945–1974）" });
    expect(sized(["Light: 輕閱讀，大亮光", 8], ["山谷：晨霧與木橋", 12])).toMatchObject({ title: "山谷", subtitle: "晨霧與木橋" });
    expect(sized(["山谷", 24], ["一個早晨的記錄", 12])).toMatchObject({ title: "山谷", subtitle: "一個早晨的記錄", fullTitle: "山谷——一個早晨的記錄" });
    expect(sized(["林溪之故事帳——", 9], ["北岸的木橋", 14])).toMatchObject({ title: "林溪之故事帳", subtitle: "北岸的木橋" });
    for (const above of ["Life 003", "LF009"]) expect(sized([above, 8], ["山谷 晨霧", 8])).toEqual({ title: "山谷晨霧", author: "林溪" });
    expect(sized(["北岸出版．【自在】書系山谷晨霧", 6])).toMatchObject({ title: "山谷晨霧" });
    expect(sized(["北岸出版．【自在】書系\n山谷晨霧", 6])).toMatchObject({ title: "山谷晨霧" });
  });
  it("is no title where there may be two, or only one in another language", () => {
    expect(sized(["山谷晨霧", 8], ["北岸木橋", 8])).toEqual({ author: "林溪" });
    expect(sized(["in between", 8], ["valleys", 8])).toEqual({ author: "林溪" });
    expect(sized(["Light", 6], ["001", 6])).toEqual({ author: "林溪" });
  });
  it("leaves the title to the record of a library where nothing else has it", () => {
    expect(named("山谷 : 北岸的故事 / 周岸作. -- 一版. -- 北岸市 : 山谷書屋, 2026.12")).toMatchObject({ title: "山谷", subtitle: "北岸的故事" });
    expect(named("書名 溪邊", "山谷 / 周岸作. -- 一版. -- 北岸市 : 山谷書屋, 2026.12").title).toBe("溪邊");
    expect(named("網址 https://example.com/a/b. -- 見書末").title).toBeUndefined();
    const record = (title: string) => named(`${title} / 周岸作. -- 一版. -- 北岸市 : 山谷書屋, 2026.12`).title;
    expect(["山谷 = Valley : a story", "山谷 [電子資源]", "圖書在版編目資料 山谷", "國家圖書館出版品預行編目（CIP）資料 山谷", "圖書編目學"].map(record)).toEqual(["山谷", "山谷", "山谷", "山谷", "圖書編目學"]);
    expect(record("圖書在版編目資料")).toBeUndefined();
  });

  it("is short, without its name in English or the kind of company, unless too little is left", () => {
    const short = (line: string) => named(`出版：${line}`).publisher;
    expect(["山谷工作室 valley workstation", "山谷出版有限公司", "山谷整合事業股份有限公司", "北岸書屋有限公司／山谷出版社 Valley Press", "北岸有限公司", "Valley Press Limited", "Valley Publishing (H.K.) Co., Ltd."].map(short)).toEqual(["山谷工作室", "山谷出版", "山谷整合事業", "北岸書屋／山谷出版社", "北岸有限公司", "Valley Press Limited", "Valley Publishing (H.K.) Co., Ltd."]);
  });

  it("keeps what is part of the name, and shortens each of several", () => {
    const short = (line: string) => named(`出版：${line}`).publisher;
    expect(["山谷書店 1984", "山谷設計 Lab", "北岸書店（香港）有限公司 North Shore (H.K.) Co., Ltd.", "山谷書店 Valley Books/Press", "山谷有限公司 Valley"].map(short)).toEqual(["山谷書店 1984", "山谷設計 Lab", "北岸書店（香港）", "山谷書店", "山谷有限公司"]);
    expect(["北岸出版有限公司、山谷文化有限公司", "北岸出版有限公司/山谷文化有限公司", "北岸出版有限公司；山谷文化 Valley Culture"].map(short)).toEqual(["北岸出版、山谷文化", "北岸出版/山谷文化", "北岸出版；山谷文化"]);
    expect(short("北岸出版有限公司／北岸出版")).toBe("北岸出版");
    expect(named("品牌 山谷（Valley）").publisher).toBe("山谷");
    expect(named("出版：北岸出版有限公司／山谷文化有限公司").publisherNames).toEqual(["北岸出版有限公司／山谷文化有限公司", "北岸出版／山谷文化", "北岸出版有限公司", "北岸出版", "山谷文化有限公司", "山谷文化"]);
  });

  it("is the name its books come out under, or the publisher without whoever is in charge", () => {
    expect(named("出版 周岸 ／ 北岸文化有限公司", "品牌 山谷文化（Valley Culture）")).toEqual({ publisher: "山谷文化", publisherNames: ["山谷文化（Valley Culture）", "山谷文化", "北岸文化有限公司", "北岸文化"], company: "北岸文化有限公司" });
    expect(named("出版 周岸 ／ 北岸文化有限公司")).toEqual({ publisher: "北岸文化", publisherNames: ["北岸文化有限公司", "北岸文化"] });
    expect(named("出版：周岸、林溪")).toEqual({ publisher: "周岸、林溪", publisherNames: ["周岸、林溪", "周岸", "林溪"] });
    expect(named("出版：北岸書屋／山谷出版社")).toEqual({ publisher: "北岸書屋／山谷出版社", publisherNames: ["北岸書屋／山谷出版社", "北岸書屋", "山谷出版社"] });
    expect(named("作者／攝影　林溪、周岸")).toEqual({ author: "林溪、周岸" });
  });
});
