import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Place } from "./print.js";

/** Fewer lines than this each set further along than the last may be a poem or a short list. */
const STEPS_MIN = 5;
/** Each starts this much further along, to the size of its letters. */
const STEP = 0.5;
const LINE_MAX = 40;
const NUMBER = /^\s*(\d{1,2})(?!\d)[.、．）)]?\s*/;

const at = ({ print }: Pick<IdmlBook, "print">, { page, at: letter }: Place): { x: number; y: number } => ({ x: print[page]!.x[letter]!, y: print[page]!.y[letter]! });

/** Whether lines are the labels of a drawing that goes up or down by steps, each of them a line of one story that starts further along than the one before. */
export function isStepped(book: Pick<IdmlBook, "print" | "isVertical">, lines: BookPara[]): boolean {
  if (book.isVertical || lines.length < STEPS_MIN || lines.some(({ story, place }) => !place || story !== lines[0]!.story || place.page !== lines[0]!.place?.page)) return false;
  if (lines.some((para) => textOf(para).trim().length > LINE_MAX)) return false;
  const spots = lines.map(({ place }) => at(book, place!));
  const steps = spots.slice(1).map(({ x }, i) => x - spots[i]!.x);
  const way = Math.sign(steps[0]!);
  return steps.every((step, i) => step * way >= STEP * (lines[i]!.size ?? 10)) && spots.slice(1).every(({ y }, i) => y > spots[i]!.y);
}

/** The words of such lines, from the first step on where they are numbered up the page. */
export function saidInSteps(lines: BookPara[]): string {
  const said = lines.map((para) => textOf(para).replace(/\s+/g, " ").trim());
  const numbers = said.map((text) => Number(NUMBER.exec(text)?.[1] ?? NaN));
  const isUpward = numbers.every((number, i) => number === numbers.length - i);
  return `圖中文字：${(isUpward ? said.reverse() : said).join("；")}`;
}
