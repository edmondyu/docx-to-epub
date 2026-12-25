import { describe, expect, it } from "vitest";
import { isNumberedTitle } from "../src/rules/index.js";

describe("isNumberedTitle", () => {
  it.each(["第二章　誰在敲鐘？", "第三章　他走了。", "第一章", "二、誰在敲鐘？", "3. 誰在敲鐘？", "Chapter 3: Who is there?", "第三章「誰在敲鐘？」", "第二章誰在敲鐘？", "三\u3000誰在敲鐘？", "（三）誰在敲鐘？", "Chapter 12: What Would You Do If You Were Not Afraid?", "Chapter 3: He left."])("takes %s", (text) => expect(isNumberedTitle(text)).toBe(true));
  it.each(["第一回見面是甚麼時候？", "二、我不同意。", "3.5 公里有多遠？", "3 月了嗎？", "誰在敲鐘？", "Chapters end.", "二、「我不同意。」", "10:30 出發！", "一、二、三！", "Chapter 3 was the hardest to write.", "第三章裡提過甚麼？"])("leaves %s", (text) => expect(isNumberedTitle(text)).toBe(false));
});
