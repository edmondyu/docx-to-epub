import type { PdfPictures } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { areaOf, around, boxOn, clipped, fromPdf, likeness, overlap, shifted, type Layout } from "./layout.js";
import type { Drawn } from "./lettering.js";
import { append, pagesOf } from "./lists.js";
import { lettersOf, usualSize, type Place, type PrintedPage } from "./print.js";
import { notesOf, textOf, type Stories } from "./stories.js";
import type { Box, Graphic, StoryPara } from "./types.js";
import { REPEATED, sizeOf, sortLeftovers, unfoundPages, type Leftovers, type Mark, type Split } from "./untold.js";

type Reason = "not-in-pdf" | "spread" | "full-page" | "text-over" | "composite" | "decoration" | "tiny";

export interface SkippedPicture {
  reason: Reason;
  /** The page's name in InDesign, and its number in the PDF, null when it has none. */
  page: string;
  number: number | null;
  /** The numbers of the other pages it goes on over. */
  others?: number[];
  file: string;
  /** Its page in the layout, and what shows of it there. */
  at: { page: number; box: Box };
}

const FULL_PAGE = 0.75;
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

/** The images of a page of the PDF as far as they show, from the top left of it. */
export function shownImages({ layout, print, offset }: { layout: Layout; print: PrintedPage[]; offset: number }, number: number, images: number[][]): Box[] {
  const halves = print.flatMap((printed, at) => (printed.number === number ? [{ printed, on: at - offset }] : []));
  if (!halves.length) return [];
  const usual = usualSize(layout.pages);
  const trim = halves.map(({ printed: { left, top }, on }) => { const { width, height } = layout.pages[on] ?? usual; return { x0: left, y0: top, x1: left + width, y1: top + height }; }).reduce(around);
  const graphics = layout.graphics.flatMap((graphic) => {
    // The part of it that is on this page may be the smaller.
    const half = halves.find(({ on }) => on === graphic.page) ?? halves.find(({ on }) => graphic.pages.includes(on) || graphic.bled?.includes(on));
    if (!half) return [];
    const { left, top } = half.printed;
    const here = (box: Box): Box => clipped(shifted(boxOn(layout, { page: graphic.page, box }, half.on), left, top), trim);
    return [{ box: here(graphic.box), ...(graphic.whole && { whole: here(graphic.whole) }) }];
  });
  return shownBoxes(images.map((box) => clipped(fromPdf(box, halves[0]!.printed.view), trim)), graphics);
}

/** Letters not found are elsewhere when they are this many times those printed where they should be. */
const MISSING = 1.2;

/** Whether pages lie side by side with nothing between, so that what goes over them can be put together. */
function areJoined({ pages }: Layout, own: number[]): boolean {
  const sides = own.map((at) => pages[at]!).sort((a, b) => a.left - b.left);
  return sides.every((page, i) => !i || (Math.abs(page.top - sides[i - 1]!.top) < 1 && Math.abs(page.height - sides[i - 1]!.height) < 1 && Math.abs(page.left - sides[i - 1]!.left - sides[i - 1]!.width) < 1));
}

/** A picture set anew keeps its shape but for this share of it, and takes this much of its page. */
const SHAPE = 0.05;
const RESET_LEAST = 0.4;

/** Pictures over a whole spread that the PDF has on one page of its own, made smaller to go on it, as a fold-out has. The other page is one it lacks. */
export function resetPictures({ layout, print, offset, found }: { layout: Layout; print: PrintedPage[]; offset: number; found: PdfPictures[] }): Map<string, Graphic> {
  // Not those past its end.
  const isLacking = (on: number): boolean => on + offset >= 0 && on + offset < print.length && !print[on + offset];
  const out = new Map<string, Graphic>();
  for (const graphic of layout.graphics) {
    const own = [...new Set([graphic.page, ...graphic.pages])];
    const there = own.filter((on) => print[on + offset]);
    if (there.length !== 1 || own.length < 2 || !own.every((on) => on === there[0] || isLacking(on)) || !areJoined(layout, own)) continue;
    const page = there[0]!;
    const { number, view } = print[page + offset]!;
    if (print.filter((one) => one.number === number).length > 1) continue;
    const { box } = graphic;
    const shapeOf = (one: Box): number => Math.log((one.x1 - one.x0) / (one.y1 - one.y0));
    const [x0, y0, x1, y1] = view as [number, number, number, number];
    const alike = (found[number - 1]?.images ?? []).map((one) => fromPdf(one, view)).filter((one) => areaOf(one) >= RESET_LEAST * (x1 - x0) * (y1 - y0)).filter((one) => Math.abs(shapeOf(one) - shapeOf(box)) <= SHAPE);
    if (alike.length !== 1) continue;
    const { width, height } = layout.pages[page]!;
    out.set(graphic.id, { ...graphic, page, pages: [page], box: clipped(boxOn(layout, graphic, page), { x0: 0, y0: 0, x1: width, y1: height }), reset: { number, box: alike[0]! } });
  }
  return out;
}

/** Tells the pictures that stand on their own, which can be cut out of the PDF, from all that take judgement. */
export function sortPictures({ layout, print, offset, stories, flow = [], isHidden = (): boolean => false, isInCaption = (): boolean => false, isPhoto = (): boolean => false, reset = new Map() }: { reset?: ReadonlyMap<string, Graphic>; layout: Layout; print: PrintedPage[]; offset: number; stories: Stories; isHidden?: (page: number, i: number) => boolean; isInCaption?: (page: number, i: number) => boolean; isPhoto?: (page: number, box: Box) => boolean; flow?: { story: string; page: number; place: Place | null; inlines: StoryPara["inlines"] }[] }): { single: Graphic[]; skipped: SkippedPicture[] } {
  const single: Graphic[] = [];
  const skipped: SkippedPicture[] = [];
  const pagesOf = new Map<string, Set<number>>();
  for (const { source, page } of layout.graphics) if (source) pagesOf.set(source, (pagesOf.get(source) ?? new Set()).add(page));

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
      const { x, y } = print[at] ?? { x: [], y: [] };
      for (let i = at === from.page ? from.at : 0; i < (at === to.page ? to.at : x.length); i += 1) if (frames.some(({ box }) => within(box, x[i]!, y[i]!, -OUT))) printed += 1;
    }
    const noted = own.filter(({ place }) => place && place.page >= from.page && place.page <= to.page).flatMap(notesOf).flatMap((id) => stories.notes.get(id) ?? []).reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0);
    return lost > MISSING * Math.max(0, printed - noted);
  };

  for (const graphic of layout.graphics) {
    const anew = reset.get(graphic.id);
    if (anew) {
      single.push(anew);
      continue;
    }
    const { page, pages, file, source } = graphic;
    const { label, width, height } = layout.pages[page]!;
    const printed = print[page + offset];
    /** What shows of it on each of its pages, from the top left of that page. */
    const parts = pages.map((on) => ({ on, seen: clipped(boxOn(layout, graphic, on), { x0: 0, y0: 0, x1: layout.pages[on]!.width, y1: layout.pages[on]!.height }) })).filter(({ seen }) => areaOf(seen) > 0);
    const visible = parts.map(({ on, seen }) => boxOn(layout, { page: on, box: seen }, page)).reduce(around);
    const crossesOn = (on: number, seen: Box) => (other: Box): boolean => overlap(seen, other) > TOUCHING * Math.min(areaOf(seen), areaOf(other));
    const isSpread = parts.length > 1;
    let isUnderCaption = false;
    const hasText = parts.some(({ on, seen }) => {
      const own = print[on + offset];
      const over = [...(own?.x.keys() ?? [])].filter((i) => within(seen, own!.x[i]!, own!.y[i]!) && !isHidden(on + offset, i));
      // No one is asked about a spread, so a caption printed over it is taken off here.
      const isCaption = isSpread && over.length > 0 && over.every((i) => isInCaption(on + offset, i)) && parts.every((part) => isPhoto(part.on + offset, part.seen));
      isUnderCaption ||= isCaption;
      return (over.length > 0 && !isCaption) ||
        // Words outlined for print are only in the InDesign file.
        layout.frames.some((frame) => frame.page === on && crossesOn(on, seen)(frame.box) && isOutlinedOn(frame.story, on));
    });
    const isCrossed = parts.some(({ on, seen }) => layout.graphics.some((other) => other !== graphic && other.pages.includes(on) && crossesOn(on, seen)(boxOn(layout, other, on))));
    const reason: Reason | null =
      !printed ? "not-in-pdf"
      : !areJoined(layout, parts.map(({ on }) => on)) || parts.some(({ on }) => !print[on + offset]) ? "spread"
      : (pagesOf.get(source ?? "")?.size ?? 0) >= REPEATED && areaOf(visible) < SMALL * width * height ? "decoration"
      : visible.x1 - visible.x0 < TINY && visible.y1 - visible.y0 < TINY ? "tiny"
      // One over a whole spread with no words on it is there to be seen, but a page may have a ground alone, and so may a spread that shares it.
      : areaOf(visible) >= FULL_PAGE * width * height && !(isSpread && (!source || pagesOf.get(source)!.size === 1)) ? "full-page"
      : hasText ? "text-over"
      : isCrossed ? "composite"
      : null;
    const others = parts.flatMap(({ on }) => print[on + offset]?.number ?? []).filter((number) => number !== printed?.number);
    if (reason) skipped.push({ reason, page: label, number: printed?.number ?? null, ...(others.length && { others }), file, at: { page, box: visible } });
    else single.push({ ...graphic, pages: parts.map(({ on }) => on), box: visible, ...(isUnderCaption ? { isUnderCaption } : {}) });
  }
  return { single, skipped };
}

/** Of a page, what a picture must take at the least to be told of. */
const NOTICED = 0.01;
const DRAWINGS = 10;
/** What shows of the next page's picture where the two meet is narrower than this, in points. */
const STRIP = 24;

/** The kind of what is too small for its size alone to tell of it. */
export const SLIGHT = "細小圖形";

export interface StrayPicture {
  /** The page of the PDF, counted from 1. */
  number: number;
  kind: string;
}

/** What the PDF has that the InDesign file has no placed picture for. */
export interface Stray {
  /** The pages with pictures, such as a logo drawn in it. */
  stray: StrayPicture[];
  /** Lettering that is drawn as shapes, where neither file has it as text. */
  lettering: Mark[];
  /** Frames, repeated ornaments and specks, which are taken for no picture. */
  ornaments: Mark[];
}

/** Finds what only the PDF has, so that nothing it shows is left out untold. */
export async function strayPictures({ layout, print, offset, paragraphs, found, split }: { split: Split; layout: Layout; print: PrintedPage[]; offset: number; found: PdfPictures[]; paragraphs: { page: number; story: string; place: unknown; inlines: StoryPara["inlines"] }[] }): Promise<Stray> {
  if (!found.length) return { stray: [], lettering: [], ornaments: [] };
  // Words turned into outlines are drawings too.
  const outlined = new Set(paragraphs.filter((para) => !para.place && lettersOf(textOf(para))).map(({ page }) => page + offset));
  const isUnfound = unfoundPages(paragraphs, layout.frames, (page) => print[page + offset]?.letters ?? "");
  const leftovers: Leftovers[] = [];
  const pages = new Map<number, string>();
  /** Small pictures by their size: the same one on many pages decorates them. */
  const small = new Map<string, Mark[]>();
  /** Likewise what is drawn in a path or a few. */
  const alone = new Map<string, Mark[]>();
  for (let number = 1; number <= found.length; number += 1) {
    const { images, drawings, parts, rules } = found[number - 1]!;
    print.forEach((printed, at) => {
      if (printed.number !== number) return;
      // One only the PDF has, such as a cover, is as large as the rest.
      const page = layout.pages[at - offset] ?? usualSize(layout.pages);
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
      const unknown = shownBoxes(images.map(onPage), known).filter(isStray);
      const stray = unknown.filter((box) => areaOf(box) > NOTICED * whole && Math.min(box.x1 - box.x0, box.y1 - box.y0) > STRIP);
      for (const box of stray) {
        if (areaOf(box) < SMALL * whole) append(small, sizeOf(box), { number, box: shifted(box, printed.left, printed.top) });
        else pages.set(number, "圖片");
      }
      const hasLetters = (box: Box): boolean => printed.x.some((x, i) => x >= box.x0 - 2 && x <= box.x1 + 2 && printed.y[i]! >= box.y0 - 2 && printed.y[i]! <= box.y1 + 2);
      const drawn = drawings.map((one, i): Drawn => ({ box: onPage(one), parts: parts?.[i] ?? 1 })).filter(({ box }) => areaOf(box) > 0);
      const lettered = new Set(drawn.filter(({ box }) => hasLetters(box)));
      const bare = drawn.filter((one) => !lettered.has(one));
      const strokes = outlined.has(at) ? [] : bare.map(({ box }) => box).filter(isStray);
      if (strokes.length < DRAWINGS) for (const box of strokes.filter((one) => areaOf(one) > NOTICED * whole)) {
        if (areaOf(box) < SMALL * whole) append(alone, sizeOf(box), { number, box: shifted(box, printed.left, printed.top) });
        else if (!pages.has(number)) pages.set(number, "圖形或標誌");
      }
      const isDrawn = strokes.length >= DRAWINGS && areaOf(strokes.reduce(around)) > NOTICED * whole;
      if (isDrawn && !pages.has(number)) pages.set(number, "圖形或標誌");

      leftovers.push({
        number, left: printed.left, top: printed.top, area: whole, bare, isStray, hasLetters,
        lettered: [...lettered].map(({ box }) => box).filter(isStray),
        images: unknown.filter((box) => !stray.includes(box)),
        plain: (rules ?? []).map(onPage).filter((box) => box.x1 >= box.x0 && box.y1 >= box.y0),
        // Words the InDesign file has are in the book, however they are printed.
        said: layout.frames.filter(({ story, page: on }) => on === at - offset && isUnfound(story, on)).map(({ box }) => box),
      });
    });
  }
  const tellAs = (kind: string) => ({ number }: Mark): void => {
    if (!pages.has(number)) pages.set(number, kind);
  };
  const { lettering, slight, ornaments } = await sortLeftovers(leftovers, split, [
    { byName: small, once: ({ number }): void => void pages.set(number, "圖片") },
    { byName: alone, once: tellAs("圖形或標誌") },
  ]);
  slight.forEach(tellAs(SLIGHT));
  return {
    stray: [...pages].sort(([a], [b]) => a - b).map(([number, kind]) => ({ number, kind })),
    lettering, ornaments,
  };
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
export const CAPTION_GAP = 30;
/** Of two pictures a caption is as near to, it belongs to the one above. */
const BESIDE = 5;

/** Whether a frame has words, and no more than a caption does. */
export const isShort = ({ paragraphs }: { paragraphs: StoryPara[] }): boolean => {
  const { length } = paragraphs.map(textOf).join("").trim();
  return length > 0 && length <= CAPTION_CHARS;
};

/** A picture as on the page where its caption is, when it goes on to another page and has none on its own. */
export function byCaption(graphic: Graphic, layout: Layout, framesOn: (page: number) => { box: Box; paragraphs: StoryPara[] }[]): Graphic {
  const own = [graphic.page, ...graphic.pages.filter((on) => on !== graphic.page)].map((page) => ({ ...graphic, page, box: boxOn(layout, graphic, page) }));
  return own.find(({ page, box }) => captionOf(box, framesOn(page))) ?? graphic;
}

/** The words in a frame of their own that stand by a picture. */
export function captionOf<T extends { box: Box; paragraphs: StoryPara[] }>(picture: Box, frames: T[]): T | null {
  let best: { frame: T; gap: number } | null = null;
  for (const frame of frames) {
    const { box } = frame;
    if (!isShort(frame)) continue;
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

/** A caption that names several pictures from one side to the other. */
const ALONG = /([左右])\s*[至到往]\s*([左右])/;

/** Which way a caption goes through the pictures it names, null when it does not say. */
export function wayOf(caption: string): "right" | "left" | null {
  const [, from, to] = ALONG.exec(caption) ?? [];
  return !from || from === to ? null : from === "左" ? "right" : "left";
}

const WHY: Record<Reason, string> = {
  "not-in-pdf": "PDF 沒有這一頁",
  spread: "跨頁圖，未能拼合",
  "full-page": "整頁圖",
  "text-over": "圖上有文字",
  composite: "幾幅圖重疊",
  decoration: "多頁重複的圖案",
  tiny: "細小圖案",
};

/** What was not cut out, for someone to look at on its page; a model may still be asked about some of it if `isAskable`. */
export function skippedItems(skipped: SkippedPicture[], isAskable: boolean): ReportItem[] {
  if (!skipped.length) return [];
  const pages = pagesOf(skipped.flatMap(({ number, others = [] }) => (number === null ? others : [number, ...others])));
  return [{
    level: "yellow",
    code: "pictures-skipped",
    message: `有 ${skipped.length} 個圖片物件沒有放入 EPUB，請按頁碼核對；${isAskable ? "可返回「確認章名」一步按「讓 AI 判斷」補回，或自行補圖" : "如需要，請自行補圖"}`,
    detail: skipped.map(({ reason, page, number, others = [], file }) => `${number === null ? `INDD 第 ${page} 頁` : `PDF 第 ${[number, ...others].sort((a, b) => a - b).join("、")} 頁`}：${WHY[reason]}${file ? `（${file}）` : ""}`).join("\n"),
    pages,
  }];
}
