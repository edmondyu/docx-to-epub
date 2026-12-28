import type { PdfSource } from "../tables/pdf.js";
import type { ImageProcessor } from "../types.js";
import { cutter, pictureFile, picturesOn } from "./capture.js";
import { imprintPagesOf } from "./imprint.js";
import { areaOf, clipped, holds, likeness, onTrimmed, overlap, shifted } from "./layout.js";
import { pagesOf } from "./lists.js";
import { CUT, wordsOn, type TitlePages } from "./openers.js";
import { lettersOf, nearestPage, ownersOf } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { notesOf, textOf } from "./stories.js";
import type { Box } from "./types.js";

/** An advertisement of more letters than this is a list or an article to read. */
const LETTERS = 600;
/** Of what sets one apart, a page has this many. */
const SIGNS = 2;
/** The pictures take this share of it. */
const PICTURED = 0.4;
/** This share of a frame of text is over a picture. */
const OVER = 0.5;
/** A cover is so much higher than wide, takes so much of the page and no more. */
const COVER = { high: [1.2, 1.75], least: 0.02, most: 0.4 } as const;
/** Letters this many times as large as the text are of a title, which may be in pieces of so many letters. */
const LARGE = 1.5;
const PIECE = 2;
const PIECES_MAX = 6;
/** Frames so much alike are of one column. */
const COLUMN = 0.8;
/** What of the page is looked at, across and down. */
const STEPS = 40;
/** The share of a page that any of some boxes take. */
function shareOf(boxes: Box[], { x1, y1 }: Box): number {
  let seen = 0;
  for (let y = 0; y < STEPS; y += 1) for (let x = 0; x < STEPS; x += 1) if (boxes.some((box) => holds(box, ((x + 0.5) * x1) / STEPS, ((y + 0.5) * y1) / STEPS))) seen += 1;
  return seen / STEPS ** 2;
}

/** Whether a page has a title whose letters are set apart from one another. */
function hasPiecedTitle({ paragraphs, usual }: IdmlBook, all: number[]): boolean {
  const large = all.filter((index) => (paragraphs[index]!.size ?? 0) >= LARGE * usual.size);
  return large.some((first) => {
    const own = large.filter((index) => paragraphs[index]!.size === paragraphs[first]!.size);
    return own.length >= 2 && own.length <= PIECES_MAX && new Set(own.map((index) => paragraphs[index]!.story)).size === own.length && own.some((index) => lettersOf(textOf(paragraphs[index]!)).length <= PIECE);
  });
}

/** Whether the text of a page stands where that of another page does, as that of a chapter which goes on. */
function isInColumn({ layout }: IdmlBook, page: number, frames: Box[]): boolean {
  const [largest] = [...frames].sort((a, b) => areaOf(b) - areaOf(a));
  return largest !== undefined && layout.frames.some((one) => one.page < page && likeness(one.box, largest) > COLUMN);
}

/** The pages after the last chapter, and those beside the imprint, whose text is all their own. */
function pagesApart({ paragraphs, layout, contents }: IdmlBook, titles: ReadonlySet<number>, taken: ReadonlySet<number>): Map<number, number[]> {
  const out = new Map<number, number[]>();
  if (!titles.size) return out;
  const last = Math.max(...[...titles].map((index) => paragraphs[index]!.page));
  const imprint = imprintPagesOf({ paragraphs });
  const pagesOfStory = new Map<string, Set<number>>();
  for (const { story, page } of [...layout.frames, ...paragraphs]) pagesOfStory.set(story, (pagesOfStory.get(story) ?? new Set()).add(page));
  for (const page of new Set(paragraphs.map((para) => para.page))) {
    if (taken.has(page) || imprint.has(page) || !(page > last || imprint.has(page - 1) || imprint.has(page + 1))) continue;
    const all = wordsOn(paragraphs, page);
    const isApart = (para: BookPara, index: number): boolean => !titles.has(index) && !contents.has(index) && para.table === null && !notesOf(para).length && pagesOfStory.get(para.story)!.size === 1;
    if (all.length && all.every((index) => isApart(paragraphs[index]!, index))) out.set(page, all);
  }
  return out;
}

/** Cuts out the advertisements at the end of a book or beside its imprint that are designed as a whole, but for the pages `taken`, numbered on from `count`. */
export async function cutAdverts(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, titles: ReadonlySet<number>, taken: ReadonlySet<number>, count: number): Promise<TitlePages> {
  const { paragraphs, layout, print, match } = book;
  const out: TitlePages = { plates: [], alone: [], report: [] };
  const cut = cutter(book, pdf, processor);
  let owners: ReturnType<typeof ownersOf> | undefined;
  /** Whether a page has text of one before it, and so is a page of that text. */
  const isGoneOnTo = (page: number): boolean => {
    const at = page + match.offset;
    owners ??= ownersOf(paragraphs, print);
    return [...(owners.get(at)?.values() ?? [])].some((index) => paragraphs[index]!.page !== page)
      || paragraphs.some((para) => para.page === page - 1 && !para.isPlaced && !para.isPicture && textOf(para).trim() !== "" && nearestPage(print, lettersOf(textOf(para)), at - 1) === at);
  };
  for (const [page, all] of pagesApart(book, titles, taken)) {
    const printed = print[page + match.offset];
    const frames = layout.frames.filter((one) => one.page === page && all.some((index) => paragraphs[index]!.story === one.story)).map(({ box }) => box);
    if (!printed || lettersOf(all.map((index) => textOf(paragraphs[index]!)).join("")).length > LETTERS || isInColumn(book, page, frames) || isGoneOnTo(page)) continue;
    const { number, left, top } = printed;
    const { width, height } = layout.pages[page]!;
    const trim = { x0: 0, y0: 0, x1: width, y1: height };
    const images = ((await picturesOn(book, pdf, number))?.images ?? []).map((one) => clipped(onTrimmed(one, printed), trim)).filter((box) => areaOf(box) > 0);
    if (!images.length) continue;
    const covers = images.filter((box) => {
      const [high, share] = [(box.y1 - box.y0) / (box.x1 - box.x0), areaOf(box) / areaOf(trim)];
      return high >= COVER.high[0] && high <= COVER.high[1] && share >= COVER.least && share <= COVER.most;
    });
    const signs = [
      frames.some((box) => images.some((image) => overlap(box, image) > OVER * areaOf(box))),
      hasPiecedTitle(book, all),
      shareOf(images, trim) >= PICTURED,
      covers.some((box, i) => covers.some((other, at) => at > i && !overlap(box, other))),
    ];
    if (signs.filter(Boolean).length < SIGNS) continue;
    const box = { x0: CUT, y0: CUT, x1: width - CUT, y1: height - CUT };
    const { data } = await cut(number, shifted(box, left, top), undefined, "page");
    if (!data) continue;
    out.plates.push({ image: pictureFile(count + out.plates.length + 1, data), page, box, isFull: true, isImageOnly: false, caption: [], words: all });
    if (print.filter((one) => one.number === number).length === 1) out.alone.push(number);
  }
  if (out.plates.length) {
    const pages = pagesOf(out.plates.map(({ page }) => print[page + match.offset]!.number));
    out.report.push({ level: "green", code: "advert-pages", message: `有 ${pages.length} 頁廣告的文字和圖是一個整體，已保留整頁設計`, detail: `PDF 第 ${pages.join("、")} 頁`, pages });
  }
  return out;
}
