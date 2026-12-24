import { describe, expect, it } from "vitest";
import { BLOCK_CLASS, parseMarker, validGuideClasses } from "../../src/build/markers.js";
import { BlockWrapper, paraAlign, paragraphHtml, shadingBox } from "../../src/build/blocks.js";
import { ListBuilder } from "../../src/build/lists.js";
import { load } from "../helpers/run-context.js";
import type { ParaSpec, RunSpec } from "../helpers/make-docx.js";

describe("parseMarker", () => {
  it.each(["poem", "box", "summary", "intro", "recipe", "quote", "term", "doc", "tip", "colophon"])(
    "parses [%s] and its close",
    (block) => {
      expect(parseMarker(`[${block}]`)).toEqual({ marker: { kind: "open", block }, rest: "" });
      expect(parseMarker(`[/${block}]`)).toEqual({ marker: { kind: "close", block }, rest: "" });
    },
  );

  it("maps summary and colophon to their classes", () => {
    expect([BLOCK_CLASS.summary, BLOCK_CLASS.colophon, BLOCK_CLASS.poem]).toEqual([
      "bluesummary",
      "copyright",
      "poem",
    ]);
  });

  it.each([
    ["[newpage]", "newpage"],
    ["[kicker]", "kicker"],
    ["[keepimg]", "keepimg"],
    ["[hide-title]", "hide-title"],
    ["[plate-title]", "hide-title"],
    ["[gap]", "gap"],
  ])("parses the line marker %s", (text, line) => {
    expect(parseMarker(text).marker).toEqual({ kind: "line", line });
  });

  it("parses [gap:…] with its classes", () => {
    expect(parseMarker("[gap:height-3em]").marker).toEqual({
      kind: "line",
      line: "gap",
      classes: ["height-3em"],
    });
  });

  it("parses prefixes", () => {
    expect(parseMarker("[u:indent-0em m-left-2em] 文字")).toEqual({
      marker: { kind: "prefix", prefix: "u", classes: ["indent-0em", "m-left-2em"] },
      rest: "文字",
    });
    expect(parseMarker("[tight] 文字")).toEqual({
      marker: { kind: "prefix", prefix: "tight" },
      rest: "文字",
    });
    expect(parseMarker("[cap] [u:indent-0em] 圖說")).toEqual({
      marker: { kind: "prefix", prefix: "cap", classes: ["indent-0em"] },
      rest: "圖說",
    });
  });

  it.each(["文字", "[unknown]", "文 [poem]", "[poem] 文"])("leaves %s as text", (text) => {
    expect(parseMarker(text)).toEqual({ marker: null, rest: text });
  });

  it("drops classes the guide does not define", () => {
    const { marker } = parseMarker("[u:not-a-class] x");
    const classes = marker?.kind === "prefix" ? marker.classes! : [];
    expect(validGuideClasses([...classes, "indent-0em"])).toEqual({
      kept: ["indent-0em"],
      dropped: ["not-a-class"],
    });
  });
});

async function render(paragraphs: ParaSpec[], block?: string) {
  const loaded = await load({ paragraphs });
  return { ctx: loaded.ctx, html: loaded.paragraphs.map((p) => paragraphHtml(p, loaded.ctx, block)) };
}

describe("paragraphHtml", () => {
  it.each<[string, ParaSpec, string]>([
    ["plain", { runs: "文" }, "<p>文</p>"],
    ["empty", { runs: "  " }, ""],
    ["page-break-only", { runs: [], pageBreakBefore: true }, ""],
    ["line-break-only", { runs: "\n" }, ""],
    ["footnote-reference-only", { runs: "", footnotes: [{ afterRun: 0, text: "注" }] }, ""],
    ["centred", { runs: "文", align: "center" }, '<p class="align-center">文</p>'],
    ["right", { runs: "文", align: "right" }, '<p class="align-right">文</p>'],
    ["hash", { runs: "#文" }, '<p class="hash">#文</p>'],
    ["tight", { runs: "[tight] 文字" }, '<p class="m-bottom-0">文字</p>'],
    ["caption", { runs: "[cap] 圖說" }, '<p class="caption">圖說</p>'],
    ["caption with classes", { runs: "[cap] [u:indent-0em] 圖說" }, '<p class="caption indent-0em">圖說</p>'],
    ["u with alignment", { runs: "[u:indent-0em] 文", align: "right" }, '<p class="indent-0em align-right">文</p>'],
    ["gap", { runs: "[gap]" }, '<p class="height-2em">&#160;</p>'],
    ["sized gap", { runs: "[gap:height-3em]" }, '<p class="height-3em">&#160;</p>'],
    ["gap followed by text", { runs: "[gap] 文" }, "<p>[gap] 文</p>"],
  ])("renders a %s paragraph", async (_name, para, expected) => {
    expect((await render([para])).html).toEqual([expected]);
  });

  it("renders a verse line inside a poem", async () => {
    expect((await render([{ runs: "詩", align: "center" }], "poem")).html).toEqual([
      '<p class="poem align-center">詩</p>',
    ]);
  });

  it("records a dropped class and leaves it out", async () => {
    const { ctx, html } = await render([{ runs: "[u:not-a-class] x" }]);
    expect(html).toEqual(["<p>x</p>"]);
    expect([...ctx.droppedClasses]).toEqual(["not-a-class"]);
  });
});

// Port of test_marker_strip.py.
describe("stripping a marker keeps every real space", () => {
  const bold = (...texts: string[]): RunSpec[] => texts.map((text) => ({ text, bold: true }));

  it.each<[string, RunSpec[], string, string]>([
    [
      "marker shares its run with text",
      bold("[u:m-top-1em] 1. ", "lost", " ", "in", " ", "reading", " ", "消失於閱讀之中"),
      "1. lost in reading 消失於閱讀之中",
      "m-top-1em",
    ],
    ["marker alone in a bold run", bold("[u:indent-0em]", "A", " ", "女"), "A 女", "indent-0em"],
    [
      "marker in a plain run before a bold space",
      [{ text: "[u:indent-0em] 在" }, ...bold(" "), { text: "Sex Shop 中遇見" }],
      "在 Sex Shop 中遇見",
      "indent-0em",
    ],
    ["[tight] with split runs", bold("[tight] 2. ", "lost", " ", "in", " ", "games"), "2. lost in games", "m-bottom-0"],
    ["[tight] split across differently formatted runs", [...bold("[ti"), { text: "ght] 文字" }], "文字", "m-bottom-0"],
    [
      "[u:] split across differently formatted runs",
      [{ text: "[u:ind" }, { text: "ent-0em] 在", italic: true }, { text: "某處" }],
      "在某處",
      "indent-0em",
    ],
  ])("%s", async (_name, runs, text, cls) => {
    const [out] = (await render([{ runs }])).html;
    expect(out).toMatch(new RegExp(`^<p class="${cls}">`));
    expect(out!.replace(/<[^>]+>/g, "")).toBe(text);
    expect(out).not.toMatch(/\[u:|\[tight\]|<span[^>]*><\/span>/);
    expect(out!.match(/<span\b/g)?.length).toBe(out!.match(/<\/span>/g)?.length);
  });
});

describe("paragraph shading and alignment", () => {
  it("reads grey as box, blue as bluesummary", async () => {
    const { paragraphs, ctx } = await load({
      styles: [
        { id: "Centred", name: "Centred", basedOn: "Normal", align: "center" },
        { id: "Flush", name: "Flush", basedOn: "Centred", align: "right" },
      ],
      paragraphs: [
        { runs: "灰", shading: "grey" },
        { runs: "藍", shading: "blue" },
        { runs: "無", align: "center" },
        { runs: "樣式置中", style: "Centred" },
        { runs: "樣式靠右", style: "Flush" },
        { runs: "段落蓋過樣式", style: "Flush", align: "center" },
        { runs: "空框", shading: "nil" },
      ],
    });
    expect(paragraphs.map(shadingBox)).toEqual(["box", "bluesummary", null, null, null, null, null]);
    expect(paragraphs.map((p) => paraAlign(p, ctx.styles))).toEqual([
      null,
      null,
      "align-center",
      "align-center",
      "align-right",
      "align-center",
      null,
    ]);
  });
});

describe("BlockWrapper", () => {
  const wrapper = () => new BlockWrapper(new ListBuilder());

  it("keeps a marker block open across ordinary paragraphs", () => {
    const blocks = wrapper();
    expect(blocks.open("poem", true)).toBe('<div class="poem">');
    expect(blocks.enter("Normal", null)).toBe("");
    expect(blocks.current).toBe("poem");
    expect(blocks.close()).toBe("</div>");
    expect(blocks.close()).toBe("");
    expect(blocks.current).toBeNull();
  });

  it("opens intro for Subtitle and boxes for shading, closing at the next plain paragraph", () => {
    const blocks = wrapper();
    expect(blocks.enter("Subtitle", null)).toBe('<div class="intro">');
    expect(blocks.enter("Subtitle", null)).toBe("");
    expect(blocks.enter("Normal", "box")).toBe('</div>\n<div class="box">');
    expect(blocks.enter("Normal", null)).toBe("</div>");
  });

  it("closes a list open inside the block with it", () => {
    const lists = new ListBuilder();
    const blocks = new BlockWrapper(lists);
    blocks.open("recipe", true);
    lists.push({ kind: "ul", level: 0, numId: "1" }, "料");
    expect(blocks.close()).toBe("</li></ul>\n</div>");
  });
});
