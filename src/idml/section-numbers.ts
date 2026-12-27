import { parseChineseNumber } from "../rules/chapter-numbers.js";
import { plainDigits } from "../text/letters.js";
import type { ParaInfo } from "../types.js";
import { bodyLook, type Level } from "./headings.js";
import { plainness } from "./plain-titles.js";
import type { BookPara } from "./read.js";
import { DEEPEST } from "./title-groups.js";

const BRACKETED = /^[（(〔［[【]\s*([^\s（(〔［[【）)〕］\]】]+)\s*[）)〕］\]】]$/;
const ROMAN = /^(?=[ivxlc])(?:c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;
const ROMAN_DIGITS: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
/** The signs of Unicode for Roman numerals, from Ⅰ and ⅰ, and those in circles. */
const SIGNS = [[0x2160, 12], [0x2170, 12], [0x2460, 20]] as const;
/** Of the lines under numbers, this share that ask tell the numbers are of questions. */
const ASKED = 0.5;
/** A line under a number is of the text at its size, or this near to it. */
const NEAR_TEXT = 0.08;

/** The number a line is, and the way it is written; null for any other line, and for the number of a chapter as 第三章. */
export function sectionNumber(text: string): { n: number; way: string } | null {
  const line = plainDigits(text).trim();
  const inner = BRACKETED.exec(line)?.[1];
  const bare = inner ?? line.replace(/[.．、]$/, "");
  const bracket = inner === undefined ? "" : "()";
  for (const [first, count] of SIGNS) {
    const n = bare.length === 1 ? bare.charCodeAt(0) - first + 1 : 0;
    if (n >= 1 && n <= count) return { n, way: `${first}${bracket}` };
  }
  if (/^\d{1,2}$/.test(bare)) return Number(bare) ? { n: Number(bare), way: `1${bracket}` } : null;
  if (/^[一二三四五六七八九十]{1,3}$/.test(bare)) {
    const n = parseChineseNumber(bare);
    return n ? { n, way: `一${bracket}` } : null;
  }
  if (!ROMAN.test(bare)) return null;
  const values = [...bare.toLowerCase()].map((one) => ROMAN_DIGITS[one]!);
  return { n: values.reduce((sum, one, i) => sum + (one < (values[i + 1] ?? 0) ? -one : one), 0), way: bare === bare.toLowerCase() ? "i" : "I" };
}

/**
 * Finds the numbers that stand alone over the sections of a chapter, 1 and up in their order, there or on from the chapter before,
 * and makes each a title under that of its chapter. Those that open pages are chapters; those that miss one, or are alone, are text. Set on `infos`; `isOut` tells what is of no chapter or in a box.
 */
export function settleSectionNumbers(infos: ParaInfo[], paragraphs: BookPara[], { listed, joined, isOut }: { listed: ReadonlySet<number>; joined: ReadonlyMap<number, number>; isOut: (at: number) => boolean }): { sections: Set<number>; chapters: Set<number>; unsure: number[] } {
  const { size: body, bold } = bodyLook(infos);
  const { isPlain, hasRoom } = plainness(infos, paragraphs);
  const inJoined = new Set([...joined].flat());
  const texts = infos.filter(({ text, index }) => text && !paragraphs[index]!.isPicture && !paragraphs[index]!.isCaption);
  const numberAt = (at: number | undefined): ReturnType<typeof sectionNumber> => {
    if (at === undefined || listed.has(at) || inJoined.has(at)) return null;
    const { table, look, align, isByline, isLabel } = paragraphs[at]!;
    return table === null && !look.mark && align !== "align-right" && !isByline && !isLabel && !isOut(at) ? sectionNumber(infos[at]!.text) : null;
  };
  const isText = (info: ParaInfo | undefined): boolean => !!info && !info.headingLevel && !info.inTable && !isOut(info.index) && numberAt(info.index) === null && Math.abs((info.fontSizePt ?? body) - body) <= NEAR_TEXT * body && String(info.bold) === bold;
  type Run = { at: number; n: number; way: string; level: Level; isAsked: boolean }[];
  const runs: Run[] = [];
  /** The titles that a line is under, each with the numbers under it by how they are written. */
  const over: { level: number; own: Map<string, Run> }[] = [];
  texts.forEach((info, i) => {
    const { index: at, headingLevel } = info;
    const number = numberAt(at);
    // A number at the top is that of a chapter, which has no other name.
    if (!number || (headingLevel && headingLevel <= (over[0]?.level ?? DEEPEST))) {
      if (!headingLevel) return;
      while (over.length && over.at(-1)!.level >= headingLevel) over.pop();
      over.push({ level: headingLevel, own: new Map() });
      return;
    }
    const next = texts[i + 1];
    if (!over.length || !isText(next) || (isPlain(at) && !hasRoom(at) && !headingLevel)) return;
    // A section may have titles of its own before the next number.
    const parent = [...over].reverse().find(({ own }) => own.get(number.way)?.at(-1)!.n === number.n - 1) ?? over.at(-1)!;
    if (!parent.own.has(number.way)) {
      parent.own.set(number.way, []);
      runs.push(parent.own.get(number.way)!);
    }
    parent.own.get(number.way)!.push({ at, ...number, level: Math.min(DEEPEST, parent.level + 1) as Level, isAsked: /[？?]\s*$/.test(next!.text) });
  });
  const sections = new Set<number>();
  const chapters = new Set<number>();
  const unsure: number[] = [];
  /** The runs that go on from one chapter to the next, by how they are written. */
  const chains = new Map<string, Run[]>();
  const all: Run[][] = [];
  for (const own of runs) {
    if (own.filter(({ isAsked }) => isAsked).length > own.length * ASKED) continue;
    const key = `${own[0]!.way}|${own[0]!.level}`;
    const chain = chains.get(key);
    if (chain && chain.at(-1)!.at(-1)!.n + 1 === own[0]!.n) chain.push(own);
    else {
      chains.set(key, [own]);
      all.push(chains.get(key)!);
    }
  }
  for (const own of all.map((chain) => chain.flat())) {
    const isInOrder = own.length > 1 && own.every(({ n }, i) => n === i + 1);
    // Those that open pages of their own are the chapters of a part.
    const isChapters = own.filter(({ at }) => infos[at]!.pageBreakBefore).length * 2 > own.length;
    for (const { at, level } of own) {
      infos[at]!.headingLevel = isInOrder ? level : 0;
      if (isInOrder) (isChapters ? chapters : sections).add(at);
      else unsure.push(at);
    }
  }
  return { sections, chapters, unsure: unsure.sort((a, b) => a - b) };
}

/** How deep the contents goes, down to the chapters that are only numbers, which a printed list may leave out, unless other titles are as deep. */
export function depthWith(listed: Level | null, infos: ParaInfo[], chapters: ReadonlySet<number>): Level | null {
  const [first] = chapters;
  const level = first === undefined ? 0 : infos[first]!.headingLevel;
  return listed !== null && level > listed && infos.every(({ index, headingLevel }) => headingLevel !== level || chapters.has(index)) ? (level as Level) : listed;
}
