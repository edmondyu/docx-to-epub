import { isTitle, maybeCaption } from "../build/figures.js";
import type { PdfSource } from "../tables/pdf.js";
import type { ImageProcessor, ReportItem } from "../types.js";
import { cutter, pictureFile, picturesOn } from "./capture.js";
import { isTableTitle } from "./figures.js";
import { UNIT, startOf } from "./foot.js";
import { imprintOf } from "./imprint.js";
import { areaOf, around, clipped, gridOf, grown, holds, joinedBy, onTrimmed, overlap, shifted } from "./layout.js";
import { append, pagesOf } from "./lists.js";
import { byReading } from "./order.js";
import { typed } from "./marks.js";
import type { Plate } from "./plates.js";
import { letterBox, lettersOf, ownersOf, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { BLANK, saidInRows } from "./said.js";
import { SMALL } from "./setting.js";
import { excerptOn, isListItem, isRun, joined, saidTogether, textOf } from "./stories.js";
import { SURE_STYLES, noteMarks } from "../text/note-marks.js";
import type { Box, Inline } from "./types.js";

/** So many lines in columns are rows of a table, each no longer than this and parted by a tab or the space between frames. */
const ROWS = 3;
const ROW_CHARS = 80;
/** A shape is of a table when it is this near, in points. */
const NEAR = 4;
/** One that takes this much of its page is the ground of it. */
const GROUND = 0.6;
/** A row with no word is no higher than this, in points, and its line at least this much as long as the table is wide. */
const BLANK_ROW = 60;
const WHOLE = 0.9;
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

const partedAt = (inlines: Inline[], isEnd: (one: Inline) => boolean): Inline[][] =>
  inlines.reduce<Inline[][]>((parts, one) => {
    if (isEnd(one)) parts.push([]);
    else parts.at(-1)!.push(one);
    return parts;
  }, [[]]);
export const cellsIn = ({ inlines }: Pick<BookPara, "inlines">): Inline[][] => partedAt(inlines, ({ kind }) => kind === "gap");

/** The words of a row, cell by cell, each with the number InDesign draws before it. */
function cellsOf({ inlines, columnsAt = [] }: Pick<BookPara, "inlines" | "columnsAt">): string[] {
  const cells = cellsIn({ inlines });
  return cells.flatMap((own) => {
    const auto = textOf({ inlines: own.filter((one) => one.kind === "text" && one.isAuto) });
    // Where the tabs of a row stand was told before its number was written in.
    const text = textOf({ inlines: typed(own) }).trim();
    const ends = [...(cells.length > 1 ? [] : columnsAt), text.length];
    const parts = ends.map((end, i) => text.slice(i ? ends[i - 1] : 0, end).replace(/\s+/g, " ").trim()).filter(Boolean);
    return parts.map((one, i) => (i ? one : auto + one));
  });
}

/** Cuts the words of a row where its tabs stand, which is told by how many letters of its own are before each. */
function cutAt(inlines: Inline[], columnsAt: number[]): Inline[][] {
  const words = textOf({ inlines: typed(inlines) });
  const ends = columnsAt.map((at) => at + words.length - words.trimStart().length);
  const out: Inline[][] = [[]];
  let from = 0;
  for (const one of inlines) {
    if (!isRun(one)) {
      out.at(-1)!.push(one);
      from += textOf({ inlines: [one] }).length;
      continue;
    }
    if (one.isAuto) {
      out.at(-1)!.push(one);
      continue;
    }
    const to = from + one.text.length;
    const cuts = [from, ...ends.filter((at) => at > from && at <= to), to];
    cuts.slice(1).forEach((end, i) => {
      if (end > cuts[i]!) out.at(-1)!.push({ ...one, text: one.text.slice(cuts[i]! - from, end - from) });
      if (i < cuts.length - 2) out.push([]);
    });
    from = to;
  }
  return out;
}

/** Whether a row is the title of a table, printed over the others: one cell, a merged one where most of them have more. */
function isTitleRow(row: BookPara, under: BookPara[]): boolean {
  const [text, isOne] = [textOf(row).trim(), (one: BookPara): boolean => saidIn(one, new Set()).length === 1];
  return maybeCaption(text) && isTableTitle(text) && isOne(row) && (isTitle(text) || under.filter((one) => !isOne(one)).length * 2 > under.length);
}

/** The words of a row as they are said, cell by cell, those of one cell together whatever lines it has. */
export function saidIn({ inlines: all, columnsAt, cellsAmong }: BookPara, notes: ReadonlySet<number>): string[] {
  if (notes.size && columnsAt?.length && !all.some((one) => one.kind === "gap" && !one.isWithin)) return cutAt(all, columnsAt).flatMap((own) => cellsOf({ inlines: withNotesNamed(own, notes) }));
  const gaps = all.filter(({ kind }) => kind === "gap");
  const inlines = notes.size ? cellsIn({ inlines: all }).flatMap((cell, i) => [...withNotesNamed(cell, notes), ...gaps.slice(i, i + 1)]) : all;
  const cells = partedAt(inlines, (one) => one.kind === "gap" && !one.isWithin);
  if (cells.length < 2 && columnsAt?.length) return cellsOf({ inlines, columnsAt });
  const said = cells.map((own) => {
    const lines = partedAt(own, ({ kind }) => kind === "gap" || kind === "break");
    return saidTogether(lines.map((line) => ({ text: cellsOf({ inlines: line }).join(""), isItem: isListItem({ inlines: line }) })));
  });
  if (cellsAmong?.filter(Boolean).length !== said.length) return said;
  return cellsAmong.map((has) => (has && said.shift()) || BLANK);
}

/** Whether it has what a picture of the words would lose. */
const hasMore = ({ inlines }: BookPara): boolean => inlines.some(({ kind }) => kind === "note" || kind === "graphic");

/** The lines and grounds drawn on a page. */
async function shapesOn(book: IdmlBook, pdf: PdfSource, page: IdmlBook["print"][number]): Promise<Box[]> {
  const found = await picturesOn(book, pdf, page.number);
  return [...(found?.rules ?? []), ...(found?.drawings ?? [])].map((one) => onTrimmed(one, page));
}

const hasPicture = (book: IdmlBook, on: number, box: Box): boolean => [...book.pictures.values()].some((one) => one.page === on && overlap(one.box, box) > SHARED * areaOf(one.box));

/** Where rows are printed on their page of the PDF, with the lines and grounds of their table; null where anything else is among them. */
async function boxOf(book: IdmlBook, pdf: PdfSource, words: number[], owners: Map<number, Map<number, number>>, heads = ""): Promise<Box | null> {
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
      boxes.push(letterBox(x, y, em, isVertical));
    }
  }
  if (!boxes.length) return null;

  const within = (box: Box): number[] => page.x.flatMap((x, i) => (x > box.x0 && x < box.x1 && page.y[i]! > box.y0 && page.y[i]! < box.y1 ? [i] : []));
  const owner = (i: number): number | undefined => owners.get(at)?.get(i);
  const isAlone = (box: Box): boolean => within(box).every((i) => owner(i) === undefined || own.has(owner(i)!));
  const lettered = boxes.reduce(around);
  let box = lettered;
  if (!isAlone(box)) return null;
  let shapes = (await shapesOn(book, pdf, page))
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
  // The rows of a form to fill in have only their lines.
  for (let blank = rows.at(-1)!.blankRows ?? 0; blank > 0 && !isVertical; blank -= 1) {
    const under = shapes.filter((one) => one.y1 - one.y0 < NEAR && one.y0 >= box.y1 - 1 && one.y0 < box.y1 + BLANK_ROW && one.x0 > box.x0 - NEAR && one.x1 < box.x1 + NEAR);
    const next = Math.min(...under.map((one) => one.y0));
    const line = under.filter((one) => one.y0 < next + 1);
    if (!line.length || line.reduce((sum, one) => sum + one.x1 - one.x0, 0) < WHOLE * (box.x1 - box.x0)) break;
    const larger = line.reduce(around, box);
    if (!isAlone(larger)) break;
    // What is nearer than a line of letters is high only ends the row above.
    if (next - box.y1 < (rows[0]!.size ?? 10)) blank += 1;
    box = larger;
    shapes = shapes.filter((one) => !line.includes(one));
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
  if (!loose.split("\n").every((one) => `${heads}${said.join("")}`.includes(one))) return null;
  return hasPicture(book, on, box) ? null : box;
}

/** A shape or a letter this far over the edge of a band is of it still, in points. */
const EDGE = 6;
/** Of the letters of a table, the least that the PDF must have, as it may lack those said twice. */
const FOUND = 0.6;
/** Of the letters in the band of a table, the most that may be of nothing it says, as a sign the PDF names otherwise. */
const FOREIGN = 0.05;

/** How many of some letters others have, each counted once. */
function sharedWith(letters: string, others: string): number {
  const counts = new Map<string, number>();
  for (const one of others) counts.set(one, (counts.get(one) ?? 0) + 1);
  let shared = 0;
  for (const one of letters) {
    const left = counts.get(one) ?? 0;
    if (!left) continue;
    shared += 1;
    counts.set(one, left - 1);
  }
  return shared;
}

/**
 * Where a table is printed whose rows are not found letter by letter: between the paragraphs before and after it in their frame, as far as its lines and grounds go.
 * Null where those do not tell, or where what is printed there is not what the table says.
 */
async function bandOf(book: IdmlBook, pdf: PdfSource, words: number[], owners: Map<number, Map<number, number>>, heads = ""): Promise<Box | null> {
  const { paragraphs, print, match, layout, isVertical } = book;
  const on = paragraphs[words[0]!]!.page;
  const at = on + match.offset;
  const page = print[at];
  const size = layout.pages[on];
  if (!page || !size) return null;
  const first = paragraphs[words[0]!]!;
  const { table, isPlaced } = first;
  if (table === null) return null;
  const isOwn = (index: number): boolean => paragraphs[index]?.table === table;
  let [before, after] = [words[0]! - 1, words.at(-1)! + 1];
  // A note or a frame beside the text is not of its lines.
  const isBeside = (index: number): boolean => isOwn(index) || !!paragraphs[index]?.isLooseNote || (!isPlaced && !!paragraphs[index]?.isPlaced);
  while (isBeside(before)) before -= 1;
  while (isBeside(after)) after += 1;
  const [upper, lower] = [paragraphs[before], paragraphs[after]];
  // Another table right beside has no text between to part them.
  if ([upper, lower].some((one) => one && one.table !== null && one.page === on)) return null;
  const own = owners.get(at) ?? new Map<number, number>();
  // A table's text is a story of its own where it was read so, and the frame is of the text around.
  const stories = new Set([first, upper, lower].flatMap((one) => (one ? [one.story] : [])));
  const frames = layout.frames.filter((frame) => frame.page === on && stories.has(frame.story)).map(({ box }) => box);
  if (!frames.length) return null;
  const whole = clipped(frames.reduce(around), { x0: 0, y0: 0, x1: size.width, y1: size.height });
  const lettersIn = (box: Box): number[] => page.x.flatMap((x, i) => (x > box.x0 - 1 && x < box.x1 && page.y[i]! > box.y0 && page.y[i]! < box.y1 + EDGE ? [i] : []));
  const across = isVertical ? page.x : page.y;
  const inFrame = lettersIn(whole);
  /** Where the lines of a paragraph are. As the PDF lacks letters, it may seem to have some of a line that is mostly the table's. */
  const linesOf = (index: number): number[] => inFrame.flatMap((i) => {
    if (own.get(i) !== index) return [];
    const line = inFrame.filter((one) => Math.abs(across[one]! - across[i]!) < 0.4 * (paragraphs[index]!.size ?? 10));
    return line.filter((one) => own.get(one) === index).length * 2 > line.length ? [across[i]!] : [];
  });
  const [above, below] = [linesOf(before), linesOf(after)];
  // A neighbour of this page that is not found leaves the band open.
  if ((lower?.page === on && !below.length) || (upper?.page === on && !above.length)) return null;
  const [upperEm, lowerEm] = [upper?.size ?? 10, lower?.size ?? 10];
  // Upright lines go from right to left, each letter told of by its middle.
  const band: Box = isVertical
    ? { ...whole, x0: below.length ? Math.max(...below) + 0.6 * lowerEm : whole.x0, x1: above.length ? Math.min(...above) - 0.6 * upperEm : whole.x1 }
    : { ...whole, y0: above.length ? Math.max(...above) + 0.3 * upperEm : whole.y0, y1: below.length ? Math.min(...below) - lowerEm : whole.y1 };
  if (band.x1 <= band.x0 || band.y1 <= band.y0) return null;

  const within = lettersIn(band);
  // A letter or two may pass for those of a note at the edge of the page.
  if (!within.length || within.filter((i) => own.has(i) && !isOwn(own.get(i)!) && own.get(i) !== before && own.get(i) !== after).length > FOREIGN * within.length) return null;
  const said = words.map((index) => lettersOf(textOf(paragraphs[index]!))).join("");
  const there = within.map((i) => page.letters[i]).join("");
  const shared = sharedWith(there, said);
  // Between two paragraphs that are found there is nothing else, however few of its letters the PDF has.
  const isClosed = above.length > 0 && below.length > 0 && shared === there.length;
  if ((!isClosed && shared < said.length * FOUND) || there.length - sharedWith(there, said + heads) > there.length * FOREIGN) return null;
  // Rows that are not found may be on the page before or after, where the band is open to it.
  const isThere = (index: number): boolean => {
    const letters = lettersOf(textOf(paragraphs[index]!));
    return sharedWith(letters, there) >= letters.length * FOUND;
  };
  if ((!above.length && !isThere(words[0]!)) || (!below.length && !isThere(words.at(-1)!))) return null;

  const shapes = (await shapesOn(book, pdf, page)).filter((one) => one.x0 > band.x0 - EDGE && one.x1 < band.x1 + EDGE && one.y0 > band.y0 - EDGE && one.y1 < band.y1 + EDGE);
  // Only lines or grounds tell a table from columns of words.
  if (!shapes.length) return null;
  const em = Math.max(...words.map((index) => paragraphs[index]!.size ?? 10));
  const box = clipped([...shapes, ...within.map((i) => letterBox(page.x[i]!, page.y[i]!, em, isVertical))].reduce(around), { x0: 0, y0: 0, x1: size.width, y1: size.height });
  return hasPicture(book, on, box) ? null : box;
}

/** So many cells at the least, with those left blank. */
const CELLS = 4;
/** A table drawn this narrow or low is a mark. */
const LEAST = 24;

/**
 * The tables that only their lines tell, as each cell is in a frame of its own or two columns are set with tabs: what stands on a page within lines drawn
 * around it and between its rows and columns, each with its words in the order of the rows.
 */
async function griddedOn(book: IdmlBook, pdf: PdfSource, on: number, indexes: number[], owners: Map<number, Map<number, number>>, notes: ReadonlySet<number>): Promise<{ words: number[]; box: Box; cells: string[][] }[]> {
  const { paragraphs, print, match, layout } = book;
  const at = on + match.offset;
  const [page, size] = [print[at], layout.pages[on]];
  if (!page || !size || !book.ruled.has(page.number)) return [];
  // What has curves is no line of a table, whatever box it is in.
  const shapes = ((await picturesOn(book, pdf, page.number))?.rules ?? []).map((one) => onTrimmed(one, page)).filter((one) => areaOf(one) < GROUND * size.width * size.height);
  const out: { words: number[]; box: Box; cells: string[][] }[] = [];
  for (const { box, own } of joinedBy(shapes.map((one) => ({ box: grown(one, 1), own: [one] })), (a, b) => ({ box: around(a.box, b.box), own: [...a.own, ...b.own] }))) {
    if (box.x1 - box.x0 < LEAST || box.y1 - box.y0 < LEAST || areaOf(box) >= GROUND * size.width * size.height) continue;
    const within = page.x.flatMap((x, i) => (x > box.x0 - 1 && x < box.x1 && page.y[i]! > box.y0 && page.y[i]! < box.y1 ? [i] : []));
    const grid = gridOf(box, own, within.map((i) => ({ x: page.x[i]!, y: page.y[i]! })));
    if (!grid) continue;
    const { down, across } = grid;
    // One too short to be looked for in print is told by its frame.
    const parts = indexes.flatMap((index) => (paragraphs[index]!.cells ?? [paragraphs[index]!]).map((one) => ({ index, one })));
    const lost = parts.filter(({ one }) => !one.place).flatMap(({ index, one: { story } }) => layout.frames.filter((frame) => frame.page === on && frame.story === story).map(({ box: frame }) => ({ index, box: frame })));
    // What was joined into one row is found cell by cell.
    const inCells = (i: number): number | undefined => parts.find(({ index, one: { place, inlines } }) => paragraphs[index]!.cells && place?.page === at && i >= place.at && i < place.at + lettersOf(textOf({ inlines })).length)?.index;
    const ownerOf = (i: number): number | undefined => inCells(i) ?? owners.get(at)?.get(i) ?? lost.find((one) => holds(one.box, page.x[i]!, page.y[i]!))?.index;
    const words = [...new Set(within.map(ownerOf))];
    if (words.length < 2 || words.some((index) => index === undefined || !indexes.includes(index))) continue;
    const spots = within.map((i) => ({ i, row: down.filter((one) => one < page.y[i]!).length, column: across.filter((one) => one <= page.x[i]! + 1).length, index: ownerOf(i)! }));
    // All of each must be there.
    if (words.some((index) => spots.filter((one) => one.index === index).length < lettersOf(textOf(paragraphs[index!]!)).length)) continue;
    const placesOf = (way: "row" | "column"): number[] => [...new Set(spots.map((one) => one[way]))].sort((a, b) => a - b);
    const [rows, columns] = [placesOf("row"), placesOf("column")];
    if (rows.length < 2 || columns.length < 2 || rows.length * columns.length < CELLS) continue;
    const inCell = (row: number, column: number): number[] => [...new Set(spots.filter((one) => one.row === row && one.column === column).map(({ index }) => index))];
    // A paragraph over several cells says each of them in turn, or else all of it in the first.
    const said = new Map((words as number[]).map((index) => {
      const pieces = saidIn(paragraphs[index]!, notes).filter((text) => text !== BLANK);
      const over = new Set(spots.filter((one) => one.index === index).map(({ row, column }) => `${row}|${column}`)).size;
      return [index, pieces.length === over ? pieces : [pieces.join("、")]];
    }));
    const cellOf = (row: number, column: number): string[] => {
      const own = inCell(row, column);
      const text = own.flatMap((index) => said.get(index)!.shift() ?? []).join("、");
      if (own.length) return text ? [text] : [];
      return grid.isApart(row, column, "over") && grid.isApart(row, column, "left") ? [BLANK] : [];
    };
    const isVertical = (words as number[]).filter((index) => book.upright.has(paragraphs[index]!.story)).length * 2 > words.length;
    // Set upright, its rows are read down the page, from the right.
    const cells = isVertical ? columns.reverse().map((column) => rows.flatMap((row) => cellOf(row, column))) : rows.map((row) => columns.flatMap((column) => cellOf(row, column)));
    if (!hasPicture(book, on, box)) out.push({ words: (words as number[]).sort((a, b) => a - b), box: clipped(box, { x0: 0, y0: 0, x1: size.width, y1: size.height }), cells });
  }
  return out;
}

/** The numbers in a cell that refer to notes: those raised or in a mark of their own, and one set apart with no word right after it. An amount stands alone, or before what it counts. */
function marksOf(cell: Inline[]): { n: number; at: number; mark: string }[] {
  // A smaller number is one with the words beside it, unless it is set another way too.
  const parts = joined(cell.map((one) => (isRun(one) && one.isSmall ? { ...one, isSmall: undefined } : one))).map((one) => (isRun(one) ? one : { text: "\n", marks: null, isLifted: undefined }));
  const text = parts.map((one) => one.text).join("");
  const hasWordAt = (at: number): boolean => /^[^\S\n]*[\p{L}\p{Nd}]/u.test(text.slice(at));
  let end = 0;
  const raised = parts.flatMap((one) => {
    end += one.text.length;
    // Those in a ring are known by it.
    const isMark = /^[\s0-9０-９一二三四五六七八九十百註注,，、()（）[\]［］]+$/.test(one.text) && one.text.trim() !== "" && (one.marks?.position === "super" || !!one.isLifted || (/^\s*[0-9０-９]{1,3}\s*$/.test(one.text) && !hasWordAt(end)));
    return Array<boolean>(one.text.length).fill(isMark);
  });
  const isAfterWords = (at: number): boolean => text.slice(0, at).trim() !== "";
  /** Whether it is the power of the unit or of the small figure before it. */
  const isPower = (at: number, mark: string): boolean => /^[0-9０-９⁰¹²³⁴-⁹]+$/.test(mark) && (/(?:^|\n|[×xX*＊]\s*)\s*[0-9０-９]{1,2}$/.test(text.slice(0, at)) || (/^[23２３²³]$/.test(mark) && UNIT.test(text.slice(0, at))));
  const several = [...text.matchAll(/[0-9０-９]{1,3}(?:\s*[,，、]\s*[0-9０-９]{1,3})+/g)].filter(({ index, 0: own }) => isAfterWords(index) && raised.slice(index, index + own.length).every(Boolean));
  return [
    ...noteMarks(text, raised).flatMap(({ n, at, mark, style }) => ((SURE_STYLES.includes(style) || (style === "circled" && !hasWordAt(at + mark.length))) && isAfterWords(at) && !isPower(at, mark) ? [{ n, at, mark }] : [])),
    ...several.flatMap(({ index, 0: own }) => [...own.matchAll(/[0-9０-９]+/g)].map(({ index: from, 0: mark }) => ({ n: Number(mark.normalize("NFKC")), at: index + from, mark }))),
  ];
}

/** A cell with the number of each of these notes in it told from its words, which only its place does in print. */
function withNotesNamed(cell: Inline[], notes: ReadonlySet<number>): Inline[] {
  const marks = marksOf(cell).filter(({ n }) => notes.has(n)).sort((a, b) => b.at - a.at);
  let end = 0;
  return cell.map((one) => {
    const from = end;
    // As `marksOf` counts them.
    end += isRun(one) ? one.text.length : 1;
    if (!isRun(one)) return one;
    const own = marks.filter(({ at, mark }) => at >= from && at + mark.length <= end);
    return { ...one, text: own.reduce((text, { n, at, mark }) => `${text.slice(0, at - from).trimEnd()}（註 ${n}）${text.slice(at - from + mark.length)}`, one.text) };
  });
}

/** Whether a paragraph may be of a note printed by itself. */
const isNoteIn = ({ usual }: Pick<IdmlBook, "usual">, para: BookPara): boolean =>
  (!!para.isLooseNote || (para.isPlaced && !!para.size && para.size <= SMALL * usual.size)) && !para.isPicture && !para.isCaption && para.table === null;

/** The last note told of, and the table it is of. */
interface Counted {
  story: string;
  page: number;
  table: Plate;
  n: number;
}

/** The typed notes beside tables whose numbers are in them, and so in their pictures, where no link can be; each is of the nearest table that has its number. */
export function notesOfTables(book: IdmlBook, tables: Plate[]): Map<Plate, BookPara[]> {
  const { paragraphs, layout, print, match, isVertical } = book;
  const marked = tables.map((table) => ({ table, marks: new Set(table.words.flatMap((index) => (paragraphs[index]!.cells ?? [paragraphs[index]!]).flatMap(cellsIn).flatMap(marksOf).map(({ n }) => n))) })).filter(({ marks }) => marks.size);
  const out = new Map<Plate, BookPara[]>();
  if (!marked.length) return out;
  const gap = (a: Box, b: Box): number => Math.max(0, a.x0 - b.x1, b.x0 - a.x1) + Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  let last = null as Counted | null;
  for (const para of paragraphs) {
    if (!isNoteIn(book, para)) continue;
    const { story, page } = para;
    const n = startOf(para)?.n;
    if (n !== undefined) {
      // Its frames may be several on a page, so where it is printed tells first.
      const at = para.place?.page === page + match.offset ? print[page + match.offset] : undefined;
      const [x, y] = [at?.x[para.place!.at], at?.y[para.place!.at]];
      const frame = x !== undefined && y !== undefined ? { x0: x, y0: y, x1: x, y1: y } : layout.frames.find((one) => one.story === story && one.page === page)?.box;
      const own = marked.filter(({ table, marks }) => table.page === page && marks.has(n)).map(({ table }) => table);
      // Notes that go on counting are of one table, which is printed before them.
      const isAfter = ({ box }: Plate): number => Number(byReading(box, frame!, isVertical) > 0);
      const nearest = frame ? own.sort((a, b) => isAfter(a) - isAfter(b) || gap(a.box, frame) - gap(b.box, frame))[0] : own[0];
      const table = last?.story === story && last.page === page && n > last.n && own.includes(last.table) ? last.table : nearest;
      last = table ? { story, page, table, n } : null;
    }
    // One may go on over more paragraphs.
    if (last?.story === story && last.page === page) append(out, last.table, para);
  }
  return out;
}

/** A table that is cut out, by the page it begins on. */
interface CutTable {
  page: number;
  number: number;
  text: string;
}

export const cutTableItems = (told: CutTable[]): ReportItem[] =>
  told.length ? [{ level: "green", code: "tables-pictured", message: `有 ${told.length} 個表格，已從 PDF 擷取成圖片，替代文字是表題；沒有表題的，寫有表格的全部文字`, detail: told.map(({ text }) => text).join("\n"), pages: pagesOf(told.map(({ number }) => number)) }] : [];

/** Cuts the tables out of the PDF as they are printed, one picture for each page; what cannot be told apart from the text around stays text. */
export async function cutTables(book: IdmlBook, pdf: PdfSource, processor: ImageProcessor, titles: ReadonlySet<number>, count: number): Promise<{ plates: Plate[]; told: CutTable[] }> {
  const { paragraphs, contents, print, match } = book;
  const imprint = imprintOf(book);
  const indexOf = new Map(paragraphs.map((para, index) => [para, index]));
  const isText = (para: BookPara, index: number): boolean => !contents.has(index) && !imprint.has(index) && !para.isPicture && textOf(para).trim() !== "";
  const notesOn = (page: number): Set<number> => new Set(paragraphs.flatMap((para) => (para.page === page && isNoteIn(book, para) ? (startOf(para)?.n ?? []) : [])));
  // A row may have a picture and no word.
  const mixed = new Set(paragraphs.filter(hasMore).map(({ table }) => table));
  const tables = tablesOf(paragraphs.filter(isText)).filter((rows) =>
    // One in a single column is a list, and one row may only set words side by side.
    (rows.length > 1 || (rows[0]!.blankRows ?? 0) > 1) && rows.some((row) => columnsOf(row) > 1) && !rows.some((row) => titles.has(indexOf.get(row)!) || hasMore(row) || (row.table !== null && mixed.has(row.table))));
  const owners = ownersOf(paragraphs, print);
  const cut = cutter(book, pdf, processor);
  const plates: Plate[] = [];
  const told: CutTable[] = [];
  for (const rows of tables) {
    // A table half in pictures and half in words is worse than either.
    const parts: { page: number; words: number[]; box: Box }[] = [];
    const pages = new Set(rows.map((row) => row.page));
    for (const page of pages) {
      const words = rows.filter((row) => row.page === page).map((row) => indexOf.get(row)!);
      // Print may say the heads again on each page.
      const head = rows[0]!.table === null ? rows[0]! : (paragraphs.find(({ table }) => table === rows[0]!.table) ?? rows[0]!);
      const heads = page === head.page ? "" : lettersOf(textOf(head));
      const box = (await boxOf(book, pdf, words, owners, heads)) ?? (await bandOf(book, pdf, words, owners, heads));
      if (!box) break;
      parts.push({ page, words, box });
    }
    if (parts.length < pages.size) continue;
    const images: Uint8Array[] = [];
    for (const { page, box } of parts) {
      const { number, left, top } = print[page + match.offset]!;
      const { data } = await cut(number, shifted(box, left, top), undefined, "table");
      if (data) images.push(data);
    }
    if (images.length < parts.length) continue;
    // Its title over all the columns, which the parts of one on several pages share.
    const [head, ...under] = rows;
    // Where more rows are so, each is the title of but the rows under it.
    const others = under.filter((row, i) => i < under.length - 1 && isTitleRow(row, under.slice(i + 1)));
    const isOfAll = !others.length || (isTitle(textOf(head!).trim()) && !others.some((row) => isTitle(textOf(row).trim())));
    const title = under.length && isTitleRow(head!, under) && isOfAll ? textOf(head!).replace(/\s+/g, " ").trim() : null;
    parts.forEach((part, i) => {
      const notes = notesOn(part.page);
      const alt = title ?? `表格：${saidInRows(part.words.map((index) => saidIn(paragraphs[index]!, notes)))}`;
      plates.push({ ...part, image: { ...pictureFile(count + plates.length + 1, images[i]!, alt), hasWords: true }, isFull: false, isImageOnly: false, caption: [], isTable: true });
    });
    const { number } = print[rows[0]!.page + match.offset]!;
    told.push({ page: rows[0]!.page, number, text: excerptOn(number, rows[0]!) });
  }
  const taken = new Set([...plates.flatMap(({ words }) => words), ...titles]);
  const small = new Map<number, number[]>();
  paragraphs.forEach((para, index) => {
    if (isText(para, index) && para.table === null && !taken.has(index) && !hasMore(para) && textOf(para).trim().length <= ROW_CHARS) append(small, para.page, index);
  });
  for (const [page, indexes] of small) {
    if (indexes.length < 2) continue;
    for (const { words, box, cells } of await griddedOn(book, pdf, page, indexes, owners, notesOn(page))) {
      const { number, left, top } = print[page + match.offset]!;
      const { data } = await cut(number, shifted(box, left, top), undefined, "table");
      if (!data) continue;
      // Its notes go under it, which they do where its first words were.
      const hasNotes = words.some((index) => (paragraphs[index]!.cells ?? [paragraphs[index]!]).flatMap(cellsIn).flatMap(marksOf).some(({ n }) => notesOn(page).has(n)));
      plates.push({ page, words, box, image: { ...pictureFile(count + plates.length + 1, data, `表格：${saidInRows(cells)}`), hasWords: true }, isFull: false, isImageOnly: false, caption: [], isTable: true, isLoose: !hasNotes && words.some((index) => paragraphs[index]!.isPlaced) });
      told.push({ page, number, text: excerptOn(number, paragraphs[words[0]!]!) });
    }
  }
  return { plates, told };
}
