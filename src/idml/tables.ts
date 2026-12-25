import type { PdfSource } from "../tables/pdf.js";
import type { ImageProcessor, ReportItem } from "../types.js";
import { cutter, pictureFile, picturesOn } from "./capture.js";
import { imprintOf } from "./imprint.js";
import { areaOf, around, clipped, fromPdf, overlap, shifted } from "./layout.js";
import { pagesOf } from "./lists.js";
import { typed } from "./marks.js";
import type { Plate } from "./plates.js";
import { lettersOf, ownersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { excerptOn, textOf } from "./stories.js";
import type { Box, Inline } from "./types.js";

/** So many lines in columns are rows of a table, each no longer than this and parted by a tab or the space between frames. */
const ROWS = 3;
const ROW_CHARS = 80;
/** A shape is of a table when it is this near, in points. */
const NEAR = 4;
/** One that takes this much of its page is the ground of it. */
const GROUND = 0.6;
/** A picture this much of which is within a table is of it, and would be said twice. */
const SHARED = 0.1;

/** How many columns a row has. */
const columnsOf = ({ columnsAt, inlines }: BookPara): number => 1 + (columnsAt?.length ?? 0) + inlines.filter(({ kind }) => kind === "gap").length;

/** The tables among some paragraphs, each by its rows: those InDesign knows as such, and lines set in three columns or more. */
export function tablesOf(text: BookPara[]): BookPara[][] {
  const tables: BookPara[][] = [];
  let rows: BookPara[] = [];
  const end = (): void => {
    // Words with what they mean, or years with what happened, are a list of pairs.
    if (rows[0] && (rows[0].table !== null || (rows.length >= ROWS && rows.some((row) => columnsOf(row) > 2)))) tables.push(rows);
    rows = [];
  };
  for (const para of text) {
    const isRow = para.table !== null || (columnsOf(para) > 1 && textOf(para).trim().length <= ROW_CHARS);
    const [first] = rows;
    // The heads of columns that stand in frames of their own are of another story than the rows.
    if (first && (!isRow || para.table !== first.table || (para.story !== first.story && !(para.cells && first.cells && para.page === first.page)))) end();
    if (isRow) rows.push(para);
  }
  end();
  return tables;
}

/** The words of a row, cell by cell, each with the number InDesign draws before it. */
function cellsOf({ inlines, columnsAt = [] }: BookPara): string[] {
  const cells: Inline[][] = [[]];
  for (const one of inlines) {
    if (one.kind === "gap") cells.push([]);
    else cells.at(-1)!.push(one);
  }
  return cells.flatMap((own) => {
    const auto = textOf({ inlines: own.filter((one) => one.kind === "text" && one.isAuto) });
    // Where the tabs of a row stand was told before its number was written in.
    const text = textOf({ inlines: typed(own) }).trim();
    const ends = [...(cells.length > 1 ? [] : columnsAt), text.length];
    const parts = ends.map((end, i) => text.slice(i ? ends[i - 1] : 0, end).replace(/\s+/g, " ").trim()).filter(Boolean);
    return parts.map((one, i) => (i ? one : auto + one));
  });
}

/** Whether it has what a picture of the words would lose. */
const hasMore = ({ inlines }: BookPara): boolean => inlines.some(({ kind }) => kind === "note" || kind === "graphic");

/** Where rows are printed on their page of the PDF, with the lines and grounds of their table; null where anything else is among them. */
async function boxOf(book: IdmlBook, pdf: PdfSource, words: number[], owners: Map<number, Map<number, number>>): Promise<Box | null> {
  const { paragraphs, print, match, layout, isVertical } = book;
  const rows = words.map((index) => paragraphs[index]!);
  const on = rows[0]!.page;
  const at = on + match.offset;
  const page = print[at];
  const size = layout.pages[on];
  if (!page || !size) return null;
  const own = new Set(words);
  const said = rows.map((row) => lettersOf(textOf(row)));
  const boxes: Box[] = [];
  const missing: string[] = [];
  for (const cell of rows.flatMap((row) => row.cells ?? [row])) {
    const { place } = cell;
    const letters = lettersOf(textOf(cell));
    if (!letters) continue;
    if (!place) {
      missing.push(letters);
      continue;
    }
    if (place.page !== at || reachIn(print, place, cell) < letters.length) return null;
    const em = cell.size ?? 10;
    for (let i = place.at; i < place.at + letters.length; i += 1) {
      const [x, y] = [page.x[i]!, page.y[i]!];
      boxes.push(isVertical ? { x0: x - 0.6 * em, y0: y - em, x1: x + 0.6 * em, y1: y + 1.1 * em } : { x0: x, y0: y - em, x1: x + em, y1: y + 0.3 * em });
    }
  }
  if (!boxes.length) return null;

  const within = (box: Box): number[] => page.x.flatMap((x, i) => (x > box.x0 && x < box.x1 && page.y[i]! > box.y0 && page.y[i]! < box.y1 ? [i] : []));
  const owner = (i: number): number | undefined => owners.get(at)?.get(i);
  const isAlone = (box: Box): boolean => within(box).every((i) => owner(i) === undefined || own.has(owner(i)!));
  const lettered = boxes.reduce(around);
  let box = lettered;
  if (!isAlone(box)) return null;
  const found = await picturesOn(book, pdf, page.number);
  let shapes = [...(found?.rules ?? []), ...(found?.drawings ?? [])]
    .map((one) => shifted(fromPdf(one, page.view), -page.left, -page.top))
    .filter((one) => areaOf(one) < GROUND * size.width * size.height)
    .sort((a, b) => areaOf(a) - areaOf(b));
  // One shape may lead to the next, as the grounds of the cells do.
  for (let isGrown = true; isGrown; ) {
    isGrown = false;
    const rest: Box[] = [];
    for (const one of shapes) {
      const isNear = one.x0 < box.x1 + NEAR && one.x1 > box.x0 - NEAR && one.y0 < box.y1 + NEAR && one.y1 > box.y0 - NEAR;
      const larger = around(box, one);
      if (!isNear) rest.push(one);
      else if (isAlone(larger)) {
        box = larger;
        isGrown = true;
      }
    }
    shapes = rest;
  }
  box = clipped(box, { x0: 0, y0: 0, x1: size.width, y1: size.height });

  // A cell with nothing but a tick or a dash is not found in print, so only lines or grounds on every side tell that it is within.
  const isFramed = box.x0 < lettered.x0 && box.y0 < lettered.y0 && box.x1 > lettered.x1 && box.y1 > lettered.y1;
  if (!isFramed && rows.some((row) => cellsOf(row).some((one) => !lettersOf(one)))) return null;

  // What is there of no paragraph must be cells too short to be looked for, or heads said again on each page.
  let loose = within(box).filter((i) => owner(i) === undefined).map((i) => page.letters[i]).join("");
  for (const letters of missing.sort((a, b) => b.length - a.length)) {
    if (!loose.includes(letters)) return null;
    loose = loose.replace(letters, "\n");
  }
  if (!loose.split("\n").every((one) => said.join("").includes(one))) return null;
  const hasPicture = [...book.pictures.values()].some((one) => one.page === on && overlap(one.box, box) > SHARED * areaOf(one.box));
  return hasPicture ? null : box;
}

/** Cuts the tables out of the PDF as they are printed, one picture for each page; what cannot be told apart from the text around stays text. */
export async function cutTables(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, titles: ReadonlySet<number>, count: number): Promise<{ plates: Plate[]; report: ReportItem[] }> {
  const { paragraphs, contents, print, match } = book;
  const imprint = imprintOf(book);
  const indexOf = new Map(paragraphs.map((para, index) => [para, index]));
  const isText = (para: BookPara, index: number): boolean => !contents.has(index) && !imprint.has(index) && !para.isPicture && textOf(para).trim() !== "";
  // A row may have a picture and no word.
  const mixed = new Set(paragraphs.filter(hasMore).map(({ table }) => table));
  const tables = tablesOf(paragraphs.filter(isText)).filter((rows) =>
    // One in a single column is a list, and one row may only set words side by side.
    rows.length > 1 && rows.some((row) => columnsOf(row) > 1) && !rows.some((row) => titles.has(indexOf.get(row)!) || hasMore(row) || (row.table !== null && mixed.has(row.table))));
  if (!tables.length) return { plates: [], report: [] };

  const owners = ownersOf(paragraphs, print);
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  const told: { number: number; text: string }[] = [];
  for (const rows of tables) {
    // A table half in pictures and half in words is worse than either.
    const parts: { page: number; words: number[]; box: Box }[] = [];
    const pages = new Set(rows.map((row) => row.page));
    for (const page of pages) {
      const words = rows.filter((row) => row.page === page).map((row) => indexOf.get(row)!);
      const box = await boxOf(book, pdf, words, owners);
      if (!box) break;
      parts.push({ page, words, box });
    }
    if (parts.length < pages.size) continue;
    const images: Uint8Array[] = [];
    for (const { page, box } of parts) {
      const { number, left, top } = print[page + match.offset]!;
      const { data } = await cut(number, shifted(box, left, top), undefined, true);
      if (data) images.push(data);
    }
    if (images.length < parts.length) continue;
    parts.forEach((part, i) => {
      const alt = `表格：${part.words.map((index) => cellsOf(paragraphs[index]!).join("、")).join("；")}`;
      plates.push({ ...part, image: pictureFile(count + plates.length + 1, images[i]!, alt), isFull: false, isImageOnly: false, caption: [], isTable: true });
    });
    const { number } = print[rows[0]!.page + match.offset]!;
    told.push({ number, text: excerptOn(number, rows[0]!) });
  }
  if (!told.length) return { plates, report: [] };
  return {
    plates,
    report: [{ level: "green", code: "tables-pictured", message: `有 ${told.length} 個表格，已從 PDF 擷取成圖片，替代文字寫有表格的全部文字`, detail: told.map(({ text }) => text).join("\n"), pages: pagesOf(told.map(({ number }) => number)) }],
  };
}
