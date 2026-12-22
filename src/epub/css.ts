import houseStyle from "./css/3ook-extra.css?raw";
import bookStyle from "./css/base/book-style.css?raw";
import fontStyle from "./css/base/font.css?raw";
import advanceStyle from "./css/base/style-advance.css?raw";
import resetStyle from "./css/base/style-reset.css?raw";
import standardStyle from "./css/base/style-standard.css?raw";
import navStyle from "./css/style-nav.css?raw";
import type { Chapter, FontClass } from "../types.js";

export const NAV_SHEET = "style-nav.css";

/** The sheets a chapter page links, in cascade order. */
export const CHAPTER_SHEETS = ["book-style.css", "3ook-extra.css"];

/**
 * Every sheet in the EPUB as name and content, in manifest order.
 * book-style.css @imports the other base sheets, so each is packaged on its own.
 */
export function styleSheets(appendix: string): [name: string, css: string][] {
  return [
    ["book-style.css", bookStyle],
    ["style-reset.css", resetStyle],
    ["style-standard.css", standardStyle],
    ["style-advance.css", advanceStyle],
    ["font.css", fontStyle],
    ["3ook-extra.css", houseStyle + appendix],
    [NAV_SHEET, navStyle],
  ];
}

// The sans and kai stacks name real faces first, since the guide's font families only resolve local() ones.
const BODY_FONTS = {
  g: {
    name: "sans",
    stack:
      "\"Microsoft JhengHei\", \"微軟正黑體\", \"PingFang TC\", \"PingFang SC\", \"Heiti TC\", " +
      "\"Source Han Sans TC\", \"Noto Sans CJK TC\", sans-serif-tw, sans-serif",
  },
  k: {
    name: "kai",
    stack: "\"DFKai-SB\", \"KaiTi\", \"Kaiti TC\", \"Kaiti SC\", \"BiauKai\", \"STKaiti\", \"楷体\", cursive",
  },
};

// Headings, list items, captions and table cells set their own font, which a bare `p` rule does not outrank.
const BODY_FONT_SELECTORS = [
  "p",
  "ul li, ol li",
  "p.caption, .caption",
  "table, th, td",
  ".hltr h1, .hltr h2, .hltr h3, .hltr h4, .hltr h5, .hltr h6",
  ".vrtl h1, .vrtl h2, .vrtl h3, .vrtl h4, .vrtl h5, .vrtl h6",
];

/** The CSS a book needs from its own measurements, appended to 3ook-extra.css. */
export function houseAppendix(book: { dominantFont: FontClass; colophonEm: number }): string {
  let css = "";
  if (book.dominantFont !== "m") {
    const { name, stack } = BODY_FONTS[book.dominantFont];
    css += `\n/* body font override: dominant run font = ${name} (build_epub) */\n`;
    css += BODY_FONT_SELECTORS.map((selector) => `${selector} { font-family: ${stack}; }\n`).join("");
  }
  if (book.colophonEm) {
    const width = `${book.colophonEm}em`;
    css +=
      `\n/* colophon hanging indent: label column measured at ${width} (build_epub) */\n` +
      "div.copyright > p {\n" +
      `  text-indent: -${width};\n` +
      `  padding-left: ${width};\n` +
      // The logical twin keeps the hang on top when a reader switches to vertical text.
      `  padding-inline-start: ${width};\n` +
      "  padding-block-end: 0;\n" +
      "}\n";
  }
  return css;
}

/**
 * The width in em of the 版權頁 label column, so wrapped values can hang under it:
 * the most common label width, or 0 unless at least 3 labels share it.
 */
export function measureColophonColumn(chapters: Chapter[]): number {
  const counts = new Map<number, number>();
  for (const chapter of chapters) {
    for (const [, block] of chapter.html.matchAll(/^<div class="copyright">$(.*?)^<\/div>$/gms)) {
      for (const [, inner] of block!.matchAll(/^<p\b[^>]*>(.*)$/gm)) {
        const text = inner!.replace(/<[^>]+>/g, "");
        const colon = text.search(/[：:]/);
        if (colon <= 0) continue;
        // CJK and fullwidth count 1, the rest 0.5, plus 1 for the colon.
        let width = 1;
        for (const char of text.slice(0, colon)) width += char.codePointAt(0)! > 0x2e80 ? 1 : 0.5;
        counts.set(width, (counts.get(width) ?? 0) + 1);
      }
    }
  }
  const [width, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  return count >= 3 ? width : 0;
}
