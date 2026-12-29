import type { ReportItem } from "../types.js";
import { areaOf, boxOn, clipped, holds, overlap } from "./layout.js";
import { append, pagesOf } from "./lists.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import { told } from "./structure.js";
import type { Box, Graphic } from "./types.js";
import { GROUND, LABELS, LABEL_CHARS, SENTENCE } from "./unplaced.js";
import { isWithin, printedAt, type Mark } from "./untold.js";

/** Halves of a picture meet within this many points, and are as high as each other to these. */
const MEET = 9;
const LEVEL = 3;
/** Of a half that is not in the book, no more than this is. */
const ABSENT = 0.2;
/** Smaller than this on a side, in points, it is no half of a picture. */
const LEAST = 72;
/** So many names tell what a picture is. */
const NAMES = 6;

interface Half {
  graphic: Graphic;
  page: number;
  box: Box;
}

/** What of something on one page of a spread is on another. */
const partOn = (layout: IdmlBook["layout"], one: { page: number; box: Box }, page: number): Box => {
  const { width, height } = layout.pages[page]!;
  return clipped(boxOn(layout, one, page), { x0: 0, y0: 0, x1: width, y1: height });
};

/** Where a picture is on each page of its spread, as one that was put together from two is known by the first of them. */
export function onSpread(book: Pick<IdmlBook, "layout" | "print" | "match">, one: { page: number; box: Box }): Mark[] {
  const { layout, print, match } = book;
  return layout.pages.flatMap(({ spread }, page) => {
    if (spread !== layout.pages[one.page]!.spread || !print[page + match.offset]) return [];
    const box = partOn(layout, one, page);
    return areaOf(box) > 0 ? [printedAt(book, { page, box })] : [];
  });
}

/** Looks for what of the pictures with names on them, or over two pages, did not go in as it should: `inBook` being the pictures of the book and `taken` the paragraphs that are seen in one or are of something else. On the pages of `settled` it is known that no picture is missing. */
export function scatteredItems(book: Pick<IdmlBook, "paragraphs" | "layout" | "print" | "match">, graphics: Graphic[], inBook: Mark[], taken: ReadonlySet<number>, isAskable: boolean, settled: ReadonlySet<number> = new Set()): { report: ReportItem[]; labels: number[] } {
  const { layout, print, match, paragraphs } = book;
  const numberOf = (page: number): number | undefined => print[page + match.offset]?.number;
  const halves = graphics.flatMap((graphic) => graphic.pages.filter((page) => !graphic.bled?.includes(page) && numberOf(page) !== undefined).map((page): Half => ({ graphic, page, box: partOn(layout, graphic, page) })));
  const shownOf = (one: Half): number => {
    const { number, box } = printedAt(book, one);
    return Math.max(0, ...inBook.map((own) => (own.number === number ? overlap(own.box, box) / (areaOf(box) || 1) : 0)));
  };
  const labels: number[] = [];
  return { report: [...labelItems(), ...halfItems()], labels };

  function labelItems(): ReportItem[] {
    const sizes = new Map<string, number>();
    for (const { story } of paragraphs) sizes.set(story, (sizes.get(story) ?? 0) + 1);
    const names = new Map<number, { index: number; story: string; text: string; isIn: boolean; isOnGround: boolean }[]>();
    paragraphs.forEach((para, index) => {
      const text = textOf(para).trim();
      if (!text || !para.isPlaced || para.isPicture || para.isCaption || para.table !== null || taken.has(index) || sizes.get(para.story)! > 2 || text.length > LABEL_CHARS || SENTENCE.test(text)) return;
      const box = layout.frames.find(({ story, page }) => story === para.story && page === para.page)?.box;
      if (!box) return;
      const { width, height } = layout.pages[para.page]!;
      const under = halves.filter((one) => one.page === para.page && holds(one.box, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2));
      const number = numberOf(para.page);
      if (under.length && number !== undefined) append(names, number, { index, story: para.story, text, isIn: isWithin(printedAt(book, { page: para.page, box }), inBook), isOnGround: under.every((one) => areaOf(one.box) >= GROUND * width * height) });
    });
    // Where the picture is not there, or not all of it, even one is out of place, but for words on the ground of a page.
    const pages = [...names].filter(([number, own]) => (!settled.has(number) && own.some(({ isIn, isOnGround }) => !isIn && !isOnGround)) || new Set(own.map(({ story }) => story)).size >= LABELS).sort(([a], [b]) => a - b);
    labels.push(...pages.flatMap(([, own]) => own.map(({ index }) => index)));
    return told(
      "labels-in-text",
      `有 ${pages.length} 頁的圖上標籤變成了正文，請按頁碼核對。圖已完整放入的，請刪去這些文字；圖沒有放入或不完整的，${isAskable ? "可返回「確認章名」一步按「讓 AI 判斷」補回，或" : "請"}自行擷取整幅圖補上，再刪去這些文字`,
      pages.map(([number, own]) => ({ number, said: `：${own.length} 個標籤，圖${own.every(({ isIn }) => isIn) ? "已放入" : "沒有放入或不完整"}（${own.slice(0, NAMES).map(({ text }) => text.replace(/\s+/g, " ")).join("、")}${own.length > NAMES ? "⋯⋯" : ""}）` })),
    );
  }

  function halfItems(): ReportItem[] {
    const isLarge = ({ box }: Half): boolean => Math.min(box.x1 - box.x0, box.y1 - box.y0) >= LEAST;
    const found = new Map<string, { there: number; missing: number }>();
    const large = halves.filter(isLarge);
    for (const one of large) for (const other of large) {
      if (other.page !== one.page + 1 || layout.pages[one.page]!.spread !== layout.pages[other.page]!.spread) continue;
      const beside = boxOn(layout, other, one.page);
      const isMet = Math.min(Math.abs(one.box.x1 - beside.x0), Math.abs(one.box.x0 - beside.x1)) <= MEET;
      if (!isMet || (one.graphic !== other.graphic && (Math.abs(one.box.y0 - beside.y0) > LEVEL || Math.abs(one.box.y1 - beside.y1) > LEVEL))) continue;
      const [first, second] = [shownOf(one), shownOf(other)];
      if (Math.max(first, second) < 0.5 || Math.min(first, second) > ABSENT) continue;
      const [there, missing] = (first > second ? [one, other] : [other, one]).map(({ page }) => numberOf(page)!);
      found.set(`${there}|${missing}`, { there: there!, missing: missing! });
    }
    const all = [...found.values()].sort((a, b) => a.missing - b.missing);
    if (!all.length) return [];
    return [{
      level: "yellow", code: "pictures-halved",
      message: `有 ${all.length} 幅跨頁圖可能只放入一半，請按頁碼核對；如是，請自行擷取整幅圖，換去 EPUB 內的一半`,
      detail: all.map(({ there, missing }) => (there === missing ? `PDF 第 ${there} 頁：圖的一半沒有放入` : `PDF 第 ${there} 頁的圖已放入，PDF 第 ${missing} 頁的另一半沒有放入`)).join("\n"),
      pages: pagesOf(all.flatMap(({ there, missing }) => [there, missing])),
    }];
  }
}
