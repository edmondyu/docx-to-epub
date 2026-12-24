import { clean, NOTE, NUMBER, type WordCell, type WordTable } from "./word.js";
import { oneUnit, type PdfRead } from "./pdf.js";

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

const LABEL = /^(?:[(（〔[]?(?:\d+|[a-zA-Z]{1,4}|[一二三四五六七八九十百]+|[甲乙丙丁戊己庚辛壬癸])(?:\.\d+)*[)）〕\].、:：]?|[•·●○■□◆◇▪▫‧\uf000-\uf0ff-])/u;
/** How much may stand between a table's two parts at a page's end: a footer, a header, a short note. */
const PAGE_GAP = 160;
/** Matches nothing. */
const NONE = "\u0003";

const units = (text: string): string => Array.from(clean(text), oneUnit).join("");
const withoutMarks = (text: string): string => text.replaceAll(NUMBER, "").replaceAll(NOTE, "");
/** The first text without a number or a note's mark in it, which the PDF writes out. */
const opening = (text: string, length: number): string =>
  (text.replaceAll(NOTE, NUMBER).split(NUMBER).find(Boolean) ?? "").slice(0, length);

interface Cell {
  cell: WordCell;
  text: string;
}

const headerText = (cells: Cell[]): string => withoutMarks(cells.filter(({ cell }) => cell.row === 0).map(({ text }) => text).join(""));

/**
 * Reads the cells in order from `start`, null where the PDF has other text.
 * All it may have besides is numbers, notes' marks, and at a page's end what stands around the text there.
 */
function follow(pdf: PdfRead, cells: Cell[], start: number, header: string): TableHit | null {
  const { text, chars, pages } = pdf;
  const extras: Extra[] = [];
  /** Where the text goes on past the end of its page, -1 where it does not. */
  const resume = (from: number, rest: string): number => {
    const probe = opening(rest, 14);
    if (!probe || from >= text.length) return -1;
    const page = from > 0 ? chars[from - 1]!.page : 1;
    if (pages[page - 1]!.end - from > PAGE_GAP || page >= pages.length) return -1;
    const top = pages[page]!.start;
    const room = PAGE_GAP + header.length + probe.length;
    const repeated = header ? text.slice(top, top + room).indexOf(header) : -1;
    const after = repeated < 0 ? top : top + repeated + header.length;
    const hit = text.slice(after, top + room).indexOf(probe);
    if (hit < 0) return -1;
    if (repeated >= 0) extras.push({ kind: "header", from: top + repeated, to: after });
    return after + hit;
  };
  const spans: CellSpan[] = [];
  let p = start;
  for (const [index, { cell, text: own }] of cells.entries()) {
    const at: number[] = [];
    const labels: CellSpan["labels"] = new Map();
    for (let i = 0; i < own.length; i += 1) {
      const unit = own[i]!;
      if (unit === NUMBER) {
        at.push(-1);
        const label = LABEL.exec(text.slice(p, p + 12));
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
          if (LABEL.exec(found)?.[0] !== found) return null;
          extras.push({ kind: "number", from: base, to: base + length });
          labels.set(i, { text: found, page: chars[base]!.page });
        }
        p = base + Math.max(length, 0);
        continue;
      }
      if (unit === NOTE) {
        at.push(-1);
        const mark = /^[[(（]?\d{1,4}[\])）]?/u.exec(text.slice(p, p + 6));
        if (mark && own[i + 1] !== text[p]) {
          extras.push({ kind: "note", from: p, to: p + mark[0].length });
          p += mark[0].length;
        }
        continue;
      }
      if (text[p] !== unit) {
        p = resume(p, own.slice(i));
        if (p < 0) return null;
      }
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
        if (left - right > 3) hasPair = true;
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
  const numbered = cells[0]!.text.startsWith(NUMBER) ? [0, 1, 2, 3, 4] : [0];
  const found: number[] = [];
  for (let p = pdf.text.indexOf(probe); p >= 0; p = pdf.text.indexOf(probe, p + 1)) {
    found.push(...numbered.map((back) => p - back).filter((at) => at >= 0));
  }
  return found;
}

function hitsOf(pdf: PdfRead, cells: Cell[]): TableHit[] {
  const header = headerText(cells);
  const hits = new Map<number, TableHit>();
  for (const start of starts(pdf, cells)) {
    const hit = follow(pdf, cells, start, header);
    // Two starts that end alike are one table, the later with its first number read too.
    if (hit && isLaidOut(pdf, hit.spans)) hits.set(hit.end, hit);
  }
  return [...hits.values()].sort((a, b) => a.end - b.end);
}

const SEEDS_PER_CELL = 40;
/** How far apart two cells next to each other may stand in the PDF's text. */
const CELL_GAP = 220;
const SHOWN_MAX = 80;
/** The share of the table's text that must be there for its differences to say anything. */
const ALIKE_MIN = 0.6;

/** The cells that differ, at the place between `from` and `to` most like the table; null where none is. */
function differencesOf(pdf: PdfRead, cells: Cell[], from: number, to: number): { page: number; differences: Difference[] } | null {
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
  const header = headerText(cells);
  const differences: Difference[] = [];
  let p = best.start;
  let waiting: { row: number; text: string }[] = [];
  const flush = (pdfText: string, row: number): void => {
    differences.push({ row: (waiting[0]?.row ?? row) + 1, word: waiting.map(({ text }) => text).join("｜"), pdf: pdfText.slice(0, SHOWN_MAX) });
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
    const isLabel = own.startsWith(NUMBER) && LABEL.exec(gap)?.[0] === gap;
    const isSamePage = pdf.chars[p]?.page === pdf.chars[q]?.page;
    if (waiting.length || (gap && gap !== header && isSamePage && !isLabel)) flush(gap, cell.row);
    p = q + text.length;
  });
  if (waiting.length) flush(pdf.text.slice(p, p + waiting.reduce((sum, { text }) => sum + text.length, 0)), waiting[0]!.row);
  // The same words, but not laid out as a table.
  return differences.length ? { page: pdf.chars[best.start]!.page, differences } : null;
}

/** Finds each table in the PDF by its cells' text, in order, and by how they stand on the page. */
export function locateTables(pdf: PdfRead, tables: WordTable[]): Location[] {
  const read = tables.map((table) => {
    const cells = table.cells.map((cell) => ({ cell, text: units(cell.raw) })).filter(({ text }) => text);
    return { table, cells, key: cells.map(({ text }) => text).join("\n"), hits: cells.length ? hitsOf(pdf, cells) : [] };
  });
  const found = read.map(({ table, cells, key, hits }): Location | null => {
    if (!cells.length) return { table, problem: "no-text" };
    if (!hits.length) return null;
    // Tables of the same text can be told apart only by their order.
    const alike = read.filter((one) => one.key === key);
    const hit = hits.length === alike.length ? hits[alike.findIndex((one) => one.table === table)] : undefined;
    return hit ? { table, hit } : { table, problem: "several", pages: hits.map(({ spans }) => pdf.chars[spans.flatMap(({ at }) => at).find((i) => i >= 0)!]!.page) };
  });
  const hitOf = (location: Location | null | undefined): TableHit | null => (location && "hit" in location ? location.hit : null);
  return found.map((location, i): Location => {
    if (location) return location;
    const { table, cells } = read[i]!;
    const before = hitOf(found.slice(0, i).reverse().find(hitOf))?.end ?? 0;
    const after = hitOf(found.slice(i + 1).find(hitOf))?.spans.flatMap(({ at }) => at).find((at) => at >= 0) ?? pdf.text.length;
    const differing = differencesOf(pdf, cells, before, after);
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
      if (text[p] !== own[i]) {
        // A page's foot, notes and head may stand in the middle of the paragraph.
        const top = nextPage(p);
        const hit = text.slice(top, top + 400).indexOf(own.slice(i).split(NOTE)[0]!.slice(0, 10));
        if (top - p > 1500 || hit < 0) return false;
        p = top + hit;
      }
      p += 1;
    }
    return true;
  };
  return body.filter((raw) => {
    const kept = Array.from(units(raw)).filter((c) => c === NOTE || isKept(c)).join("");
    const own = kept.slice(Array.from(kept).findIndex((c) => c !== NOTE));
    if (own.replaceAll(NOTE, "").length < BODY_CHARS_MIN) return false;
    const probe = own.split(NOTE)[0]!.slice(0, 5);
    for (let p = text.indexOf(probe); p >= 0; p = text.indexOf(probe, p + 1)) if (stands(own, p)) return false;
    return true;
  });
}
