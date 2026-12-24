import { describe, expect, it } from "vitest";
import { analyze } from "../../src/analyze.js";
import { docxBlocks } from "../../src/conservation/blocks.js";
import { dominantFontClass, paragraphText, runsHtml } from "../../src/build/runs.js";
import { validGuideClasses } from "../../src/build/markers.js";
import { load } from "../helpers/run-context.js";
import { makeDocx, type RunSpec } from "../helpers/make-docx.js";

async function html(runs: RunSpec[] | string): Promise<string> {
  const { ctx, paragraphs } = await load({ paragraphs: [{ runs }] });
  return runsHtml(paragraphs[0]!, ctx);
}

describe("runsHtml", () => {
  it.each<[string, Partial<RunSpec>, string]>([
    ["bold", { bold: true }, '<span class="bold">字</span>'],
    ["italic", { italic: true }, '<span class="italic">字</span>'],
    ["underline", { underline: true }, "<u>字</u>"],
    ["strike", { strike: true }, '<span class="line-through">字</span>'],
    ["double strike", { dstrike: true }, '<span class="line-through">字</span>'],
    ["a dot below", { em: "underDot" }, '<span class="emphasis-dot">字</span>'],
    ["a dot", { em: "dot" }, '<span class="emphasis-dot">字</span>'],
    ["a comma mark", { em: "comma" }, '<span class="emphasis-comma">字</span>'],
    ["a circle mark", { em: "circle" }, '<span class="emphasis-circle">字</span>'],
    ["emphasis marks switched off", { em: "none" }, "字"],
    ["superscript", { vertAlign: "superscript" }, "<sup>字</sup>"],
    ["subscript", { vertAlign: "subscript" }, "<sub>字</sub>"],
    ["sans font", { font: "PingFang Hei" }, '<span class="gfont">字</span>'],
    ["kai font", { font: "標楷體" }, '<span class="kfont">字</span>'],
    ["body font", { font: "PMingLiU" }, "字"],
  ])("maps %s", async (_name, props, expected) => {
    expect(await html([{ text: "字", ...props }])).toBe(expected);
  });

  it("wraps a 明體 run in mfont when the body font is 黑體", async () => {
    const { ctx, paragraphs } = await load({
      paragraphs: [{ runs: [{ text: "正文很長很長", font: "黑體" }, { text: "引", font: "宋體" }] }],
    });
    ctx.dominantFont = dominantFontClass(paragraphs);
    expect(ctx.dominantFont).toBe("g");
    expect(runsHtml(paragraphs[0]!, ctx)).toBe('正文很長很長<span class="mfont">引</span>');
  });

  it("nests wrappers from valign outwards to font", async () => {
    const run = {
      text: "字",
      vertAlign: "superscript" as const,
      italic: true,
      bold: true,
      underline: true,
      strike: true,
      font: "黑體",
    };
    expect(await html([run])).toBe(
      '<span class="gfont"><span class="line-through"><u><span class="bold">' +
        '<span class="italic"><sup>字</sup></span></span></u></span></span>',
    );
  });

  it("ignores emphasis from paragraph and character styles", async () => {
    const { ctx, paragraphs } = await load({
      styles: [
        { id: "Heading1", name: "heading 1", outlineLvl: 0, bold: true },
        { id: "Strong", name: "Strong", type: "character", bold: true },
      ],
      paragraphs: [
        { style: "Heading1", runs: "題" },
        { runs: [{ text: "字", style: "Strong" }] },
        { style: "Heading1", runs: [{ text: "粗", bold: true }] },
      ],
    });
    expect(paragraphs.map((p) => runsHtml(p, ctx))).toEqual([
      "題",
      "字",
      '<span class="bold">粗</span>',
    ]);
  });

  it("turns line breaks into <br/> and tabs into a space, and escapes", async () => {
    expect(await html("<甲>&\"'\n乙\t丙")).toBe("&lt;甲&gt;&amp;&quot;&apos;<br/>乙 丙");
  });

  it("collects colours without outputting them, ignoring near-black", async () => {
    const { ctx, paragraphs } = await load({
      paragraphs: [
        {
          runs: [
            { text: "紅", color: "ff0000" },
            { text: "黑", color: "000000" },
            { text: "自", color: "auto" },
          ],
        },
      ],
    });
    expect(runsHtml(paragraphs[0]!, ctx)).toBe("紅黑自");
    expect([...ctx.colours]).toEqual(["FF0000"]);
  });

  it("inserts footnote references and keeps underline whole across them", async () => {
    const { ctx, paragraphs } = await load({
      paragraphs: [
        {
          runs: [
            { text: "前", underline: true },
            { text: "後", underline: true },
          ],
          footnotes: [{ afterRun: 0, text: "注" }],
        },
      ],
    });
    expect(runsHtml(paragraphs[0]!, ctx)).toBe("<u>前<sup>[1]</sup>後</u>");
  });

  it("leaves out tracked deletions and move sources", async () => {
    const runs: RunSpec[] = [
      { text: "甲" },
      { text: "搬走", revision: "moveFrom" },
      { text: "刪去", revision: "del" },
      { text: "插入", revision: "ins" },
      { text: "搬來", revision: "moveTo" },
    ];
    const { ctx, paragraphs } = await load({ paragraphs: [{ runs }] });
    expect(runsHtml(paragraphs[0]!, ctx)).toBe("甲插入搬來");
    expect(paragraphText(paragraphs[0]!)).toBe("甲插入搬來");
    const result = await analyze(await makeDocx({ paragraphs: [{ runs }] }));
    expect(result.paragraphs[0]!.text).toBe("甲插入搬來");
  });

  it("reads only the first of several choices, and a fallback only when there is no choice", async () => {
    const choice = (text: string) => `<mc:Choice Requires="w14"><w:r><w:t>${text}</w:t></w:r></mc:Choice>`;
    const raw =
      `<mc:AlternateContent>${choice("乙")}${choice("乙")}<mc:Fallback><w:r><w:t>乙</w:t></w:r></mc:Fallback></mc:AlternateContent>` +
      "<mc:AlternateContent><mc:Fallback><w:r><w:t>丙</w:t></w:r></mc:Fallback></mc:AlternateContent>";
    const spec = { paragraphs: [{ runs: "甲", raw }] };
    const { ctx, paragraphs } = await load(spec);
    expect(runsHtml(paragraphs[0]!, ctx)).toBe("甲乙丙");
    expect(paragraphText(paragraphs[0]!)).toBe("甲乙丙");
    expect((await analyze(await makeDocx(spec))).paragraphs[0]!.text).toBe("甲乙丙");
    const { body } = await docxBlocks(await makeDocx(spec));
    expect(body.map((block) => block.text)).toEqual(["甲乙丙"]);
  });

  it("reads alternate content once, from its choice", async () => {
    // The fallback is bold, so analyze would read the line as bold if it looked there.
    const raw =
      '<mc:AlternateContent><mc:Choice Requires="w14"><w:r><w:t>乙</w:t></w:r></mc:Choice>' +
      "<mc:Fallback><w:r><w:rPr><w:b/></w:rPr><w:t>乙</w:t></w:r></mc:Fallback></mc:AlternateContent>";
    const spec = { paragraphs: [{ runs: "甲", raw }] };
    const { ctx, paragraphs } = await load(spec);
    expect(runsHtml(paragraphs[0]!, ctx)).toBe("甲乙");
    expect(paragraphText(paragraphs[0]!)).toBe("甲乙");
    const result = await analyze(await makeDocx(spec));
    expect(result.paragraphs[0]).toMatchObject({ text: "甲乙", bold: false });
  });
});

// Port of test_strike.py.
describe("strikethrough survives", () => {
  const paragraphs = [
    {
      runs: [
        { text: "答案是：" },
        { text: "無色刪除", strike: true },
        { text: "，" },
        { text: "黑色刪除", color: "000000", strike: true },
        { text: "，" },
        { text: "紅色刪除", color: "FF0000", strike: true },
        { text: "，" },
        { text: "雙線刪除", dstrike: true },
        { text: "，以及沒有刪除的字。" },
      ],
    },
    { runs: [{ text: "格內" }, { text: "錯答", strike: true }, { text: "正答" }] },
    { runs: "應注意A. 錯誤" },
    { runs: [{ text: "應注意" }, { text: "A. 錯誤", strike: true }] },
  ];
  const S = '<span class="line-through">';

  it("wraps each struck string once and leaves plain text alone", async () => {
    const { ctx, paragraphs: ps } = await load({ paragraphs });
    const [body, cell, plain, struck] = ps.map((p) => runsHtml(p, ctx));
    expect(body).toBe(
      `答案是：${S}無色刪除</span>，${S}黑色刪除</span>，${S}紅色刪除</span>，` +
        `${S}雙線刪除</span>，以及沒有刪除的字。`,
    );
    expect(cell).toBe(`格內${S}錯答</span>正答`);
    expect(struck!.replace(/<[^>]+>/g, "")).toBe(plain);
    // The red run is reported instead of getting a colour span.
    expect([...ctx.colours]).toEqual(["FF0000"]);
  });

  it("uses a class style-standard.css defines", () => {
    expect(validGuideClasses(["line-through"]).kept).toEqual(["line-through"]);
  });
});

describe("breaks", () => {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const para = async (inner: string) => {
    const { ctx } = await load({ paragraphs: [{ runs: "x" }] });
    const { parseXml } = await import("../../src/docx/xml.js");
    const p = parseXml(`<w:p xmlns:w="${W}"><w:r><w:t>甲</w:t>${inner}<w:t>乙</w:t></w:r></w:p>`).documentElement!;
    return { html: runsHtml(p, ctx), text: paragraphText(p) };
  };

  it.each(['<w:br w:type="page"/>', '<w:br w:type="column"/>'])("emits nothing for %s", async (br) => {
    expect(await para(br)).toEqual({ html: "甲乙", text: "甲乙" });
  });

  it.each(["<w:br/>", '<w:br w:type="textWrapping"/>', "<w:cr/>"])("emits a line break for %s", async (br) => {
    expect(await para(br)).toEqual({ html: "甲<br/>乙", text: "甲\n乙" });
  });
});
