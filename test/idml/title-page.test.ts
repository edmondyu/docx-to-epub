import { describe, expect, it } from "vitest";
import { LINES, chapter, make, type Print } from "../helpers/make-book.js";
import { para } from "../helpers/make-idml.js";

const STYLES = [["title", 20], ["name", 30], ["under", 25]].map(([name, size]) => `<ParagraphStyle Self="ParagraphStyle/${name}" Name="${name}" PointSize="${size}"/>`).join("");
/** The page is 400 wide, and print has each letter 10 from the one before. */
const front = async (lines: [text: string, size: number, x: number][], title: string): Promise<string> => {
  const page = { story: lines.map(([text, size]) => para(text, { style: size > 10 ? (size > 25 ? "name" : "under") : "body", size })).join(""), print: lines.map(([text, , x], i) => [x, 80 + 40 * i, text]) as Print };
  const { html } = await make([page, ...LINES.map((line, i) => chapter(["山林", "木橋", "鐘聲", "細雨"][i]!, line, LINES[(i + 1) % 4]!))], { styles: STYLES, meta: { title }, structure: [{ index: lines.length, role: "h1" }] });
  return html;
};

describe("the title page as text", () => {
  it("has the title and what is under it as large to the text as in print, within what a phone has room for", async () => {
    const html = await front([["山谷來信", 30, 60], ["牧人的四季", 25, 60], ["林晚晴著", 11, 60], ["某某出版社", 10, 60]], "山谷來信：牧人的四季");
    expect(html).toMatch(/<p class="[^"]*font-1em80[^"]*">山谷來信</);
    expect(html).toMatch(/<p class="[^"]*font-1em50[^"]*">牧人的四季</);
    expect(html).not.toMatch(/font-1em[^"]*">(?:林晚晴著|某某出版社)/);
    expect(html).not.toMatch(/<h1[^>]*>山谷來信/);
  });

  it("has in the middle what print has there, whatever sets it", async () => {
    const html = await front([["山谷來信", 30, 170], ["牧人的四季", 25, 60]], "山谷來信");
    expect(html).toMatch(/<p class="align-center[^"]*">山谷來信</);
    expect(html).not.toMatch(/<p class="[^"]*align-center[^"]*">牧人的四季</);
  });

  it("is found with a letter of its title in another form, and is none without the title", async () => {
    expect(await front([["猫教授的故事", 30, 60]], "貓教授的故事")).toContain("font-1em80");
    expect(await front([["獻給牧人", 30, 60]], "山谷來信")).not.toContain("font-1em");
  });
});
