import type { Element } from "@xmldom/xmldom";
import { ListBuilder } from "../build/lists.js";
import { numberText } from "../docx/numbering.js";
import type { ReportItem } from "../types.js";
import { pagesOf } from "./lists.js";
import type { ListMark } from "./looks.js";
import { lettersOf, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { gapped, textOf } from "./stories.js";
import type { Inline, Marks, StoryPara } from "./types.js";

/** How InDesign names the ways to count, by the first of their numbers. */
const FORMATS: [RegExp, string][] = [[/^A/, "upperLetter"], [/^a/, "lowerLetter"], [/^I/, "upperRoman"], [/^i/, "lowerRoman"], [/^一/, "chineseCounting"], [/^甲/, "ideographTraditional"]];

function written(n: number, format: string): string {
  const [first = ""] = format.split(",");
  const known = FORMATS.find(([pattern]) => pattern.test(first))?.[1];
  return (known && numberText(n, known)) || String(n).padStart(/^0+1/.exec(first)?.[0].length ?? 0, "0");
}

/** Counts the paragraphs InDesign numbers, whose numbers the file does not have. */
export class Counter {
  /** The last number of each level of a list, in a story unless the list goes on over them. */
  private readonly lists = new Map<string, { n: number; format: string }[]>();

  /** `running` are the lists that count on from story to story. */
  constructor(private readonly running: ReadonlySet<string>) {}

  /** The number of the next paragraph, with the signs around it. */
  next({ list, level, startAt, isContinued, text, format }: ListMark, story: string): string {
    const key = this.running.has(list) ? list : `${story} ${list}`;
    const counts = this.lists.get(key) ?? [];
    this.lists.set(key, counts);
    const last = counts[level - 1];
    counts[level - 1] = { n: last === undefined || !isContinued ? startAt : last.n + 1, format };
    // The levels below start over.
    counts.length = level;
    return text
      .replace(/\^(#|\d)/g, (_, which: string) => {
        // Each level is written its own way.
        const one = counts[(which === "#" ? level : Number(which)) - 1];
        return written(one?.n ?? 1, one?.format ?? format);
      })
      .replace(/\^[^\d#]/g, " ")
      .trim();
  }
}

/** The lists that count on from story to story. */
export const runningLists = (lists: Element[]): Set<string> =>
  new Set(lists.filter((list) => list.getAttribute("ContinueNumbersAcrossStories") === "true").map((list) => list.getAttribute("Self") ?? ""));

export const PLAIN: Marks = { bold: false, italic: false, underline: null, strike: false, dots: false, position: null, font: "m", ruby: null, link: null };

/** A paragraph's runs with the sign or number print has before them, where no list of the EPUB shows it. */
export function withMark({ inlines, look: { mark }, number }: Pick<StoryPara, "inlines" | "look" | "number">): Inline[] {
  const text = mark?.kind === "bullet" ? mark.text : number;
  if (!text || inlines.some((one) => one.kind === "text" && one.isAuto)) return inlines;
  const marks = inlines.find((one) => one.kind === "text")?.marks ?? PLAIN;
  return [{ kind: "text", text: `${text} `, marks: { ...PLAIN, font: marks.font, bold: marks.bold }, isAuto: true }, ...inlines];
}

/** What is apart from the text a paragraph's sign or number stands before, and has none itself. */
export const unmarked = <T extends StoryPara>(para: T): T => ({ ...para, look: { ...para.look, mark: null }, number: undefined, tab: undefined });

/** The runs that the file has, without the sign or number print draws. */
export const typed = (inlines: Inline[]): Inline[] => inlines.filter((one) => one.kind !== "text" || !one.isAuto);

/** Two digits of a number stand no further apart, in letters, though those of a run are only shared out evenly. */
const NEXT = 1.5;

/** Whether print has a number right before a place, and not only the end of a longer one. */
function isBefore({ letters, x, y }: PrintedPage, at: number, number: string, size: number): boolean {
  const from = at - number.length;
  if (from < 0 || letters.slice(from, at) !== number) return false;
  // Another digit on the line above is of something else.
  const isNear = from > 0 && Math.abs(x[from - 1]! - x[from]!) <= NEXT * size && Math.abs(y[from - 1]! - y[from]!) <= size / 2;
  const isNearUpright = from > 0 && Math.abs(y[from - 1]! - y[from]!) <= NEXT * size && Math.abs(x[from - 1]! - x[from]!) <= size / 2;
  return !(/^\d/.test(number) && /\d/.test(letters[from - 1] ?? "") && (isNear || isNearUpright));
}

/** Writes a paragraph's number into its text, and moves its place to where print has the number, if it has. */
function writeNumber(para: BookPara, print: PrintedPage[]): boolean {
  const letters = lettersOf(para.number!);
  para.inlines = withMark(para);
  const { place, size } = para;
  if (!place || !isBefore(print[place.page]!, place.at, letters, size || 10)) return false;
  para.place = { ...place, at: place.at - letters.length };
  return true;
}

const isNumbered = ({ look, number, table }: BookPara): boolean => look.mark?.kind === "number" && number !== undefined && table === null;

/** Writes the signs and numbers of paragraphs set side by side, which are one row from here on; gives those whose numbers print does not bear out. */
export function markCells(paragraphs: BookPara[], print: PrintedPage[]): BookPara[] {
  const unsure: BookPara[] = [];
  for (const row of paragraphs) {
    if (!row.cells?.some(({ look }) => look.mark)) continue;
    for (const cell of row.cells) {
      if (isNumbered(cell)) {
        if (!writeNumber(cell, print)) unsure.push(cell);
      } else cell.inlines = withMark(cell);
    }
    Object.assign(row, unmarked(row), { inlines: gapped(row.cells) });
  }
  return unsure;
}

/** Writes the numbers into the text, as print has them there, and tells of those that print does not bear out, `cells` being those of rows. */
export function writeNumbers(paragraphs: BookPara[], print: PrintedPage[], numberOf: (page: number) => number | null, cells: BookPara[] = []): ReportItem[] {
  const numbered = paragraphs.flatMap((para) => para.cells ?? [para]).filter(isNumbered);
  const unsure = [...cells, ...paragraphs.filter((para) => isNumbered(para) && !writeNumber(para, print))];
  const count = numbered.length;
  if (!count) return [];
  return [{
    level: unsure.length ? "yellow" : "green", code: "auto-numbers",
    message: unsure.length ? `有 ${count} 段由 InDesign 自動編號，其中 ${unsure.length} 段的號碼在 PDF 找不到，請核對` : `有 ${count} 段由 InDesign 自動編號，號碼已與 PDF 核對`,
    detail: unsure.map((para) => `${numberOf(para.page) === null ? "" : `PDF 第 ${numberOf(para.page)} 頁：`}${textOf(para).trim().slice(0, 30)}`).join("\n"),
    pages: pagesOf((unsure.length ? unsure : numbered).flatMap(({ page }) => numberOf(page) ?? [])),
  }];
}

/** Signs that a list of the EPUB shows by itself, each level its own. */
const ROUND = /^[•●○◦⊙☉◉◎■□▪▫·・∙]$/u;
/** A number alone or with a dot after it, which a list of the EPUB writes the same way. */
const PLAIN_NUMBER = /^(\d+)[.．]?$/;
/** Items set in this much further, in letters, are of a level below. */
const LEVEL = 0.9;

/** Sets paragraphs with signs and numbers of their own as lists. */
export class MarkedList {
  private readonly lists = new ListBuilder();
  private readonly starts: number[];
  private runs = 0;
  /** The run that each level is in. */
  private readonly run: number[] = [];
  private readonly last: number[] = [];

  /** `items` are all of its paragraphs. */
  constructor(items: BookPara[], size: number) {
    this.starts = [];
    for (const start of items.map(startOf).sort((a, b) => a - b)) if (!this.starts.length || start - this.starts.at(-1)! >= LEVEL * size) this.starts.push(start);
  }

  /** The markup an item adds, `html` making its text from its runs. */
  push(para: BookPara, html: (inlines: Inline[]) => string): string {
    const level = this.starts.filter((start) => start <= startOf(para)).length - 1;
    const mark = para.look.mark!;
    const def = { start: 1, abstractId: "", isOwn: true, restartedBy: 0 };
    if (mark.kind === "bullet") {
      const isRound = ROUND.test(mark.text);
      return this.lists.push({ kind: isRound ? "ul" : "none", level, numId: isRound ? "round" : "signs", def }, html(isRound ? para.inlines : withMark(para)));
    }
    const n = Number(PLAIN_NUMBER.exec(para.number ?? "")?.[1] ?? NaN);
    if (Number.isNaN(n)) return this.lists.push({ kind: "none", level, numId: "signs", def }, html(withMark(para)));
    // A number that does not follow the last one there begins a list.
    if (this.last[level] !== n - 1) this.run[level] = this.runs += 1;
    this.last[level] = n;
    // The levels below start over.
    this.last.length = level + 1;
    return this.lists.push({ kind: "ol", level, numId: `run ${this.run[level]}`, def: { ...def, start: n } }, html(typed(para.inlines)));
  }

  close(): string {
    return this.lists.close();
  }
}

const startOf = ({ look: { left, first, mark } }: BookPara): number => left + Math.min(0, first) + (mark!.level - 1) * 1000;

/** What the charge of an ion follows: letters of its formula, how many there are of them and how large it is. */
const FORMULA = /[A-Za-z][\d\u2080-\u2089\u2070\u00b9\u00b2\u00b3\u2074-\u2079)\]]*$/u;

/** Writes a minus sign for the low line that some type in its place, raised after the formula of an ion. */
export function writeCharges(paragraphs: Pick<StoryPara, "inlines">[]): void {
  for (const { inlines } of paragraphs) {
    let before = "";
    inlines.forEach((one, at) => {
      if (one.kind !== "text") {
        before = "";
        return;
      }
      if (one.marks.position === "super" && /^\d*_$/.test(one.text.trim()) && FORMULA.test(before)) inlines[at] = { ...one, text: one.text.replace("_", "\u2212"), marks: { ...one.marks, underline: null } };
      before += one.text;
    });
  }
}
