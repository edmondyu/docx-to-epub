import { withClass } from "../build/page-breaks.js";
import { CAPTION, type Page } from "../build/pages.js";
import { escapeHtml, stripTags } from "../text/html.js";
import { inLanguage } from "../text/language.js";
import type { ImageRef } from "../types.js";
import { bodyLook } from "./headings.js";
import { mainOf } from "./lists.js";
import type { Plate } from "./plates.js";
import type { IdmlBook } from "./read.js";
import { KEPT, lengthName } from "./setting.js";
import type { Box } from "./types.js";

/** What a picture is called that nothing tells of. */
export const pictureName = (language = "zh"): string => inLanguage(language, { hant: "圖片", hans: "图片", ja: "画像", other: "Picture" });

/** 「圖 3」 or 「Figure 2.1」 at the head of a caption. */
const NUMBERED = /^[\s〈《【〔（(▲△▼▽◀▶]*((?:(?:譯者|作者|編者)?附?圖表?|照片|圖片|相片|Fig(?:ure|\.)?|Plate|Photo)\s*(?:\d+(?:[.\-–—－‧・]\d+)*|[一二三四五六七八九十]+)[a-z]?)/iu;
/** A picture narrower than this share of the text is shown as small as in print. */
const SMALL = 0.5;
/** Such a picture stands at a side when it is as near to it as this, and as far from the other, as shares of the text. */
const NEAR = 0.1;
const FAR = 0.3;

export interface Shown {
  /** In letters of the text. */
  width: number;
  side: "left" | "right" | null;
  /** Whether it stays on the page of what it asks. */
  isFigure?: true;
}

/** Keeps a question on the page of the scale to mark under it. */
export const keptCss = (html: string): string => (html.includes(KEPT) ? `.${KEPT} { page-break-after: avoid; break-after: avoid; }\n.${KEPT} + p { page-break-inside: avoid; break-inside: avoid; }\n` : "");
const keptWithNext = (part: string): string => (/^<p[ >]/.test(part) ? withClass(part, KEPT) : part);

/** Who said what stands before it, on a line of its own at the end of a verse or a quotation. */
const SOURCE = /^\s*(?:——|──|――|—)\s*\p{L}[^。！？]*$/u;
const SOURCE_MAX = 60;

/** Keeps the lines that tell where words are from on the page of these. */
export function keepSources({ parts }: Page): void {
  parts.forEach((part, at) => {
    if (!at || !/^<p class="(?:[^"]* )?align-right[ "]/.test(part)) return;
    const said = stripTags(part);
    if (said.length <= SOURCE_MAX && SOURCE.test(said)) parts[at - 1] = keptWithNext(parts[at - 1]!);
  });
}

/** Words so few are those of a signature, a seal or a code, not of a diagram, which must stay legible. */
const FEW_WORDS = 12;
const fewWords = (alt: string): boolean => (alt.match(/[\p{L}\p{N}]/gu)?.length ?? 0) <= FEW_WORDS;

/** A code to scan is one by itself, whatever else its page has. */
const CODE = /QR[\s_-]?code|(?<![a-z])QR(?![a-z])|二維碼|二维码/i;

/** The width most of the running text takes up, in points, and the frame of a page it is in. Upright, the columns of a frame are one under another. */
function columnsOf({ layout, paragraphs, isVertical }: IdmlBook): { usual: number; on: (page: number) => Box | null } {
  const lengths = new Map<string, number>();
  for (const { story, inlines } of paragraphs) lengths.set(story, (lengths.get(story) ?? 0) + inlines.reduce((sum, one) => sum + (one.kind === "text" ? one.text.length : 0), 0));
  const widths = new Map<number, number>();
  const widest = new Map<number, Box>();
  for (const { story, page, box, columns = 1 } of layout.frames) {
    const width = Math.round((box.x1 - box.x0) / (isVertical ? 1 : columns));
    widths.set(width, (widths.get(width) ?? 0) + (lengths.get(story) ?? 0));
    const known = widest.get(page);
    if (columns === 1 && (!known || box.x1 - box.x0 > known.x1 - known.x0)) widest.set(page, box);
  }
  return { usual: mainOf(widths) ?? 0, on: (page) => widest.get(page) ?? null };
}

/** The width most of the running text is set in, in points, 0 where there is none. */
export const textWidth = (book: IdmlBook): number => columnsOf(book).usual;

/**
 * How the small pictures are shown, by their files: signatures, seals and codes. What has many words in it is not made small,
 * nor one that shares its page with another, which may be a group, unless it is a code or stands in the text.
 */
export function smallPictures(book: IdmlBook, images: ReadonlyMap<string, ImageRef>, plates: Plate[]): Map<string, Shown> {
  const { size } = bodyLook(book.infos);
  const { usual, on } = columnsOf(book);
  const out = new Map<string, Shown>();
  if (!size || !usual) return out;
  const look = (href: string, page: number, box: Box, isFigure?: true): void => {
    const width = box.x1 - box.x0;
    // As wide as the screen, the numbers of a scale would be far larger than the text.
    if (isFigure) return void out.set(href, { width: Math.round((width / size) * 2) / 2, side: null, isFigure });
    if (width >= usual * SMALL) return;
    const column = on(page);
    // The lines of an upright book begin at no side.
    const isWide = !book.isVertical && column && column.x1 - column.x0 >= usual * 0.9;
    const [left, right] = isWide ? [(box.x0 - column.x0) / usual, (column.x1 - box.x1) / usual] : [0, 0];
    out.set(href, { width: Math.max(1, Math.round((width / size) * 2) / 2), side: left <= NEAR && right >= FAR ? "left" : right <= NEAR && left >= FAR ? "right" : null });
  };
  const own = plates.filter(({ isTable }) => !isTable);
  const pages = [...images.keys()].flatMap((id) => { const one = book.pictures.get(id); return one && !one.isInText ? one.pages : []; }).concat(own.map(({ page }) => page));
  const counts = new Map<number, number>();
  for (const page of pages) counts.set(page, (counts.get(page) ?? 0) + 1);
  const isAlone = (page: number): boolean => counts.get(page) === 1;
  for (const [id, { href, alt, isCode }] of images) {
    const graphic = book.pictures.get(id);
    if (graphic && fewWords(alt) && graphic.pages.length === 1 && (graphic.isInText || isCode || CODE.test(graphic.file) || isAlone(graphic.page))) look(href, graphic.page, graphic.box, graphic.isFigure);
  }
  for (const { image, page, box, isFull } of own) if (!isFull && fewWords(image.alt) && (image.isCode || CODE.test(image.alt) || isAlone(page))) look(image.href, page, box);
  return out;
}

const className = (width: number): string => `wide-${lengthName(width)}`;

/** The rules of the widths that small pictures have in `html`, as one with a caption has none. */
export const widthsCss = (small: Iterable<Shown>, html: string): string =>
  [...new Set([...small].map(({ width }) => width))].filter((width) => html.includes(`${className(width)}"`)).sort((a, b) => a - b).map((width) => `img.fit.${className(width)} { width: ${width}em; height: auto; }\n`).join("");

/** Gives the pictures of a page their size and side in print, and those that say nothing what `named`, their caption or else `described` calls them. The files that nothing of the book tells of are returned. */
export function finishPictures({ parts }: Page, small: ReadonlyMap<string, Shown>, unnamed: string, named: ReadonlyMap<string, string> = new Map(), described: ReadonlyMap<string, string> = new Map()): string[] {
  const nameless: string[] = [];
  let from = -1;
  const finish = (first: number, end: number, isFigure: boolean): void => {
    const numbers = parts.slice(first, end).filter((part) => CAPTION.test(part.trim())).flatMap((part) => NUMBERED.exec(stripTags(part))?.[1] ?? []);
    let seen = 0;
    for (let at = first; at < end; at += 1) {
      parts[at] = parts[at]!.replace(/<p class="(align-center|word-wrap-break-word)( [^"]*)?">(<a href="#back_note_[^>]*>[^<]*<\/a> )?<img class="([^"]*)" src="\.\.\/([^"]+)" alt="([^"]*)"\/><\/p>/g, (_, place: string, others: string | undefined, back: string | undefined, classes: string, href: string, alt: string) => {
        // One with a caption is something to look at.
        const shown = isFigure ? undefined : small.get(href);
        const known = alt || escapeHtml(named.get(href) ?? numbers[Math.min(seen, numbers.length - 1)] ?? "");
        if (!known) nameless.push(href);
        const name = known || escapeHtml(described.get(href) ?? unnamed);
        seen += 1;
        if (shown?.isFigure && at > 0) parts[at - 1] = keptWithNext(parts[at - 1]!);
        // One of a note stands with its words.
        const align = shown?.side && place === "align-center" ? `align-${shown.side}` : place;
        return `<p class="${align}${others ?? ""}">${back ?? ""}<img class="${classes}${shown ? ` ${className(shown.width)}` : ""}" src="../${href}" alt="${name}"/></p>`;
      });
    }
  };
  for (let at = 0; at < parts.length; at += 1) {
    if (parts[at]!.startsWith("<div class=\"figure\"")) from = at;
    else if (from < 0) finish(at, at + 1, false);
    else if (parts[at] === "</div>") {
      finish(from, at, true);
      from = -1;
    }
  }
  return nameless;
}
