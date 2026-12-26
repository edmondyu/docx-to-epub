import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { printFont } from "../../src/idml/styles.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml } from "../helpers/make-idml.js";

const LINE = "晨霧籠罩山谷，牧人趕着羊群走過木橋，孩子圍坐在樹下聽老人說故事。";
const meta = { title: "山谷之書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
type Run = [font: string, text: string];

/** The paragraphs of a book, each of runs in fonts of their own. */
async function made(paragraphs: Run[][]): Promise<string[]> {
  const run = ([font, text]: Run): string => `<CharacterStyleRange PointSize="10"><Properties><AppliedFont type="string">${font}</AppliedFont></Properties><Content>${text}</Content></CharacterStyleRange>`;
  const body = paragraphs.map((runs) => `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body">${runs.map(run).join("")}<CharacterStyleRange><Br/></CharacterStyleRange></ParagraphStyleRange>`).join("");
  const pdf = fakePdf([paragraphs.map((runs, i): [number, number, string] => [40, 80 + i * 20, runs.map(([, text]) => text).join("")])]);
  const idml = await makeIdml({ pages: 1, stories: { body }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }] });
  const zip = await JSZip.loadAsync((await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta }, await nodeImageProcessor())).epub);
  const html = await zip.file(Object.keys(zip.files).find((one) => /chapter_\d+\.xhtml$/.test(one))!)!.async("string");
  return [...html.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map(([, own]) => own!);
}

describe("a font by its name", () => {
  it.each([
    ["CFangSongHK", "f"], ["DFFangSongHK", "f"], ["STFangsong", "f"], ["Adobe Fangsong Std", "f"], ["Fang Song", "f"], ["華康仿宋W6＋Minion", "f"], ["CompositeFont/仿宋", "f"], ["仿宋体", "f"], ["王漢宗中仿宋繁", "f"], ["倣宋", "f"],
    ["Adobe Song Std", "m"], ["LiSong Pro", "m"], ["CSong3HK", "m"], ["思源宋體 HK", "m"], ["華康儷宋 Std", "m"], ["宋体", "m"],
    ["PMingLiU", "m"], ["DFMingHK", "m"], ["Adobe 明體 Std", "m"], ["源流明體", "m"],
    ["DFKaiShuHK", "k"], ["DFBiaoKaiHK", "k"], ["標楷體-繁", "k"], ["楷体", "k"],
    ["思源黑體", "g"], ["Noto Sans CJK TC", "g"],
  ])("%s is %s", (name, font) => expect(printFont(name)).toBe(font));
});

describe("words in 仿宋", () => {
  const body: Run[] = [["思源宋體", LINE]];
  it("are set apart from a text in 明體, with nothing else about them changed", async () => {
    expect(await made([body, [["CFangSongHK", "橋上風大，慢行。"]], body])).toEqual([LINE, '<span class="kfont">橋上風大，慢行。</span>', LINE]);
  });
  it("are so within a paragraph, but not marks alone", async () => {
    expect(await made([body, [["思源宋體", "老人說："], ["CFangSongHK", "橋上風大"], ["思源宋體", "，便走了"], ["CFangSongHK", "。"]], body])).toEqual([LINE, '老人說：<span class="kfont">橋上風大</span>，便走了。', LINE]);
  });
  it("say nothing in a book that is set in it, where 明體 says no more than before and 楷體 still does", async () => {
    const own: Run[] = [["CFangSongHK", LINE]];
    expect(await made([own, [["CFangSongHK", "老人說："], ["思源宋體", "橋上風大"], ["標楷體", "慢行"]], own])).toEqual([LINE, '老人說：橋上風大<span class="kfont">慢行</span>', LINE]);
  });
});
