import { clean, clusters, isLabel, isRaisable, LABEL, LABEL_MAX, NOTE, NUMBER, raise, raisedBy, type Raise, type WordCell, type WordTable, type WordTables } from "./word.js";
import { DESCENT, type PdfChar, type PdfRead } from "./pdf.js";

/** A cell that has text, and where each unit of it stands in the PDF. */
export interface CellSpan {
  cell: WordCell;
  /** The cell's text as compared, a unit for each entry of `at`. */
  text: string;
  /** For each unit its position in `PdfRead.chars`, -1 for a NOTE or NUMBER. */
  at: number[];
  /** The numbers Word gave by itself, by the unit of their NUMBER. */
  labels: Map<number, { text: string; page: number }>;
}

/** Text the PDF has within a table beyond its cells' own. */
interface Extra {
  kind: "number" | "note" | "header";
  from: number;
  to: number;
  /** How many rows a header repeats. */
  rows?: number;
}

export interface TableHit {
  spans: CellSpan[];
  extras: Extra[];
  /** The position after the last character. */
  end: number;
}

export interface Difference {
  /** Counts from 1. */
  row: number;
  word: string;
  pdf: string;
}

export type Location =
  | { table: WordTable; hit: TableHit }
  | { table: WordTable; problem: "no-text" | "not-found" }
  /** The same text stands in the PDF another number of times than in the manuscript. */
  | { table: WordTable; problem: "several"; pages: number[] }
  | { table: WordTable; problem: "differs"; page: number; differences: Difference[] };

/** How much may stand between a table's two parts at a page's end: a footer, a header, a short note. */
const PAGE_GAP = 160;
/** Matches nothing. */
const NONE = "\u0003";

const unitsIn = (pdf: PdfRead, text: string): string => Array.from(clean(text), pdf.unit).join("");
const withoutMarks = (text: string): string => text.replaceAll(NUMBER, "").replaceAll(NOTE, "");
/** The first text without a number or a note's mark in it, which the PDF writes out. */
const opening = (text: string, length: number): string =>
  (text.replaceAll(NOTE, NUMBER).split(NUMBER).find(Boolean) ?? "").slice(0, length);

interface Cell {
  cell: WordCell;
  text: string;
}

const headerText = (cells: Cell[], rows: number): string => withoutMarks(cells.filter(({ cell }) => cell.row < rows).map(({ text }) => text).join(""));

/** Where the table's text stands in each of its columns, from left to right. */
type Columns = Map<number, [left: number, right: number]>;

function columnsOf(pdf: PdfRead, cells: { cell: WordCell; at: number[] }[]): Columns {
  const columns: Columns = new Map();
  for (const { cell, at } of cells) {
    for (const i of at) {
      if (i < 0) continue;
      const { x0, x1 } = pdf.chars[i]!;
      const [left, right] = columns.get(cell.col) ?? [x0, x1];
      columns.set(cell.col, [Math.min(left, x0), Math.max(right, x1)]);
    }
  }
  return columns;
}

const isOneLine = (a: PdfChar, b: PdfChar): boolean => a.page === b.page && Math.abs(a.y1 - b.y1) < Math.min(a.size, b.size) * 0.5;

/** The lines of text from one position to another, by how they stand on the page. */
function linesIn(pdf: PdfRead, from: number, to: number): { chars: PdfChar[]; from: number; to: number }[] {
  const lines: { chars: PdfChar[]; from: number; to: number }[] = [];
  for (let i = from; i < to; i += 1) {
    const char = pdf.chars[i]!;
    const last = lines.at(-1);
    if (last && isOneLine(last.chars.at(-1)!, char)) {
      last.chars.push(char);
      last.to = i + 1;
    } else lines.push({ chars: [char], from: i, to: i + 1 });
  }
  return lines;
}

const baseOf = ({ y1, size }: PdfChar): number => y1 - size * DESCENT;

const NOTE_MARK = /[\d*†‡§a-z()[\]（）①-⑳]/iu;
const NOTE_MARK_MAX = 6;

/**
 * How many characters from `p` are a note's mark, after the text it belongs to.
 * It is smaller than that text or above its line, and close to it: a digit of the text's own size may be a wrong number.
 */
function noteMarkAt(pdf: PdfRead, p: number, before: PdfChar[], isFirst: boolean): number {
  const { chars } = pdf;
  const first = chars[p];
  const last = before.at(-1);
  if (!first || !last) return 0;
  const size = Math.max(...before.map((char) => char.size));
  const isClose = first.page === last.page && first.x0 - last.x1 > -size * 0.3 && first.x0 - last.x1 < size * 1.2 && first.y0 < last.y1 && first.y1 > last.y0;
  if (!isFirst && !isClose) return 0;
  const isOff = first.size < size * 0.85 || (!isFirst && baseOf(last) - baseOf(first) > size * 0.15);
  if (!isOff) return 0;
  let length = 0;
  while (length < NOTE_MARK_MAX) {
    const char = chars[p + length];
    if (!char || !NOTE_MARK.test(char.c) || Math.abs(char.size - first.size) > 0.2) break;
    const previous = chars[p + length - 1]!;
    if (length && (!isOneLine(previous, char) || Math.abs(char.x0 - previous.x1) > first.size * 0.3)) break;
    length += 1;
  }
  return length;
}

const textOf = (line: PdfChar[]): string => line.map(({ c }) => c).join("");
const wordsOf = (line: PdfChar[]): string => textOf(line).replace(/\d+/g, "");

/** A page's own number as pages have it: 12, - 12 -, 12 / 34, 第12頁, Page 12 of 34. */
const PAGE_NUMBER = /^([-–—~·])?(?:第|page|p\.?)?(?:\d{1,4}|[ivxlc]{1,7}|[〇一二三四五六七八九十百]{1,5})頁?(?:(?:[/／]|of|[,，]?共)\d{1,4}頁?)?\1$/iu;

/** Cells stand further apart than this, by the size of their text; a full-width space is narrower. */
const PARTS_APART = 1.2;

/** The parts of a line that stand apart, as the cells of a row do. */
function partsOf(line: PdfChar[]): string[] {
  const parts: string[] = [];
  line.forEach((char, i) => {
    if (i && char.x0 - line[i - 1]!.x1 < char.size * PARTS_APART) parts.push(parts.pop()! + char.c);
    else parts.push(char.c);
  });
  return parts;
}

/** What other pages have at the same height as a line. */
function onOtherPages(pdf: PdfRead, line: PdfChar[]): PdfChar[][] {
  const { page: own, y1 } = line[0]!;
  return pdf.pages.flatMap(({ start, end }, i) => (i + 1 === own ? [] : [pdf.chars.slice(start, end).filter((char) => Math.abs(char.y1 - y1) < 2)]));
}

/** Text this much smaller than the table's is a note at the page's foot. */
const NOTE_SIZE = 0.95;
/** The next row stands no further off than this, by the largest gap between the table's lines there. */
const ROW_GAP = 1.25;
/** What takes the place of that gap where the table has one line there, by the size of its text. */
const ROW_GAP_ALONE = 3;

/** How far from the table another row of it may stand. */
function rowReach(lines: { chars: PdfChar[] }[]): number {
  const gaps = lines.slice(1).map(({ chars }, i) => chars[0]!.y0 - lines[i]!.chars[0]!.y1);
  const { size } = lines.at(-1)!.chars[0]!;
  return ROW_GAP * Math.max(gaps.length ? size : size * ROW_GAP_ALONE, ...gaps);
}

/** Every length at which a text may begin with a number or bullet, as 1.1990 does with 1. and more. */
const labelLengths = (text: string): number[] =>
  Array.from({ length: Math.min(LABEL_MAX, text.length - 1) }, (_, i) => i + 1).filter((length) => isLabel(text.slice(0, length)));

/** What is left of a note after a line of it, for each way to read the numbers Word gives its items; none where it has other text. */
function restsOf(note: string, line: string): string[] {
  for (let i = 0; i < line.length; i += 1) {
    if (note[i] === NUMBER) {
      const rest = note.slice(i + 1);
      return [...labelLengths(line.slice(i)), 0].flatMap((length) => restsOf(rest, line.slice(i + length)));
    }
    if (note[i] !== line[i]) return [];
  }
  return [note.slice(line.length)];
}

/** The lines that are the manuscript's own footnotes, by where they start: each from its mark to its end, over as many lines as it takes. */
function noteLines(pdf: PdfRead, lines: { chars: PdfChar[]; from: number }[], notes: string[]): Set<number> {
  const found = new Set<number>();
  /** The lines of the note being read, and what is still to come of it, for each note that it may be. */
  let read: number[] = [];
  let rests: string[] = [];
  lines.forEach(({ chars, from }, i) => {
    // A small raised mark may stand as a line of its own, right before the one it belongs to.
    const mark = lines[i - 1]?.chars ?? [];
    const [last, first] = [mark.at(-1), chars[0]!];
    const isMarked = !!last && mark.length <= NOTE_MARK_MAX && mark.every(({ c }) => NOTE_MARK.test(c)) && last.page === first.page && last.y0 < first.y1 && last.y1 > first.y0 && Math.abs(first.x0 - last.x1) < first.size;
    const own = chars.map(({ c }) => pdf.unit(c)).join("");
    const lengths = Array.from({ length: Math.min(NOTE_MARK_MAX, chars.length - 1) }, (_, n) => n + 1).filter((length) => chars.slice(0, length).every(({ c }) => NOTE_MARK.test(c)));
    const texts = [...(isMarked ? [own] : []), ...lengths.map((length) => own.slice(length))];
    const next = rests.flatMap((rest) => restsOf(rest, own));
    if (next.length) {
      read.push(from);
      rests = next;
    } else {
      rests = texts.flatMap((text) => notes.flatMap((note) => restsOf(note, text)));
      read = rests.length ? [...(isMarked ? [lines[i - 1]!.from] : []), from] : [];
    }
    if (rests.includes("")) read.forEach((one) => found.add(one));
    rests = rests.filter(Boolean);
  });
  return found;
}

/**
 * The first line between a table's two parts, at a page's end, that may be a row the manuscript has not.
 * Only what is surely none is left out: a page's number, a header or footer that other pages have too, and notes, in small text or as the manuscript has them.
 */
function rowBetween(pdf: PdfRead, notes: string[], start: number, before: number, after: number): string | null {
  const { chars, pages } = pdf;
  const [above, below] = [chars[before - 1]!, chars[after]!];
  const foot = linesIn(pdf, before, pages[above.page - 1]!.end);
  const head = linesIn(pdf, pages[below.page - 1]!.start, after);
  const reach = rowReach(linesIn(pdf, Math.max(start, pages[above.page - 1]!.start), before));
  const isRow = (line: PdfChar[], next: PdfChar): boolean => {
    // Some PDFs have a page's foot before its text.
    const gap = Math.max(line[0]!.y0 - next.y1, next.y0 - line[0]!.y1);
    const parts = partsOf(line);
    const hasLetters = /\p{L}/u.test(textOf(line));
    if (parts.length === 1 && PAGE_NUMBER.test(parts[0]!)) return gap < reach && !onOtherPages(pdf, line).some((other) => PAGE_NUMBER.test(textOf(other)));
    if (!hasLetters) return /\p{N}/u.test(textOf(line)) || parts.length > 1;
    if (line[0]!.size < Math.min(above.size, below.size) * NOTE_SIZE) return false;
    if (parts.filter((part) => !/\p{L}/u.test(part)).length > 1) return true;
    return !onOtherPages(pdf, line).some((other) => wordsOf(other) === wordsOf(line));
  };
  const noted = noteLines(pdf, foot, notes);
  const found = foot.find(({ chars: line, from }) => !noted.has(from) && isRow(line, above)) ?? head.find(({ chars: line }) => isRow(line, below));
  return found ? textOf(found.chars) : null;
}

/** A shorter piece of a paragraph may be there by chance. */
const PIECE_MIN = 8;

/** What the manuscript has outside the table: whole paragraphs and rows, and where other tables stand in the PDF. */
interface Around {
  texts: { text: string; isNumbered: boolean }[];
  places: [from: number, to: number][];
}

/** Whether a line is a paragraph or a row of the manuscript, or a long one's first or last line, with any number Word gives it. */
function isKnown(line: string, { texts }: Around): boolean {
  const isOf = (own: string, text: string): boolean => own === text || (own.length >= PIECE_MIN && (text.startsWith(own) || text.endsWith(own)));
  const numbers = labelLengths(line);
  return texts.some(({ text, isNumbered }) => isOf(line, text) || (isNumbered && numbers.some((length) => isOf(line.slice(length), text))));
}

/** A line right before or after the table that is set in its columns and stands nowhere in the manuscript: a row more than it has. */
function rowBeside(pdf: PdfRead, { spans, end }: TableHit, headers: Header[], around: Around): string | null {
  const { chars, pages } = pdf;
  const start = spans.flatMap(({ at }) => at).find((i) => i >= 0)!;
  const last = chars[end - 1]!;
  const columns = [...columnsOf(pdf, spans).values()];
  const reachOf = (page: number): number => rowReach(linesIn(pdf, Math.max(start, pages[page - 1]!.start), Math.min(end, pages[page - 1]!.end)));
  const isRow = ({ chars: line, from, to }: { chars: PdfChar[]; from: number; to: number }): boolean => {
    if (around.places.some((place) => place[0] < to && place[1] > from)) return false;
    const text = line.map(({ c }) => pdf.unit(c)).join("");
    const held = columns.filter(([left, right]) => line.some(({ x0, x1 }) => x1 > left && x0 < right));
    return partsOf(line).length > 1 && held.length > 1 && !isKnown(text, around);
  };
  const isMargin = (line: PdfChar[]): boolean => (partsOf(line).length === 1 && PAGE_NUMBER.test(textOf(line))) || onOtherPages(pdf, line).some((other) => wordsOf(other) === wordsOf(line) && /\p{L}/u.test(textOf(other)));
  const above = linesIn(pdf, pages[chars[start]!.page - 1]!.start, start).at(-1);
  if (above && chars[start]!.y0 - above.chars[0]!.y1 < reachOf(chars[start]!.page) && chars[start]!.y0 > above.chars[0]!.y0 && isRow(above)) return textOf(above.chars);
  const below = linesIn(pdf, end, pages[last.page - 1]!.end).find(({ chars: line }) => !isMargin(line));
  if (below) {
    const { y0 } = below.chars[0]!;
    return y0 > last.y0 && y0 - last.y1 < reachOf(last.page) && isRow(below) ? textOf(below.chars) : null;
  }
  // The table ends its page, so that a row more would be at the head of the next.
  const after = pages[last.page];
  const next = after && linesIn(pdf, after.start, after.end).find(({ chars: line }) => !isMargin(line) && !headers.some(({ text }) => text === line.map(({ c }) => pdf.unit(c)).join("")));
  return next && isRow(next) ? textOf(next.chars) : null;
}

/**
 * Reads the cells in order from `start`, null where the PDF has other text.
 * All it may have besides is numbers, notes' marks, and at a page's end what stands around the text there.
 */
function follow(pdf: PdfRead, notes: string[], cells: Cell[], start: number, headers: Header[]): TableHit | null {
  const { text, chars, pages } = pdf;
  const pageStarts = new Set(pages.map((page) => page.start));
  const extras: Extra[] = [];
  const spans: CellSpan[] = [];
  /** Where the text goes on past the end of its page, -1 where it does not. */
  const resume = (from: number, rest: string): number => {
    const probe = opening(rest, 14);
    if (!probe || from >= text.length) return -1;
    const page = from > 0 ? chars[from - 1]!.page : 1;
    if (page >= pages.length) return -1;
    const { end } = pages[page - 1]!;
    if (end - from > PAGE_GAP) {
      const foot = linesIn(pdf, from, end);
      const noted = noteLines(pdf, foot, notes);
      if (foot.reduce((sum, line) => sum + (noted.has(line.from) ? 0 : line.chars.length), 0) > PAGE_GAP) return -1;
    }
    const top = pages[page]!.start;
    const room = PAGE_GAP + (headers[0]?.text.length ?? 0) + probe.length;
    const header = headers.find((one) => text.slice(top, top + room).includes(one.text));
    const repeated = header ? text.indexOf(header.text, top) : -1;
    const after = header ? repeated + header.text.length : top;
    const hit = text.slice(after, top + room).indexOf(probe);
    if (hit < 0) return -1;
    // A number of the row's own may stand right before it.
    const rowStart = (at: number): number => {
      let p = at;
      while (p > top && at - p < LABEL_MAX && isOneLine(chars[p - 1]!, chars[at]!) && isLabel(text.slice(p - 1, at))) p -= 1;
      return p;
    };
    const next = rowStart(after + hit);
    if (rowBetween(pdf, notes, start, from, header ? repeated : next) || (header && next > after)) return -1;
    if (header) extras.push({ kind: "header", from: repeated, to: after, rows: header.rows });
    return after + hit;
  };
  let p = start;
  for (const [index, { cell, text: own }] of cells.entries()) {
    const at: number[] = [];
    const labels: CellSpan["labels"] = new Map();
    for (let i = 0; i < own.length; i += 1) {
      const unit = own[i]!;
      if (unit === NUMBER) {
        at.push(-1);
        const label = LABEL.exec(text.slice(p, p + LABEL_MAX));
        // A cell with only a number is told from a page's number by the cell after it.
        const next = cells[index + 1]?.text ?? "";
        const rest = own === NUMBER && !next.startsWith(NUMBER) ? next : own.slice(i + 1);
        if (!label && (!rest || rest[0] === text[p])) continue;
        const probe = rest.split(NUMBER)[0]!.split(NOTE)[0]!.slice(0, 10);
        let base = p;
        let length = probe ? text.slice(p, p + 14 + probe.length).indexOf(probe) : (label?.[0].length ?? 0);
        if (length < 0) {
          const top = resume(p, rest);
          if (top < 0) return null;
          length = /(?:\d+|[一二三四五六七八九十]+)[.)、）]?$/u.exec(text.slice(Math.max(0, top - 8), top))?.[0].length ?? 0;
          base = top - length;
        }
        // The page's own number may stand between, at the foot of the page before.
        const top = pages[(chars[base + length] ?? chars[base + length - 1])!.page - 1]!.start;
        if (length && top > base) {
          length -= top - base;
          base = top;
        }
        if (length > 0) {
          const found = text.slice(base, base + length);
          if (!isLabel(found) || linesIn(pdf, base, base + length).length > 1) return null;
          extras.push({ kind: "number", from: base, to: base + length });
          labels.set(i, { text: found, page: chars[base]!.page });
        }
        p = base + Math.max(length, 0);
        continue;
      }
      if (unit === NOTE) {
        at.push(-1);
        const read = at.filter((one) => one >= 0).map((one) => chars[one]!);
        // A mark before any text of its cell is held against the cell before.
        const before = read.length ? read : (spans.at(-1)?.at ?? []).filter((one) => one >= 0).map((one) => chars[one]!);
        const length = noteMarkAt(pdf, p, before, !read.length);
        if (length) extras.push({ kind: "note", from: p, to: p + length });
        p += length;
        continue;
      }
      // What stands at the head of a page may begin with the very character looked for.
      const isElsewhere = p > start && pageStarts.has(p) && (!text.startsWith(opening(own.slice(i), 14), p) || headers.some((one) => text.startsWith(one.text, p)));
      const next = text[p] !== unit || isElsewhere ? resume(p, own.slice(i)) : p;
      if (next < 0 && text[p] !== unit) return null;
      if (next >= 0) p = next;
      at.push(p);
      p += 1;
    }
    spans.push({ cell, text: own, at, labels });
  }
  return { spans, extras, end: p };
}

export type Box = [left: number, top: number, right: number, bottom: number];

export const boxOf = (pdf: PdfRead, at: number[]): Box =>
  at.reduce<Box>(
    (box, i) => {
      const { x0, y0, x1, y1 } = pdf.chars[i]!;
      return [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)];
    },
    [Infinity, Infinity, -Infinity, -Infinity],
  );

/** Text closer than this to the text before it, by its size, is in one cell with it. */
const CELL_GAP_MIN = 0.15;
/** How far apart two parts of a line stand in two cells, in points. */
const CELLS_APART = 3;

/** An empty cell, where a difference is only in which cells are. */
const EMPTY = "（空）";

/** A row whose text stands in other cells of the PDF, with the same characters in all; null where there is none. */
function misplacedRow(pdf: PdfRead, spans: CellSpan[]): Difference | null {
  const cells = spans.map(({ cell, at }) => ({ cell, at: at.filter((i) => i >= 0) })).filter(({ at }) => at.length);
  const pageOf = (i: number): number => pdf.chars[i]!.page;
  const isTouching = (a: number, b: number): boolean => {
    const [last, first] = [pdf.chars[a]!, pdf.chars[b]!];
    return b === a + 1 && isOneLine(last, first) && Math.abs(first.x0 - last.x1) < first.size * CELL_GAP_MIN;
  };
  // Whatever its row, a cell stands in its own column, clear of those before and after.
  const isAcross = (one: (typeof cells)[number], other: (typeof cells)[number]): boolean => {
    const page = pageOf(one.at[0]!);
    const there = other.at.filter((i) => pageOf(i) === page);
    if (other.cell.row === one.cell.row || !there.length) return false;
    const [a, b] = [boxOf(pdf, there), boxOf(pdf, one.at.filter((i) => pageOf(i) === page))];
    return (other.cell.col + other.cell.cols <= one.cell.col && b[0] < a[2] - 2) || (one.cell.col + one.cell.cols <= other.cell.col && a[0] < b[2] - 2);
  };
  // The row that is wrong is at odds with all the others, and each of them with it alone.
  const faults = new Map<number, number>();
  for (const one of cells) {
    const { row, col } = one.cell;
    const isJoined = cells.some((other) => other.cell.row === row && other.cell.col < col && isTouching(other.at.at(-1)!, one.at[0]!));
    const count = isJoined ? Infinity : cells.filter((other) => isAcross(one, other)).length;
    if (count) faults.set(row, (faults.get(row) ?? 0) + count);
  }
  if (!faults.size) return null;
  const [row] = [...faults].reduce((worst, one) => (one[1] > worst[1] ? one : worst));
  const own = spans.filter(({ cell }) => cell.row === row);
  const line = own.flatMap(({ at }) => at.filter((i) => i >= 0));
  const text = line.map((i, n) => {
    const [last, char] = [pdf.chars[line[n - 1] ?? i]!, pdf.chars[i]!];
    return (n && (!isOneLine(last, char) || char.x0 - last.x1 > CELLS_APART) ? "｜" : "") + char.c;
  });
  const texts = own.map(({ cell }) => withoutMarks(clean(cell.raw)));
  const difference = { row: row + 1, word: texts.join("｜"), pdf: text.join("").slice(0, SHOWN_MAX) };
  if (difference.word !== difference.pdf) return difference;
  // The same cells further along the row: only the empty ones show it.
  const columns = [...columnsOf(pdf, cells.filter(({ cell }) => cell.row !== row))].sort(([a], [b]) => a - b);
  const shown = (textAt: (col: number, box: [number, number]) => string): string => columns.map(([col, box]) => textAt(col, box) || EMPTY).join("｜");
  const moved = own.map(({ at }, i) => ({ text: texts[i]!, box: boxOf(pdf, at.filter((one) => one >= 0)) }));
  return {
    row: row + 1,
    word: shown((col) => own.map(({ cell }, i) => (cell.col === col ? texts[i] : "")).join("")),
    pdf: shown((_, [left, right]) => moved.filter(({ box }) => box[0] < right && box[2] > left).map((one) => one.text).join("")),
  };
}

/** Which way a character of a cell stands off its line, undefined where the cell has no text on the line to tell by. */
export function raisedIn(cell: PdfChar[], char: PdfChar): Raise | null | undefined {
  if (char.raised) return char.raised;
  const size = Math.max(...cell.map((one) => one.size));
  if (char.size > size * 0.9) return null;
  const at = cell.indexOf(char);
  const beside = cell
    .map((one, i) => ({ one, away: Math.abs(i - at) }))
    .filter(({ one }) => one.page === char.page && one.size > size * 0.9 && Math.abs(baseOf(one) - baseOf(char)) < size * 0.6)
    .sort((a, b) => a.away - b.away)[0]?.one;
  if (!beside) return undefined;
  const above = (baseOf(beside) - baseOf(char)) / size;
  return above > 0.12 ? "up" : above < -0.05 ? "down" : null;
}

/** A cell with a digit that stands above or below the line on one side only, so that 82 is not taken for 8². */
function unevenCell(pdf: PdfRead, spans: CellSpan[]): Difference | null {
  for (const { cell, at } of spans) {
    const chars = at.filter((i) => i >= 0).map((i) => pdf.chars[i]!);
    const read = clusters(cell.raw).reduce<{ unit: number; isSame: boolean }>(
      ({ unit, isSame }, c) => {
        const own = clean(c);
        const char = pdf.chars[at[unit] ?? -1];
        const there = char && isRaisable(own) ? raisedIn(chars, char) : undefined;
        return { unit: unit + Array.from(own).length, isSame: isSame && (there === undefined || there === raisedBy(c)) };
      },
      { unit: 0, isSame: true },
    );
    if (read.isSame) continue;
    const pdfText = chars.map((char) => {
      const to = raisedIn(chars, char);
      return to ? raise(char.c, to) : char.c;
    });
    return { row: cell.row + 1, word: withoutMarks(cell.raw).trim(), pdf: pdfText.join("").slice(0, SHOWN_MAX) };
  }
  return null;
}

/** Whether the cells of a row stand side by side and the rows below one another, unlike the same words in a paragraph. */
function isLaidOut(pdf: PdfRead, spans: CellSpan[]): boolean {
  const cells = spans.map(({ cell, at }) => ({ cell, at: at.filter((i) => i >= 0) })).filter(({ at }) => at.length);
  const pageOf = (i: number): number => pdf.chars[i]!.page;
  let hasPair = false;
  for (const a of cells) {
    for (const b of cells) {
      const page = pageOf(a.at[0]!);
      if (page !== pageOf(b.at[0]!)) continue;
      if (a.cell.row === b.cell.row && a.cell.col < b.cell.col) {
        const [, , right] = boxOf(pdf, a.at.filter((i) => pageOf(i) === page));
        const [left] = boxOf(pdf, b.at.filter((i) => pageOf(i) === page));
        if (left < right - 2) return false;
        if (left - right > CELLS_APART) hasPair = true;
      }
      if (a.cell.row < b.cell.row && a.cell.col === b.cell.col && pdf.chars[b.at[0]!]!.y0 < pdf.chars[a.at[0]!]!.y0 + 2) return false;
    }
  }
  const count = (key: "row" | "col"): number => new Set(cells.map(({ cell }) => cell[key])).size;
  return hasPair || (count("col") === 1 && count("row") > 1);
}

/** Where the table may begin: at its first words, or at a number before them. */
function starts(pdf: PdfRead, cells: Cell[]): number[] {
  const probe = opening(cells[0]!.text, 6) || opening(cells.map(({ text }) => text).join(""), 6) || NONE;
  const numbered = Array.from({ length: cells[0]!.text.startsWith(NUMBER) ? LABEL_MAX + 1 : 1 }, (_, back) => back);
  const found: number[] = [];
  for (let p = pdf.text.indexOf(probe); p >= 0; p = pdf.text.indexOf(probe, p + 1)) {
    found.push(...numbered.map((back) => p - back).filter((at) => at >= 0));
  }
  return found;
}

/** What the PDF may repeat at the head of a page: all the rows Word marks for it, or fewer. */
interface Header {
  rows: number;
  text: string;
}

const headersOf = (cells: Cell[], rows: number): Header[] =>
  Array.from({ length: rows }, (_, i) => ({ rows: rows - i, text: headerText(cells, rows - i) })).filter(({ text }) => text);

/** The places that have the table, and what is in another cell at one that would. */
function hitsOf(pdf: PdfRead, notes: string[], cells: Cell[], headerRows: number): { hits: TableHit[]; misplaced: { page: number; differences: Difference[] } | null } {
  const headers = headersOf(cells, headerRows);
  const hits = new Map<number, TableHit>();
  let misplaced: { page: number; differences: Difference[] } | null = null;
  for (const start of starts(pdf, cells)) {
    const hit = follow(pdf, notes, cells, start, headers);
    // Two starts that end alike are one table, the later with its first number read too.
    if (!hit || !isLaidOut(pdf, hit.spans)) continue;
    const wrong = misplacedRow(pdf, hit.spans) ?? unevenCell(pdf, hit.spans);
    if (wrong) misplaced = { page: pdf.chars[hit.end - 1]!.page, differences: [wrong] };
    else hits.set(hit.end, hit);
  }
  return { hits: [...hits.values()].sort((a, b) => a.end - b.end), misplaced };
}

const SEEDS_PER_CELL = 40;
/** How far apart two cells next to each other may stand in the PDF's text. */
const CELL_GAP = 220;
const SHOWN_MAX = 80;
/** The share of the table's text that must be there for its differences to say anything. */
const ALIKE_MIN = 0.6;

/** The cells that differ, at the place between `from` and `to` most like the table; null where none is. */
function differencesOf(pdf: PdfRead, notes: string[], cells: Cell[], headerRows: number, from: number, to: number): { page: number; differences: Difference[] } | null {
  const texts = cells.map(({ text }) => withoutMarks(text));
  const seeds = new Set<number>();
  for (const text of texts.filter(Boolean)) {
    let count = 0;
    for (let p = pdf.text.indexOf(text, from); p >= 0 && p < to && count < SEEDS_PER_CELL; p = pdf.text.indexOf(text, p + 1)) {
      seeds.add(p);
      count += 1;
    }
  }
  let best = { length: 0, reach: 0, start: 0, missing: new Set<number>() };
  for (const start of seeds) {
    let p = start;
    let length = 0;
    const missing = new Set<number>();
    texts.forEach((text, i) => {
      const q = pdf.text.indexOf(text, p);
      if (q >= 0 && q < to && q - p < CELL_GAP) {
        length += text.length;
        p = q + text.length;
      } else missing.add(i);
    });
    if (length > best.length || (length === best.length && p - start < best.reach)) best = { length, reach: p - start, start, missing };
  }
  if (best.length < texts.reduce((sum, text) => sum + text.length, 0) * ALIKE_MIN) return null;
  const headers = headersOf(cells, headerRows);
  const differences: Difference[] = [];
  let p = best.start;
  let waiting: { row: number; text: string }[] = [];
  const flush = (pdfText: string, row: number): void => {
    differences.push({ row: (waiting[0]?.row ?? row) + 1, word: pdf.shown(waiting.map(({ text }) => text).join("｜")), pdf: pdf.shown(pdfText.slice(0, SHOWN_MAX)) });
    waiting = [];
  };
  cells.forEach(({ cell, text: own }, i) => {
    const text = texts[i]!;
    if (best.missing.has(i)) {
      waiting.push({ row: cell.row, text });
      return;
    }
    const q = pdf.text.indexOf(text, p);
    const gap = q > p && i > 0 ? pdf.text.slice(p, q) : "";
    const isNumber = own.startsWith(NUMBER) && isLabel(gap);
    const isSamePage = pdf.chars[p - 1]?.page === pdf.chars[q]?.page;
    const header = headers.find((one) => gap.includes(one.text));
    const between = gap && !isSamePage ? rowBetween(pdf, notes, best.start, p, header ? pdf.text.indexOf(header.text, p) : q) : null;
    if (waiting.length || (gap && !header && isSamePage && !isNumber)) flush(gap, cell.row);
    else if (between) flush(between, cell.row);
    p = q + text.length;
    if (own.endsWith(NOTE)) p += noteMarkAt(pdf, p, pdf.chars.slice(q, p), false);
  });
  if (waiting.length) flush(pdf.text.slice(p, p + waiting.reduce((sum, { text }) => sum + text.length, 0)), waiting[0]!.row);
  // The same words, but not laid out as a table.
  return differences.length ? { page: pdf.chars[best.start]!.page, differences } : null;
}

/** Finds each table in the PDF by its cells' text, in order, and by how they stand on the page. */
export function locateTables(pdf: PdfRead, { tables, body, notes: rawNotes }: WordTables): Location[] {
  const notes = rawNotes.map((raw) => unitsIn(pdf, raw).replaceAll(NOTE, "")).filter(withoutMarks);
  const read = tables.map((table) => {
    const cells = table.cells.map((cell) => ({ cell, text: unitsIn(pdf, cell.raw) })).filter(({ text }) => text);
    return { table, cells, key: cells.map(({ cell: { row, col, rows, cols }, text }) => [row, col, rows, cols, text].join("\t")).join("\n"), ...(cells.length ? hitsOf(pdf, notes, cells, table.headerRows) : { hits: [], misplaced: null }) };
  });
  const textOfRaw = (raw: string): Around["texts"][number] => ({ text: withoutMarks(unitsIn(pdf, raw)), isNumbered: raw.trimStart().startsWith(NUMBER) });
  const paragraphs = body.map(textOfRaw);
  const placeOf = ({ spans, end }: TableHit): [number, number] => [spans.flatMap(({ at }) => at).find((i) => i >= 0)!, end];
  // A table that was not found is known by its rows only.
  const rowsOf = ({ cells }: WordTable): Around["texts"] => [...new Set(cells.map(({ row }) => row))].map((row) => textOfRaw(cells.filter((cell) => cell.row === row).map(({ raw }) => raw).join("")));
  const aroundOf = (table: WordTable, own: TableHit): Around => {
    const others = read.filter((one) => one.table !== table);
    return {
      texts: [...paragraphs, ...others.filter(({ hits }) => !hits.length).flatMap((one) => rowsOf(one.table))].filter(({ text }) => text),
      places: others.flatMap(({ hits }) => hits).filter((hit) => hit.end !== own.end).map(placeOf),
    };
  };
  const found = read.map(({ table, cells, key, hits }): Location | null => {
    if (!cells.length) return { table, problem: "no-text" };
    if (!hits.length) return null;
    // Tables of the same text can be told apart only by their order.
    const alike = read.filter((one) => one.key === key);
    const hit = hits.length === alike.length ? hits[alike.findIndex((one) => one.table === table)] : undefined;
    const more = hit && rowBeside(pdf, hit, headersOf(cells, table.headerRows), aroundOf(table, hit));
    if (more) return { table, problem: "differs", page: pdf.chars[hit.end - 1]!.page, differences: [{ row: Math.max(...table.cells.map(({ row, rows }) => row + rows)) + 1, word: "", pdf: more.slice(0, SHOWN_MAX) }] };
    return hit ? { table, hit } : { table, problem: "several", pages: [...new Set(hits.map(({ spans }) => pdf.chars[spans.flatMap(({ at }) => at).find((i) => i >= 0)!]!.page))] };
  });
  const hitOf = (location: Location | null | undefined): TableHit | null => (location && "hit" in location ? location.hit : null);
  return found.map((location, i): Location => {
    if (location) return location;
    const { table, cells, misplaced } = read[i]!;
    if (misplaced) return { table, problem: "differs", ...misplaced };
    const before = hitOf(found.slice(0, i).reverse().find(hitOf))?.end ?? 0;
    const after = hitOf(found.slice(i + 1).find(hitOf))?.spans.flatMap(({ at }) => at).find((at) => at >= 0) ?? pdf.text.length;
    const differing = differencesOf(pdf, notes, cells, table.headerRows, before, after);
    return differing ? { table, problem: "differs", ...differing } : { table, problem: "not-found" };
  });
}

const BODY_CHARS_MIN = 4;

/**
 * The paragraphs outside tables that the PDF does not have, a sign that it is of another version.
 * Only CJK characters and digits are compared, as a PDF's Latin ligatures and marks may read as something else.
 */
export function missingParagraphs(pdf: PdfRead, body: string[]): string[] {
  const isKept = (c: string): boolean => /[\p{Script=Han}\d]/u.test(c);
  const pageStarts = new Set<number>();
  let text = "";
  let page = 0;
  pdf.chars.forEach(({ c, page: own }, i) => {
    if (!isKept(c)) return;
    if (own !== page) pageStarts.add(text.length);
    page = own;
    text += pdf.text[i]!;
  });
  const nextPage = (from: number): number => {
    let p = from;
    while (p < text.length && !pageStarts.has(p)) p += 1;
    return p;
  };
  const stands = (own: string, start: number): boolean => {
    let p = start;
    for (let i = 0; i < own.length; i += 1) {
      if (own[i] === NOTE) {
        const digits = /^\d+/.exec(text.slice(p, p + 4))?.[0].length ?? 0;
        for (let n = digits; n > 0; n -= 1) {
          if (text[p + n] !== own[i + 1] && i + 1 < own.length) continue;
          p += n;
          break;
        }
        continue;
      }
      const rest = own.slice(i).split(NOTE)[0]!.slice(0, 10);
      const isElsewhere = i > 0 && pageStarts.has(p) && !text.startsWith(rest, p);
      if (text[p] !== own[i] || isElsewhere) {
        // A page's foot, notes and head may stand in the middle of the paragraph.
        const top = nextPage(p);
        const hit = text.slice(top, top + 400).indexOf(rest);
        const isFound = top - p <= 1500 && hit >= 0;
        if (!isFound && text[p] !== own[i]) return false;
        if (isFound) p = top + hit;
      }
      p += 1;
    }
    return true;
  };
  return body.filter((raw) => {
    const kept = Array.from(clean(raw)).filter((c) => c === NOTE || isKept(c)).map(pdf.unit).join("");
    const own = kept.replace(new RegExp(`^${NOTE}+`), "");
    if (own.replaceAll(NOTE, "").length < BODY_CHARS_MIN) return false;
    const probe = own.split(NOTE)[0]!.slice(0, 5);
    for (let p = text.indexOf(probe); p >= 0; p = text.indexOf(probe, p + 1)) if (stands(own, p)) return false;
    return true;
  });
}
