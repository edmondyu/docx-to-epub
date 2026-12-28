import { pagesOf } from "./lists.js";
import type { PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { lettersOf } from "../text/letters.js";
import type { ReportItem } from "../types.js";

/** So many letters on either side of a mark find it in print, and no fewer on both together than `LEAST`. */
const NEAR = 6;
const LEAST = 4;
/** The digits of one number stand no further from each other, in points, as the number that a note at the foot of the page opens with does. */
const CLOSE = 12;
/** What refers to a note by its number. */
const REFERS = /[見见參参同][^。，、；\s]{0,3}[註注]\s*[〔［[（(]?\s*\p{N}/u;

/** The first mark of a note, by where its paragraph stands in the order of the book. */
export interface NoteMark {
  id: string;
  at: number;
  para: BookPara;
  /** Its number in print, null where that cannot be read. */
  n: number | null;
}

/** The number that print has at a mark, by the letters around it. */
function readAt(para: BookPara, i: number, print: PrintedPage[], offset: number): number | null {
  const [before, after] = [para.inlines.slice(0, i), para.inlines.slice(i + 1)].map((inlines) => lettersOf(textOf({ inlines }))) as [string, string];
  const [head, tail] = [before.slice(-NEAR), after.slice(0, NEAR)];
  // Beside a number of the text there is no telling where the one of the note ends.
  if (head.length + tail.length < LEAST || /\p{N}$/u.test(head) || /^\p{N}/u.test(tail)) return null;
  const from = para.place?.page ?? para.page + offset;
  const found = new Set<number>();
  for (const page of print.slice(Math.max(0, from), from + 2).filter(Boolean)) {
    for (const { index, 1: digits } of page.letters.matchAll(new RegExp(`${head}(\\d{1,3})${tail ? `(?=${tail})` : ""}`, "gu"))) {
      const at = index + head.length;
      const isApart = (i: number): boolean => Math.hypot(page.x[at + i]! - page.x[at + i - 1]!, page.y[at + i]! - page.y[at + i - 1]!) > CLOSE;
      const end = [...digits!].findIndex((_, i) => i > 0 && isApart(i));
      if (end < 0 || !tail) found.add(Number(end < 0 ? digits : digits!.slice(0, end)));
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** The marks of the notes in the order of the book, each by the number it was typed with or that print has. `isTitle` tells the places in the order under which they may begin again. */
export function noteMarks(order: number[][], paragraphs: BookPara[], typed: ReadonlyMap<string, number>, print: PrintedPage[], offset: number, isTitle: (at: number) => boolean): NoteMark[] {
  const seen = new Set<string>();
  const marks: NoteMark[] = [];
  order.forEach((group, at) => {
    for (const para of group.map((index) => paragraphs[index]!)) {
      const add = (own: BookPara): void => own.inlines.forEach((one, i) => {
        if (one.kind !== "note" || seen.has(one.id)) return;
        seen.add(one.id);
        marks.push({ id: one.id, at, para, n: typed.get(one.id) ?? readAt(own, i, print, offset) });
      });
      add(para);
      for (const cell of para.cells ?? []) add({ ...para, ...cell, place: para.place });
    }
  });
  // One that cannot be read is known by those on either side of it, where they leave but one number for it.
  marks.forEach((mark, i) => {
    if (mark.n !== null) return;
    const before = i ? marks[i - 1]!.n : 0;
    const next = marks.findIndex(({ n }, at) => at > i && n !== null);
    const isUnderSame = i > 0 && !order.some((_, at) => at > marks[i - 1]!.at && at <= mark.at && isTitle(at));
    if (before !== null && (next < 0 ? isUnderSame : marks[next]!.n === before + next - i + 1)) mark.n = before + 1;
  });
  return marks;
}

export interface Numbering {
  /** What each note is shown by, none where they are counted through the book. */
  shown: Map<string, number>;
  /** The places in the order where a title is to start a file of its own, as the numbers begin again under it. */
  opens: number[];
  report: ReportItem[];
}

/**
 * Settles by which numbers the notes are shown. They are those of print, where each file has but one row of them;
 * else all are counted through the book, as two notes of one number in a file could not be told from each other.
 * `opensFile` tells whether a file begins at a place in the order, and `canOpen` whether one may.
 */
export function numberNotes(marks: NoteMark[], { opensFile, canOpen, numbersOf, paragraphs }: { opensFile: (at: number) => boolean; canOpen: (at: number) => boolean; numbersOf: (own: BookPara[]) => number[]; paragraphs: BookPara[] }): Numbering {
  const opens: number[] = [];
  const counted = (why: string, own: BookPara[]): Numbering => {
    if (marks.every(({ n }, i) => n === i + 1)) return { shown: new Map(), opens: [], report: [] };
    const naming = numbersOf(paragraphs.filter((para) => REFERS.test(textOf(para))));
    const detail = [`${why}：PDF 第 ${numbersOf(own).join("、")} 頁`, ...(naming.length ? [`正文提到註釋的號碼，要按新號碼修改：PDF 第 ${naming.join("、")} 頁`] : [])];
    return { shown: new Map(), opens: [], report: [{ level: "yellow", code: "notes-counted", message: "註釋的號碼在全書連續編排，可能和印刷不同，請核對", detail: detail.join("\n"), pages: pagesOf([...numbersOf(own), ...naming]) }] };
  };
  const unread = marks.filter(({ n }) => n === null);
  if (unread.length) return counted(unread.length === marks.length ? "印刷的註號不是數字，或未能由 PDF 讀出" : "未能由 PDF 讀出印刷的註號", unread.map(({ para }) => para));
  const bad: BookPara[] = [];
  for (const [i, { n, at, para }] of marks.entries()) {
    const before = marks[i - 1];
    if (!before || n! > before.n!) continue;
    const between = Array.from({ length: at - before.at }, (_, by) => at - by);
    if (between.some(opensFile)) continue;
    if (n !== 1) bad.push(para);
    else {
      const own = between.find(canOpen);
      if (own === undefined) bad.push(para);
      else opens.push(own);
    }
  }
  if (bad.length) return counted("印刷的註號在一章之內重新開始或不順序", bad);
  return { shown: new Map(marks.map(({ id, n }) => [id, n!])), opens, report: [] };
}
