import { describe, expect, it } from "vitest";
import { namedIn } from "../../src/idml/imprint.js";
import type { BookPara } from "../../src/idml/read.js";

const page = (lines: string[], at: number): BookPara[] => lines.map((text, i) => ({ inlines: [{ kind: "text", text }], page: at, opensPage: i === 0, story: `s${at}`, size: 10 }) as unknown as BookPara);
const named = (...lines: string[]): ReturnType<typeof namedIn> => namedIn({ paragraphs: [...page(["作者：不是這位", "山谷的早晨。"], 0), ...page([...lines, "出版：山谷書屋", "印刷：北岸印刷", "ISBN 978-0-00-000000-0", "版權所有"], 1)] });

describe("what an imprint calls its book", () => {
  it("is what stands after the words that say so, however these are parted", () => {
    expect(named("書　名：山谷晨霧", "作　　者 —— 林溪")).toEqual({ title: "山谷晨霧", author: "林溪" });
    expect(named("作者｜林溪、周岸")).toEqual({ author: "林溪、周岸" });
    expect(named("作 者 林溪")).toEqual({ author: "林溪" });
  });
  it("is nothing where it does not say, or says it in two ways", () => {
    expect(named("山谷晨霧")).toEqual({});
    expect(named("作者簡介：林溪住在山谷")).toEqual({});
    expect(named("作者：林溪", "作者：周岸")).toEqual({});
  });
});
