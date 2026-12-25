import type { ReportItem } from "../types.js";
import { areaOf, around, likeness, overlap } from "./layout.js";
import { append, pagesOf } from "./lists.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, DrawnShape } from "./types.js";

/** Of a frame of text, this much lies on what is drawn as its ground. */
const COVERED = 0.8;
/** Of a page, a ground this large is its colour and no box. */
const WHOLE_PAGE = 0.9;
/** On this share of the pages, the same shape is of their design, which may be on the left or the right ones only. */
const DESIGN_SHARE = 0.4;
/** A box of fewer letters is a label. */
const BOX_CHARS = 20;
/** So many lines in columns are rows of a table, each no longer than this and parted by a tab or the space between frames. */
const ROWS = 3;
const ROW_CHARS = 80;
/** Two lines as alike as this in where they begin and end, in points, belong together. */
const PAIRED = 6;

/** Whether a colour is neither black nor a grey nor the paper's, by the name InDesign gives it. */
export function isColour(name: string): boolean {
  const own = name.replace(/^Color\//, "");
  if (!own || own === "Black" || own === "Paper" || /^(?:Swatch|\$ID)/.test(own)) return false;
  // So much black hides the other inks.
  if (Number(/K=([\d.]+)/.exec(own)?.[1]) >= 90) return false;
  const [c, m, y] = (/C=([\d.]+) M=([\d.]+) Y=([\d.]+)/.exec(own) ?? []).slice(1).map(Number);
  const [r, g, b] = (/R=(\d+) G=(\d+) B=(\d+)/.exec(own) ?? []).slice(1).map(Number);
  if (r !== undefined) return !(r === g && g === b);
  // A mix of all three inks alike is a grey.
  return c === undefined || Math.max(c, m!, y!) - Math.min(c, m!, y!) > 10;
}

/** The pages with shapes that are a box around text, or pairs of lines with text between. */
function boxedPages({ pages, shapes }: IdmlBook["layout"], frames: { page: number; box: Box }[]): number[] {
  const [framesOn, shapesOn, alike] = [new Map<number, Box[]>(), new Map<number, DrawnShape[]>(), new Map<string, DrawnShape[]>()];
  for (const { page, box } of frames) append(framesOn, page, box);
  for (const shape of shapes) {
    append(shapesOn, shape.page, shape);
    append(alike, shape.colour, shape);
  }
  const isDesign = ({ colour, box }: DrawnShape): boolean => {
    const own = new Set(alike.get(colour)!.filter((one) => likeness(one.box, box) > COVERED).map(({ page }) => page));
    return own.size > 1 && own.size > DESIGN_SHARE * pages.length;
  };
  return [...shapesOn].flatMap(([page, own]) => {
    const isBox = (shape: DrawnShape): boolean => framesOn.get(page)!.some((box) => overlap(box, shape.box) >= COVERED * areaOf(box)) && !isDesign(shape);
    if (!framesOn.has(page)) return [];
    const { width, height } = pages[page]!;
    if (own.some((shape) => !shape.isLine && areaOf(shape.box) < WHOLE_PAGE * width * height && isBox(shape))) return [page];
    const lines = own.filter((shape) => shape.isLine && !isDesign(shape));
    return lines.some((one, i) => lines.slice(i + 1).some((other) => isPair(one.box, other.box) && isBox({ ...one, box: around(one.box, other.box) }))) ? [page] : [];
  });
}

/** Whether two lines are above and below, or on either side of, what is between them. */
const isPair = (a: Box, b: Box): boolean =>
  (Math.abs(a.x0 - b.x0) < PAIRED && Math.abs(a.x1 - b.x1) < PAIRED && Math.abs(a.y0 - b.y0) > PAIRED) ||
  (Math.abs(a.y0 - b.y0) < PAIRED && Math.abs(a.y1 - b.y1) < PAIRED && Math.abs(a.x0 - b.x0) > PAIRED);

/** The pages with tables, or with rows of text set in columns one after another. */
function tabledPages(text: BookPara[]): number[] {
  const pages: number[] = [];
  let rows: BookPara[] = [];
  for (const para of [...text, null]) {
    if (para && para.table !== null) pages.push(para.page);
    const own = para && textOf(para).trim();
    if (para && own && (para.isColumned || para.inlines.some(({ kind }) => kind === "gap")) && own.length <= ROW_CHARS && (!rows.length || rows[0]!.story === para.story)) {
      rows.push(para);
      continue;
    }
    if (rows.length >= ROWS) pages.push(...rows.map(({ page }) => page));
    rows = [];
  }
  return pages;
}

/** Tells where print sets text apart in a way the EPUB does not have. */
export function unkeptItems(book: Pick<IdmlBook, "paragraphs" | "contents" | "layout" | "print" | "match" | "usual">, isTitle: (index: number) => boolean, imprint: ReadonlySet<number>): ReportItem[] {
  const { paragraphs, contents, layout, print, match, usual } = book;
  const numberOf = (page: number): number => print[page + match.offset]?.number ?? 0;
  const text = paragraphs.filter((para, index) => !contents.has(index) && !imprint.has(index) && !isTitle(index) && !para.isPicture && textOf(para).trim());
  const found = new Map<string, number[]>();
  const tell = (what: string, page: number): void => append(found, what, numberOf(page));
  const chars = new Map<string, number>();
  for (const para of text) chars.set(para.story, (chars.get(para.story) ?? 0) + textOf(para).length);
  const frames = layout.frames.filter((frame) => (chars.get(frame.story) ?? 0) >= BOX_CHARS);
  for (const page of boxedPages(layout, frames)) tell("有底色、框線或上下線的方框", page);
  for (const para of text) {
    const { rules, isShaded } = para.look;
    if (isShaded) tell("段落底色", para.page);
    if (rules.above || rules.below || (rules.right && !rules.left)) tell("段落的上下線或右邊線", para.page);
    if (para.colours?.some((colour) => isColour(colour) && colour !== usual.colour)) tell("有顏色的文字（EPUB 一律用深色字）", para.page);
  }
  for (const page of tabledPages(text)) tell("表格或分欄的文字（欄與欄之間只有空格）", page);
  paragraphs.forEach((para, index) => {
    if (isTitle(index) && !contents.has(index) && isColour(para.look.colour)) tell("標題的顏色", para.page);
  });
  // Once is enough for what the whole book has.
  if (isColour(usual.colour) && text.length) tell("整本書正文的顏色（EPUB 一律用深色字），由這頁起", text[0]!.page);
  if (!found.size) return [];
  const lines = [...found].flatMap(([what, all]) => {
    const pages = pagesOf(all.filter(Boolean));
    return pages.length ? [`${what}：PDF 第 ${pages.join("、")} 頁`] : [];
  });
  return [{
    level: "yellow", code: "format-not-kept", message: "有些印刷格式沒有放入 EPUB，文字沒有遺漏，請按頁碼核對是否影響閱讀",
    detail: lines.join("\n"), pages: pagesOf([...found.values()].flat().filter(Boolean)),
  }];
}
