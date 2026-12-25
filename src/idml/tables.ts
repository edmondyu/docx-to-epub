import type { PdfSource } from "../tables/pdf.js";
import type { ImageProcessor, ReportItem } from "../types.js";
import { cutter, pictureFile, picturesOn } from "./capture.js";
import { imprintOf } from "./imprint.js";
import { areaOf, around, fromPdf, overlap, shifted } from "./layout.js";
import { pagesOf } from "./lists.js";
import type { Plate } from "./plates.js";
import { lettersOf, ownersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { excerptOn, textOf } from "./stories.js";
import type { Box } from "./types.js";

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

/** What a row says, cell by cell. */
function cellsOf(row: BookPara): string {
  const text = textOf(row).trim();
  const ends = [...(row.columnsAt ?? []), text.length];
  return ends.map((end, i) => text.slice(i ? ends[i - 1] : 0, end)).flatMap((one) => one.split(/[\u3000\n]/)).map((one) => one.trim()).filter(Boolean).join("、");
}

/** Where rows are printed on their page of the PDF, with the lines and grounds of their table; null where anything else is among them. */
async function boxOf(book: IdmlBook, pdf: PdfSource, rows: BookPara[], owners: Map<number, Map<number, number>>): Promise<Box | null> {
  const { paragraphs, print, match, layout, isVertical } = book;
  const at = rows[0]!.page + match.offset;
  const page = print[at];
  const size = layout.pages[rows[0]!.page];
  if (!page || !size) return null;
  const own = new Set(rows.map((row) => paragraphs.indexOf(row)));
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
  let box = boxes.reduce(around);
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
  box = { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(size.width, box.x1), y1: Math.min(size.height, box.y1) };

  // What is there of no paragraph must be cells too short to be looked for, or heads said again on each page.
  let loose = within(box).filter((i) => owner(i) === undefined).map((i) => page.letters[i]).join("");
  for (const letters of missing.sort((a, b) => b.length - a.length)) {
    if (!loose.includes(letters)) return null;
    loose = loose.replace(letters, "\n");
  }
  if (!loose.split("\n").every((one) => said.join("").includes(one))) return null;
  const hasPicture = [...book.pictures.values()].some((one) => one.page === rows[0]!.page && overlap(one.box, box) > SHARED * areaOf(one.box));
  return hasPicture ? null : box;
}

/** Cuts the tables out of the PDF as they are printed, one picture for each page; what cannot be told apart from the text around stays text. */
export async function cutTables(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, titles: ReadonlySet<number>, count: number): Promise<{ plates: Plate[]; report: ReportItem[] }> {
  const { paragraphs, contents, print, match } = book;
  const imprint = imprintOf(book);
  const isText = (para: BookPara, index: number): boolean => !contents.has(index) && !imprint.has(index) && !para.isPicture && textOf(para).trim() !== "";
  const tables = tablesOf(paragraphs.filter(isText)).filter((rows) =>
    // One in a single column is a list, and one row may only set words side by side.
    rows.length > 1 && rows.some((row) => columnsOf(row) > 1) && !rows.some((row) => titles.has(paragraphs.indexOf(row)) || row.inlines.some(({ kind }) => kind === "note" || kind === "graphic")));
  if (!tables.length) return { plates: [], report: [] };

  const owners = ownersOf(paragraphs, print);
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  const told: { number: number; text: string }[] = [];
  for (const rows of tables) {
    const own: Omit<Plate, "image">[] = [];
    const images: { data: Uint8Array; alt: string }[] = [];
    for (const page of new Set(rows.map((row) => row.page))) {
      const here = rows.filter((row) => row.page === page);
      const box = await boxOf(book, pdf, here, owners);
      const printed = print[page + match.offset]!;
      const data = box && (await cut(printed.number, shifted(box, printed.left, printed.top))).data;
      // A table half in pictures and half in words is worse than either.
      if (!data) break;
      images.push({ data, alt: `表格：${here.map(cellsOf).join("；")}` });
      own.push({ page, box, isFull: false, isImageOnly: false, caption: [], words: here.map((row) => paragraphs.indexOf(row)), isTable: true });
    }
    if (own.reduce((sum, { words }) => sum + words.length, 0) < rows.length) continue;
    own.forEach((one, i) => plates.push({ ...one, image: pictureFile(count + plates.length + 1, images[i]!.data, images[i]!.alt) }));
    const number = print[rows[0]!.page + match.offset]!.number;
    told.push({ number, text: excerptOn(number, rows[0]!) });
  }
  if (!told.length) return { plates, report: [] };
  return {
    plates,
    report: [{ level: "green", code: "tables-pictured", message: `有 ${told.length} 個表格，已從 PDF 擷取成圖片，替代文字寫有表格的全部文字`, detail: told.map(({ text }) => text).join("\n"), pages: pagesOf(told.map(({ number }) => number)) }],
  };
}
