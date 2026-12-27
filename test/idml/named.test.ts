import { describe, expect, it } from "vitest";
import { namedIn } from "../../src/idml/imprint.js";
import type { BookPara } from "../../src/idml/read.js";

const page = (lines: string[], at: number): BookPara[] => lines.map((text, i) => ({ inlines: [{ kind: "text", text }], page: at, opensPage: i === 0, story: `s${at}`, size: 10 }) as unknown as BookPara);
const named = (...lines: string[]): ReturnType<typeof namedIn> => namedIn({ paragraphs: [...page(["作者：不是這位", "山谷的早晨。"], 0), ...page([...lines, "印刷：北岸印刷", "發行：北岸發行", "版次：初版", "ISBN 978-0-00-000000-0", "版權所有"], 1)] });

describe("what an imprint calls its book", () => {
  it("is what stands after the words that say so, however these are parted", () => {
    expect(named("書　名：山谷晨霧", "作　　者 —— 林溪")).toEqual({ title: "山谷晨霧", author: "林溪" });
    expect(named("出版：山谷書屋", "電子版：2026年12月")).toEqual({ publisher: "山谷書屋", date: "2026-12" });
    expect(named("出版發行　山谷書屋", "出版: [北岸市] : 山谷書屋, 2026.12", "電子書出版日期：2026年3月5日")).toEqual({ publisher: "山谷書屋", date: "2026-03-05" });
    for (const line of ["出版：2026年7月", "出版——2026年7月", "出版：二〇二六年七月", "出 版 人　林溪", "出 版 地 點 北岸市", "出版　總監 林溪"]) expect(named(line)).toEqual({});
    expect(named("出版：人民書屋")).toEqual({ publisher: "人民書屋" });
    expect(named("作者｜林溪、周岸")).toEqual({ author: "林溪、周岸" });
    expect(named("作 者 林溪")).toEqual({ author: "林溪" });
  });
  it("is nothing where it does not say, or says it in two ways", () => {
    expect(named("山谷晨霧")).toEqual({});
    expect(named("出版日期：2026年12月", "出 版 日 期 2026年12月", "初版一刷：2026年7月", "出版人：林溪")).toEqual({});
    expect(named("出版：山谷書屋", "出版社：北岸書屋")).toEqual({ publishers: ["山谷書屋", "北岸書屋"] });
    expect(named("作者簡介：林溪住在山谷")).toEqual({});
    expect(named("作者：林溪", "作者：周岸")).toEqual({});
  });
});
