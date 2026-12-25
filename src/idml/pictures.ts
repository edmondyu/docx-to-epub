import type { PdfSource } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { areaOf, clipped, likeness, overlap, shifted, type Layout } from "./layout.js";
import { append } from "./lists.js";
import { lettersOf, type Place, type PrintedPage } from "./print.js";
import { notesOf, textOf, type Stories } from "./stories.js";
import type { Box, Graphic, StoryPara } from "./types.js";

type Reason = "not-in-pdf" | "spread" | "full-page" | "text-over" | "composite" | "decoration" | "tiny";

export interface SkippedPicture {
  reason: Reason;
  /** The page's name in InDesign, and its number in the PDF, null when it has none. */
  page: string;
  number: number | null;
  file: string;
}

const FULL_PAGE = 0.75;
/** A picture on this many pages, from one file, decorates them. */
const REPEATED = 3;
/** Of its page, a repeated picture that takes less than this decorates it. */
const SMALL = 0.08;
/** Smaller on both sides than this, in points, it is an ornament. */
const TINY = 40;
/** A thread this long is the running text. */
const LONG = 3;
/** What two boxes may share where they only touch. */
const TOUCHING = 0.03;

/** Text this near a picture's edge, such as a folio under it, is not on it. */
const EDGE = 6;

/** Letters stand this far out of their frame at most, in points. */
export const OUT = 12;

const within = ({ x0, y0, x1, y1 }: Box, x: number, y: number, edge = EDGE): boolean => x > x0 + edge && x < x1 - edge && y > y0 + edge && y < y1 - edge;

/** Where a graphic lies as seen from a page, which may be the other one of its spread. */
function boxOn({ pages }: Layout, { box, page: main }: Pick<Graphic, "box" | "page">, page: number): Box {
  return shifted(box, pages[main]!.left - pages[page]!.left, pages[main]!.top - pages[page]!.top);
}

/** Boxes this alike are of one picture. */
const SAME = 0.6;

/** What shows of each image of a page. The PDF gives one pasted into a smaller shape whole, and each is of one graphic at most. */
export function shownBoxes(images: Box[], graphics: Pick<Graphic, "box" | "whole">[]): Box[] {
  const pairs = images
    .flatMap((image, i) => graphics.map((graphic) => ({ i, graphic, like: Math.max(likeness(image, graphic.box), graphic.whole ? likeness(image, graphic.whole) : 0) })))
    .filter(({ like }) => like >= SAME)
    .sort((a, b) => b.like - a.like);
  const out = [...images];
  const [placed, used] = [new Set<number>(), new Set<unknown>()];
  for (const { i, graphic } of pairs) {
    if (placed.has(i) || used.has(graphic)) continue;
    placed.add(i);
    used.add(graphic);
    if (graphic.whole) out[i] = graphic.box;
  }
  return out;
}

/** Letters not found are elsewhere when they are this many times those printed where they should be. */
const MISSING = 1.2;

/** Tells the pictures that stand on their own, which can be cut out of the PDF, from all that take judgement. */
export function sortPictures({ layout, print, offset, stories, flow = [] }: { layout: Layout; print: PrintedPage[]; offset: number; stories: Stories; flow?: { story: string; page: number; place: Place | null; inlines: StoryPara["inlines"] }[] }): { single: Graphic[]; skipped: SkippedPicture[] } {
  const single: Graphic[] = [];
  const skipped: SkippedPicture[] = [];
  const pagesOf = new Map<string, Set<number>>();
  for (const { file, page } of layout.graphics) if (file) pagesOf.set(file, (pagesOf.get(file) ?? new Set()).add(page));

  /** The pages of each story's frames. */
  const threads = new Map<string, number[]>();
  for (const { story, page } of layout.frames) append(threads, story, page);
  const isOutlined = (story: string): boolean =>
    (stories.paragraphs.get(story) ?? []).some((para) => {
      const letters = lettersOf(textOf(para));
      return letters !== "" && !threads.get(story)!.some((page) => print[page + offset]?.letters.includes(letters.slice(0, 8)));
    });
  // The frames of the running text go on behind pictures, so there it takes a page none of whose paragraphs are found.
  const isOutlinedOn = (story: string, page: number): boolean => {
    if (threads.get(story)!.length < LONG) return isOutlined(story);
    const own = flow.filter((para) => para.story === story);
    const next = own.findIndex((para) => para.place && para.page >= page);
    if (own[next]?.page === page) return false;
    // Those lost between what is found before the page and after it may be on it, unless print has as many there in other words.
    const before = (next < 0 ? own : own.slice(0, next)).reverse();
    const last = before.findIndex((para) => para.place);
    const lengthOf = (para: (typeof own)[number]): number => lettersOf(textOf(para)).length;
    const lost = before.slice(0, last < 0 ? undefined : last).reduce((sum, para) => sum + lengthOf(para), 0);
    const pages = threads.get(story)!.map((one) => one + offset);
    const from = before[last]?.place ? { ...before[last].place, at: before[last].place.at + lengthOf(before[last]) } : { page: Math.min(...pages), at: 0 };
    const to = own[next]?.place ?? { page: Math.max(...pages) + 1, at: 0 };
    // Only what is printed in its own frames may be of it, and the notes there are not.
    let printed = 0;
    for (let at = Math.max(0, from.page); at <= Math.min(to.page, print.length - 1); at += 1) {
      const frames = layout.frames.filter((one) => one.story === story && one.page === at - offset);
      const { x, y } = print[at]!;
      for (let i = at === from.page ? from.at : 0; i < (at === to.page ? to.at : x.length); i += 1) if (frames.some(({ box }) => within(box, x[i]!, y[i]!, -OUT))) printed += 1;
    }
    const noted = own.filter(({ place }) => place && place.page >= from.page && place.page <= to.page).flatMap(notesOf).flatMap((id) => stories.notes.get(id) ?? []).reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0);
    return lost > MISSING * Math.max(0, printed - noted);
  };

  for (const graphic of layout.graphics) {
    const { box, page, pages, file } = graphic;
    const { name, width, height } = layout.pages[page]!;
    const printed = print[page + offset];
    const visible = { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(width, box.x1), y1: Math.min(height, box.y1) };
    const others = layout.graphics.filter((other) => other !== graphic && other.pages.includes(page)).map((other) => boxOn(layout, other, page));
    const crosses = (other: Box): boolean => overlap(visible, other) > TOUCHING * Math.min(areaOf(visible), areaOf(other));
    const hasText =
      printed?.x.some((x, i) => within(visible, x, printed.y[i]!)) ||
      // Words outlined for print are only in the InDesign file.
      layout.frames.some((frame) => frame.page === page && crosses(frame.box) && isOutlinedOn(frame.story, page));
    const reason: Reason | null =
      !printed ? "not-in-pdf"
      : pages.length > 1 ? "spread"
      : (pagesOf.get(file)?.size ?? 0) >= REPEATED && areaOf(visible) < SMALL * width * height ? "decoration"
      : visible.x1 - visible.x0 < TINY && visible.y1 - visible.y0 < TINY ? "tiny"
      : areaOf(visible) >= FULL_PAGE * width * height ? "full-page"
      : hasText ? "text-over"
      : others.some(crosses) ? "composite"
      : null;
    if (reason) skipped.push({ reason, page: name, number: printed?.number ?? null, file });
    else single.push({ ...graphic, box: visible });
  }
  return { single, skipped };
}

/** Of a page, what a picture must take at the least to be told of. */
const NOTICED = 0.01;
const DRAWINGS = 10;
/** What shows of the next page's picture where the two meet is narrower than this, in points. */
const STRIP = 24;

export interface StrayPicture {
  /** The page of the PDF, counted from 1. */
  number: number;
  kind: string;
}

/** The pages of the PDF with pictures the InDesign file has no placed picture for, such as a logo drawn in it. */
export async function strayPictures({ layout, print, offset, pdf, paragraphs }: { layout: Layout; print: PrintedPage[]; offset: number; pdf: PdfSource; paragraphs: { page: number; place: unknown; inlines: StoryPara["inlines"] }[] }): Promise<StrayPicture[]> {
  if (!pdf.pictures) return [];
  // Words turned into outlines are drawings too.
  const outlined = new Set(paragraphs.filter((para) => !para.place && lettersOf(textOf(para))).map(({ page }) => page + offset));
  const pages = new Map<number, string>();
  /** Small pictures by their size: one on many pages decorates them. */
  const small = new Map<string, number[]>();
  /** Likewise what is drawn in a path or a few. */
  const alone = new Map<string, number[]>();
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const { images, drawings } = await pdf.pictures(number);
    print.forEach((printed, at) => {
      const page = layout.pages[at - offset];
      if (printed.number !== number || !page) return;
      const onPage = ([x0, y0, x1, y1]: number[]): Box => {
        const [left, top] = [printed.view[0]! + printed.left, printed.view[3]! - printed.top];
        return { x0: Math.max(0, x0! - left), y0: Math.max(0, top - y1!), x1: Math.min(page.width, x1! - left), y1: Math.min(page.height, top - y0!) };
      };
      const known = layout.graphics.filter(({ pages: own }) => own.includes(at - offset)).map(({ page: on, box, whole }) => {
        const boxHere = (one: Box): Box => clipped(boxOn(layout, { page: on, box: one }, at - offset), { x0: 0, y0: 0, x1: page.width, y1: page.height });
        return { box: boxHere(box), ...(whole && { whole: boxHere(whole) }) };
      });
      const isStray = (box: Box): boolean => areaOf(box) > 0 && !known.some((one) => overlap(one.box, box) > 0.5 * areaOf(box));
      const whole = page.width * page.height;
      const stray = shownBoxes(images.map(onPage), known).filter((box) => areaOf(box) > NOTICED * whole && Math.min(box.x1 - box.x0, box.y1 - box.y0) > STRIP && isStray(box));
      for (const box of stray) {
        const size = `${Math.round(box.x1 - box.x0)}×${Math.round(box.y1 - box.y0)}`;
        if (areaOf(box) < SMALL * whole) append(small, size, number);
        else pages.set(number, "圖片");
      }
      const lines = outlined.has(at) ? [] : drawings.map(onPage).filter((box) => isStray(box) && !printed.x.some((x, i) => x >= box.x0 - 2 && x <= box.x1 + 2 && printed.y[i]! >= box.y0 - 2 && printed.y[i]! <= box.y1 + 2));
      if (lines.length < DRAWINGS) for (const box of lines.filter((one) => areaOf(one) > NOTICED * whole)) {
        if (areaOf(box) < SMALL * whole) append(alone, `${Math.round(box.x1 - box.x0)}×${Math.round(box.y1 - box.y0)}`, number);
        else if (!pages.has(number)) pages.set(number, "圖形或標誌");
      }
      const drawn = lines.length >= DRAWINGS && areaOf({ x0: Math.min(...lines.map(({ x0 }) => x0)), y0: Math.min(...lines.map(({ y0 }) => y0)), x1: Math.max(...lines.map(({ x1 }) => x1)), y1: Math.max(...lines.map(({ y1 }) => y1)) }) > NOTICED * whole;
      if (drawn && !pages.has(number)) pages.set(number, "圖形或標誌");
    });
  }
  for (const numbers of small.values()) if (new Set(numbers).size < REPEATED) for (const number of numbers) pages.set(number, "圖片");
  for (const numbers of alone.values()) if (new Set(numbers).size < REPEATED) for (const number of numbers) if (!pages.has(number)) pages.set(number, "圖形或標誌");
  return [...pages].sort(([a], [b]) => a - b).map(([number, kind]) => ({ number, kind }));
}

/** The pictures only the PDF has, for someone to look at on its page. */
export function strayItems(stray: StrayPicture[]): ReportItem[] {
  if (!stray.length) return [];
  return [{
    level: "yellow", code: "pdf-only-picture", message: `PDF 有 ${stray.length} 頁的圖沒有放入 EPUB，請按頁碼核對；如需要，請自行補圖`,
    detail: stray.map(({ number, kind }) => `PDF 第 ${number} 頁：${kind}`).join("\n"), pages: stray.map(({ number }) => number),
  }];
}

const CAPTION_CHARS = 200;
const CAPTION_GAP = 30;
/** Of two pictures a caption is as near to, it belongs to the one above. */
const BESIDE = 5;

/** The words in a frame of their own that stand by a picture. */
export function captionOf<T extends { box: Box; paragraphs: StoryPara[] }>(picture: Box, frames: T[]): T | null {
  let best: { frame: T; gap: number } | null = null;
  for (const frame of frames) {
    const { box, paragraphs } = frame;
    const text = paragraphs.map(textOf).join("").trim();
    if (!text || text.length > CAPTION_CHARS) continue;
    const across = Math.min(picture.x1, box.x1) - Math.max(picture.x0, box.x0);
    const down = Math.min(picture.y1, box.y1) - Math.max(picture.y0, box.y0);
    const isBelow = across > 0.5 * Math.min(box.x1 - box.x0, picture.x1 - picture.x0) && box.y0 >= picture.y0 + (picture.y1 - picture.y0) / 2;
    const isBeside = down > 0.5 * Math.min(box.y1 - box.y0, picture.y1 - picture.y0);
    const gap = isBelow ? Math.max(0, -down) : Math.max(0, -across) + BESIDE;
    if (!isBelow && !isBeside) continue;
    if (gap <= CAPTION_GAP && (!best || gap < best.gap)) best = { frame, gap };
  }
  return best?.frame ?? null;
}

const WHY: Record<Reason, string> = {
  "not-in-pdf": "PDF 沒有這一頁",
  spread: "跨頁圖",
  "full-page": "整頁圖",
  "text-over": "圖上有文字",
  composite: "幾幅圖重疊",
  decoration: "多頁重複的圖案",
  tiny: "細小圖案",
};

/** What was not cut out, for someone to look at on its page. */
export function skippedItems(skipped: SkippedPicture[]): ReportItem[] {
  if (!skipped.length) return [];
  const pages = [...new Set(skipped.flatMap(({ number }) => number ?? []))].sort((a, b) => a - b);
  return [{
    level: "yellow",
    code: "pictures-skipped",
    message: `有 ${skipped.length} 個圖片物件沒有放入 EPUB，請按頁碼核對；如需要，請自行補圖`,
    detail: skipped.map(({ reason, page, number, file }) => `${number === null ? `INDD 第 ${page} 頁` : `PDF 第 ${number} 頁`}：${WHY[reason]}${file ? `（${file}）` : ""}`).join("\n"),
    pages,
  }];
}
