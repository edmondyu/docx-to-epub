import type { PageBreak, PageBreakMode, ReportItem } from "../types.js";
import { stripTags, unescapeHtml } from "../text/html.js";
import type { Page } from "./pages.js";

/** Stands where Word starts a new page, by the paragraph it is at, until the chapter is whole. */
export const pageBreakAt = (paragraph: number): string => `<!--page-break:${paragraph}-->`;
const MARK = /^<!--page-break:(\d+)-->$/;
const HEADING = /^<h[1-6]\b/;
const STAR = /^<p class="star"/;
const CLOSER = /^<\/(?:div|ul|ol|li)>$/;
const OPEN_DIV = /^<div\b[^>]*>$/;
/** Lists end at a page break, so only these stay open over one. A poem reads on over a page, a box is one piece. */
const POEM = /^<div class="poem(?: nextpage)?">$/;
const POEM_OPEN = "<div class=\"poem\">";
const TEXT_MAX_CHARS = 30;

export const isPageBreakMark = (line: string): boolean => MARK.test(line);

/** Adds a class to the first tag of a line. */
export function withClass(line: string, cls: string): string {
  const [tag] = /^<[^>]*>/.exec(line)!;
  const added = /\bclass="/.test(tag) ? tag.replace(/\bclass="([^"]*)"/, `class="$1 ${cls}"`) : tag.replace(/^<\w+/, `$& class="${cls}"`);
  return added + line.slice(tag.length);
}

/**
 * Takes out the marks at the ends of a page, which is a file and so a new page of its own,
 * and those right under the heading that opens it.
 */
export function trimPageBreaks(parts: string[]): string[] {
  const kept: string[] = [];
  let headings = 0;
  let isOpening = true;
  for (const part of parts) {
    if (isPageBreakMark(part)) {
      if (!isOpening) kept.push(part);
      continue;
    }
    kept.push(part);
    if (!part) continue;
    if (HEADING.test(part)) headings += 1;
    // Pictures may stand above the title, but one under it is the page's own content.
    isOpening = HEADING.test(part) ? headings === 1 : headings === 0 && /<img\b/.test(part);
  }
  while (kept.length && (isPageBreakMark(kept.at(-1)!) || !kept.at(-1))) kept.pop();
  // A poem, a box or a list may close after the last break.
  for (let at = kept.length - 1; at >= 0 && (CLOSER.test(kept[at]!) || isPageBreakMark(kept[at]!) || !kept[at]); at -= 1) if (isPageBreakMark(kept[at]!)) kept.splice(at, 1);
  return kept;
}

const wordsOf = (line: string): string => {
  const chars = Array.from(unescapeHtml(stripTags(line)).trim());
  if (!chars.length) return /<img\b/.test(line) ? "圖片" : "";
  return chars.length > TEXT_MAX_CHARS ? `${chars.slice(0, TEXT_MAX_CHARS).join("")}⋯⋯` : chars.join("");
};

/**
 * Puts the breaks of a page into its markup: the class that starts a new page on what follows each,
 * a line of asterisks instead, or nothing. One within a box would cut the box in two, and is only reported.
 */
export function placePageBreaks(page: Page, mode: PageBreakMode, sceneBreak: string): PageBreak[] {
  if (!page.parts.some(isPageBreakMark)) return [];
  const lines = page.parts.flatMap((part) => part.split("\n"));
  const out: string[] = [];
  const found: PageBreak[] = [];
  const open: string[] = [];
  const track = (line: string): void => {
    if (OPEN_DIV.test(line)) open.push(line);
    else if (line === "</div>") open.pop();
  };
  for (let at = 0; at < lines.length; at += 1) {
    const paragraph = MARK.exec(lines[at]!)?.[1];
    if (paragraph === undefined) {
      track(lines[at]!);
      out.push(lines[at]!);
      continue;
    }
    // What ends here ends before the break, and breaks in a row are one.
    while (at + 1 < lines.length && (CLOSER.test(lines[at + 1]!) || MARK.test(lines[at + 1]!) || !lines[at + 1])) {
      at += 1;
      if (!CLOSER.test(lines[at]!)) continue;
      track(lines[at]!);
      out.push(lines[at]!);
    }
    const next = lines[at + 1];
    if (next === undefined) break;
    let text = "";
    for (let ahead = at + 1; !text && ahead < lines.length; ahead += 1) if (!MARK.test(lines[ahead]!)) text = wordsOf(lines[ahead]!);
    const isInBox = open.some((line) => !POEM.test(line));
    found.push({ paragraph: Number(paragraph), chapter: page.untitled ? "" : page.title, text, isPlaced: !isInBox });
    if (isInBox || mode === "drop") continue;
    const inPoem = open.length > 0;
    if (mode === "star") {
      // A heading or the author's own asterisks part the text already.
      if (HEADING.test(next) || STAR.test(next) || STAR.test(out.at(-1) ?? "")) continue;
      out.push(...(inPoem ? ["</div>", sceneBreak, POEM_OPEN] : [sceneBreak]));
    } else if (inPoem) out.push("</div>", withClass(POEM_OPEN, "nextpage"));
    else lines[at + 1] = withClass(next, "nextpage");
  }
  page.parts = out;
  return found;
}

const placeOf = ({ chapter, text }: PageBreak): string => `${chapter ? `〈${chapter}〉` : ""}「${text}」`;

/** Lists the pages before the first chapter that a break parted, whatever becomes of those within chapters. */
export function frontPageItems(pages: Page[]): ReportItem[] {
  const parted = pages.slice(1).filter(({ isFrontMatter }) => isFrontMatter);
  if (!parted.length) return [];
  return [
    {
      level: "green",
      code: "front-pages-kept",
      message: `${pages[0]!.isFrontMatter ? "章名之前" : "沒有章名的部分"}有 ${parted.length} 處分頁，已各自成頁`,
      detail: parted.map(({ parts }) => `「${parts.flatMap((part) => part.split("\n")).map(wordsOf).find(Boolean) ?? ""}」之前`).join("\n"),
    },
  ];
}

/** Lists the page breaks within chapters, until the author chooses, and those that could not be kept. */
export function pageBreakItems(found: PageBreak[], mode: PageBreakMode | undefined): ReportItem[] {
  const items: ReportItem[] = [];
  const placed = found.filter(({ isPlaced }) => isPlaced);
  const lost = found.filter(({ isPlaced }) => !isPlaced);
  if (placed.length && mode === undefined) {
    items.push({
      level: "yellow",
      code: "page-breaks-kept",
      message: `章內有 ${placed.length} 處分頁，已保留為換頁；可選擇改為「＊\u3000＊\u3000＊」或略去`,
      paragraph: placed[0]!.paragraph,
      detail: placed.map((one) => `${placeOf(one)}之前`).join("\n"),
    });
  }
  if (lost.length && mode !== "drop") {
    items.push({
      level: "yellow",
      code: "page-break-not-kept",
      message: `有 ${lost.length} 處分頁在段落或文字框中間，沒有換頁，請確認`,
      paragraph: lost[0]!.paragraph,
      detail: lost.map((one) => `${placeOf(one)}之前`).join("\n"),
    });
  }
  return items;
}
