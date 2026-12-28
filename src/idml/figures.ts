import { isCaption, isPicture, isTitle, maybeCaption } from "../build/figures.js";
import { NOTE_TITLE } from "../build/footnotes.js";
import { isTablePicture } from "../build/images.js";
import { withClass } from "../build/page-breaks.js";
import { CAPTION, type Page } from "../build/pages.js";
import { escapeHtml, stripTags, unescapeHtml } from "../text/html.js";
import { fixText } from "../text/typo.js";
import { inLanguage, isChinese, isJapanese } from "../text/language.js";
import type { ImageRef } from "../types.js";
import { bodyLook } from "./headings.js";
import { mainOf } from "./lists.js";
import type { Plate } from "./plates.js";
import type { IdmlBook } from "./read.js";
import { KEPT, lengthName } from "./setting.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";

/** What stands for a word in a sentence, which nothing tells, is called. */
export const wordName = (language = "zh"): string => inLanguage(language, { hant: "圖片", hans: "图片", ja: "画像", other: "Picture" });
/** What a picture without a caption is called: by the title it is under and its place among those without one there, counted from 1. */
const pictureName = (title: string, place: number, language: string): string => {
  const number = `${inLanguage(language, { hant: "圖", hans: "图", ja: "図", other: "Image" })} ${place}`;
  return title ? `${title}${isChinese(language) || isJapanese(language) ? "\u3000" : " "}${number}` : number;
};

/** Counts the pictures without a caption under each title of the contents, which may go on over several pages. */
export class PictureNames {
  private count = 0;
  /** The files of those that nothing but the title names. */
  readonly unnamed = new Set<string>();

  /** `title` is that of the book, for what is before the first of its own; `known` are the pictures that have names, by their files. */
  constructor(private title: string, private readonly language = "zh", readonly known: ReadonlyMap<string, string> = new Map()) {}

  under(title: string): void {
    [this.title, this.count] = [title, 0];
  }

  next(href: string): string {
    this.count += 1;
    this.unnamed.add(href);
    return pictureName(this.title, this.count, this.language);
  }
}

/** A caption without its marks and the numbers of its notes, on one line. */
const plainCaption = (html: string): string => unescapeHtml(stripTags(html.replace(/<a [^>]*epub:type="noteref".*?<\/a>|<rt>.*?<\/rt>/gs, "").replace(/<br\s*\/?>/g, " "))).replace(/[ \t\n]+/g, " ").trim();
/** 「圖 3」 or 「Figure 2.1」 at the head of a caption. */
export const NUMBERED = /^[\s〈《【〔（(▲△▼▽◀▶]*((?:(?:譯者|作者|編者)?附?[圖图図]表?|照片|[圖图]片|相片|写真|Fig(?:ure|\.)?|Plate|Photo)\s*(?:\d+(?:[.\-–—－‧・]\d+)*|[一二三四五六七八九十]+)[a-z]?)/iu;
/** What a caption of several begins with to name its own picture, as 左上｜ or 前頁｜. */
const POSITION = /^[上下左右中前後后本對对頁页圖图]{1,3}\s*[｜|︱]/;

/** The caption of each of `count` pictures in one box: its own where as many are told apart by numbers or places, or else all there is. */
function captionsOf(count: number, lines: string[]): string[] {
  const own = lines.reduce<string[][]>((sum, line) => {
    if (!sum.length || NUMBERED.test(line) || POSITION.test(line)) sum.push([line]);
    else sum.at(-1)!.push(line);
    return sum;
  }, []);
  const each = own.length === count && own.every(([head]) => NUMBERED.test(head!) || POSITION.test(head!)) ? own : Array.from({ length: count }, () => lines);
  return each.map((said) => said.join(" "));
}

/** What stands between two pictures that go in no one box, until they are in theirs. */
export const PARTED = "<!-- parted -->";

/** The first of each pair is before the other on a page, and so are their pictures. */
const PAIRS = [["上", "下"], ["左", "右"], ["前", "後"], ["前", "后"]] as const;
const isInOrder = (heads: string[]): boolean => PAIRS.every(([one, other]) => { const [first, second] = [one, other].map((sign) => heads.findIndex((head) => head.includes(sign))) as [number, number]; return first < 0 || second < 0 || first <= second; });

/** Puts what each line of a caption says of one of the pictures above it, by its place on the page, right after that one. */
export function pairCaptions(pages: { parts: string[] }[]): void {
  for (const { parts } of pages) {
    for (let at = 0; at < parts.length; at += 1) {
      let from = at;
      while (isPicture(parts[from])) from += 1;
      const count = from - at;
      let end = from;
      while (isCaption(parts[end])) end += 1;
      const lines = parts.slice(from, end);
      const starts = lines.flatMap((line, i) => (POSITION.test(plainCaption(line)) ? [i] : []));
      if (count > 1 && starts[0] === 0 && starts.length === count && isInOrder(starts.map((i) => POSITION.exec(plainCaption(lines[i]!))![0]))) parts.splice(at, end - at, ...parts.slice(at, from).flatMap((picture, i) => [picture, ...lines.slice(starts[i], starts[i + 1])]));
      at = Math.max(at, end - 1);
    }
  }
}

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
export const keptWithNext = (part: string): string => (/^<p[ >]/.test(part) && !new RegExp(`^<p class="[^"]*\\b${KEPT}\\b`).test(part) ? withClass(part, KEPT) : part);

/** Words so few are those of a signature, a seal or a code, not of a diagram, which must stay legible. */
const FEW_WORDS = 12;
const fewWords = (text: string): boolean => (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) <= FEW_WORDS;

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

/**
 * How the small pictures are shown, by their files: signatures, seals and codes. What has many words in it is not made small,
 * nor one that shares its page with another, which may be a group, unless it is a code or stands in the text.
 */
export function smallPictures(book: IdmlBook, images: ReadonlyMap<string, ImageRef>, plates: Plate[]): Map<string, Shown> {
  const { size } = bodyLook(book.infos);
  const { usual, on } = columnsOf(book);
  const out = new Map<string, Shown>();
  if (!size || !usual) return out;
  const look = ({ href, isTurned }: ImageRef, page: number, box: Box, isFigure?: true): void => {
    const width = isTurned ? box.y1 - box.y0 : box.x1 - box.x0;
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
  for (const [id, image] of images) {
    const graphic = book.pictures.get(id);
    if (graphic && graphic.pages.length === 1 && (graphic.isInText || image.isCode || CODE.test(graphic.file) || isAlone(graphic.page))) look(image, graphic.page, graphic.box, graphic.isFigure);
  }
  for (const { image, page, box, isFull, words } of own) {
    const said = words.map((index) => textOf(book.paragraphs[index]!)).join(" ");
    if (!isFull && fewWords(said) && (image.isCode || CODE.test(said) || isAlone(page))) look(image, page, box);
  }
  return out;
}

const className = (width: number): string => `wide-${lengthName(width)}`;

/** The rules of the widths that small pictures have in `html`, as one with a caption has none. */
export const widthsCss = (small: Iterable<Shown>, html: string): string =>
  [...new Set([...small].map(({ width }) => width))].filter((width) => html.includes(`${className(width)}"`)).sort((a, b) => a - b).map((width) => `img.fit.${className(width)} { width: ${width}em; height: auto; }\n`).join("");

/** A picture under the first line of a note, which stands where the later lines of its words do, as the first line hangs out to the left. */
const NOTE_PICTURE = "note-picture";
export const notePictureCss = (html: string): string => (html.includes(NOTE_PICTURE) ? `div.footnote > p.${NOTE_PICTURE} { text-indent: 0; }\n` : "");

/** What print calls the notes, over them and no larger, and on the page of the first. */
export const noteTitleCss = (html: string): string => (html.includes(`<p class="${NOTE_TITLE}"`) ? `div.endnote > p.${NOTE_TITLE} { font-weight: bold; text-indent: 0; padding: 0 0 0.2em; padding-inline-start: 0; padding-block-end: 0.2em; page-break-after: avoid; break-after: avoid; }\n` : "");

/** The line of a picture, with what is before it in a note, but for a table, which is described by its words. */
const PICTURE_LINE = /<p class="(align-center|word-wrap-break-word)( [^"]*)?">(<a href="#back_note_[^>]*>[^<]*<\/a> )?<img class="([^"]*)" src="\.\.\/([^"]+)" alt="[^"]*"\/><\/p>/g;

/** A table set as a picture. */
const TABLE_ALT = /(<img data-table="[^>]* alt=")[^"]*(")/;
/** What stands beside a table and is no title of it: where its facts are from, their unit, a note or a credit. */
const BESIDE_TABLE = /^[（(*＊※]?\s*(?:(?:資料|资料|圖片|图片|表格)?\s*(?:來源|来源|出處|出处)|(?:計量|计量)?(?:單位|单位)|[備备附]?[註注]\d*|說明|说明|攝影|摄影|製表|制表|sources?|units?|notes?)\s*[：:｜|]/i;
export const isTableTitle = (text: string): boolean => !BESIDE_TABLE.test(text);

/** The table at `at` described by the caption in its box or by the title with a number right above it, or right under it and of no other, where it has one, and not by all its words. */
function withTableCaption(parts: string[], at: number, inBox: string[]): string {
  const isOfNext = isTablePicture(parts[at + 2] ?? "");
  const titleAt = (i: number): string | undefined => [parts[i] ?? ""].filter((part) => /^<p\b/.test(part)).map(plainCaption).find((text) => isTitle(text) && maybeCaption(text));
  const above = titleAt(at - 1);
  if (above) parts[at - 1] = keptWithNext(parts[at - 1]!);
  const said = inBox.some(isTableTitle) ? inBox.join(" ") : (above ?? (isOfNext ? undefined : titleAt(at + 1)));
  return said ? parts[at]!.replace(TABLE_ALT, (_, before: string, after: string) => `${before}${escapeHtml(said)}${after}`) : parts[at]!;
}

/** A number after which a caption goes on, as a sentence about the picture does not. */
const AFTER_NUMBER = /^\s*(?:[：:．.、|｜／/\u3000 )）]|$)/;

/** What is printed right over the picture at `at` as its caption, begun with its number, where that is not of a picture above it. */
function captionOver(parts: string[], at: number): string | undefined {
  const [before, line] = [parts[at - 2] ?? "", parts[at - 1] ?? ""];
  if (!/^<p\b/.test(line) || line.includes("<img") || before.includes("<img")) return undefined;
  const text = plainCaption(line);
  const number = NUMBERED.exec(text)?.[0];
  return number && AFTER_NUMBER.test(text.slice(number.length)) && maybeCaption(text) ? text : undefined;
}

/** Gives the pictures of a page their size and side in print, and describes each by its caption, or else by the title it is under. */
export function finishPictures({ parts, subnav }: Pick<Page, "parts" | "subnav">, small: ReadonlyMap<string, Shown>, names: PictureNames): void {
  let from = -1;
  const finish = (first: number, end: number, isFigure: boolean): void => {
    const own = parts.slice(first, end);
    const lines = own.filter((part) => CAPTION.test(part.trim())).map(plainCaption).filter(Boolean);
    const captions = lines.length ? captionsOf(own.reduce((sum, part) => sum + [...part.matchAll(PICTURE_LINE)].length, 0), lines) : [];
    let seen = 0;
    for (let at = first; at < end; at += 1) {
      if (isTablePicture(parts[at]!)) parts[at] = withTableCaption(parts, at, lines);
      parts[at] = parts[at]!.replace(PICTURE_LINE, (_, place: string, others: string | undefined, back: string | undefined, classes: string, href: string) => {
        // One with a caption is something to look at.
        const shown = isFigure ? undefined : small.get(href);
        const over = isFigure || back ? undefined : captionOver(parts, at);
        if (over) parts[at - 1] = keptWithNext(parts[at - 1]!);
        const name = escapeHtml(names.known.get(href) ?? captions[seen] ?? over ?? names.next(href));
        seen += 1;
        if (shown?.isFigure && at > 0) parts[at - 1] = keptWithNext(parts[at - 1]!);
        // One of a note stands with its words.
        const align = shown?.side && place === "align-center" ? `align-${shown.side}` : place;
        const inNote = place === "word-wrap-break-word" && !back ? ` ${NOTE_PICTURE}` : "";
        return `<p class="${align}${others ?? ""}${inNote}">${back ?? ""}<img class="${classes}${shown ? ` ${className(shown.width)}` : ""}" src="../${href}" alt="${name}"/></p>`;
      });
    }
  };
  for (let at = 0; at < parts.length; at += 1) {
    const title = subnav.find(({ id }) => parts[at]!.includes(`id="${id}"`));
    if (title) names.under(fixText(title.title).text);
    if (parts[at]!.startsWith("<div class=\"figure\"")) from = at;
    else if (from < 0) finish(at, at + 1, false);
    else if (parts[at] === "</div>") {
      finish(from, at, true);
      from = -1;
    }
  }
}
