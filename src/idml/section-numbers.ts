import { numberText } from "../docx/numbering.js";
import { parseChineseNumber } from "../rules/chapter-numbers.js";
import { plainDigits } from "../text/letters.js";
import type { ParaInfo } from "../types.js";
import { bodyLook, type Level } from "./headings.js";
import { plainness } from "./plain-titles.js";
import type { BookPara } from "./read.js";
import { DEEPEST } from "./title-groups.js";

const BRACKETED = /^[（(〔［[【]\s*([^\s（(〔［[【）)〕］\]】]+)\s*[）)〕］\]】]$/;
/** The numbers of Roman numerals up to a hundred. */
const ROMANS = new Map(Array.from({ length: 100 }, (_, i) => [numberText(i + 1, "lowerRoman"), i + 1]));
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
  const lower = bare.toLowerCase();
  const n = ROMANS.get(lower);
  return n ? { n, way: `${bare === lower ? "i" : "I"}${bracket}` } : null;
}

/**
 * Finds the numbers that stand alone over the sections of a chapter, 1 and up in their order, there or on from the chapter before,
 * and makes each a title under that of its chapter. Those that open pages are chapters; of the others, those that miss one, or are alone, are text, or stay
 * titles where they are set as such. All out of order are `unsure`. Set on `infos`; `isOut` tells what is of no chapter or in a box.
 */
export function settleSectionNumbers(infos: ParaInfo[], paragraphs: BookPara[], { listed, isOut }: { listed: ReadonlySet<number>; isOut: (at: number) => boolean }): { sections: Set<number>; unsure: number[] } {
  const { size: body, bold } = bodyLook(infos);
  const isPlain = plainness(infos, paragraphs);
  const texts = infos.filter(({ text, index }) => text && !paragraphs[index]!.isPicture && !paragraphs[index]!.isCaption);
  const numberAt = (at: number | undefined): ReturnType<typeof sectionNumber> => {
    if (at === undefined || listed.has(at)) return null;
    const { table, look, align, isByline, isLabel } = paragraphs[at]!;
    const number = sectionNumber(infos[at]!.text);
    // What is in a box takes the longest to tell.
    return number && table === null && !look.mark && align !== "align-right" && !isByline && !isLabel && !isOut(at) ? number : null;
  };
  const isText = (info: ParaInfo | undefined): boolean => !!info && !info.headingLevel && !info.inTable && !isOut(info.index) && numberAt(info.index) === null && Math.abs((info.fontSizePt ?? body) - body) <= NEAR_TEXT * body && String(info.bold) === bold;
  type Run = { at: number; n: number; way: string; level: Level; isAsked: boolean; isOverText: boolean; isOverName: boolean }[];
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
    if (!over.length || (isPlain(at) && !headingLevel)) return;
    const isOverText = isText(next);
    // A section may have titles of its own before the next number.
    const parent = [...over].reverse().find(({ own }) => own.get(number.way)?.at(-1)!.n === number.n - 1) ?? over.at(-1)!;
    // One over an epigraph or a title counts too, where it is the next.
    const isOverName = headingLevel > 0 && next?.headingLevel === headingLevel;
    const before = parent.own.get(number.way) ?? [];
    if (!isOverText && number.n !== (before.at(-1)?.n ?? 0) + 1 && !(isOverName && before.every((one) => one.isOverName))) return;
    let run = parent.own.get(number.way);
    if (!run) {
      run = [];
      parent.own.set(number.way, run);
      runs.push(run);
    }
    run.push({ at, ...number, level: Math.min(DEEPEST, parent.level + 1) as Level, isAsked: /[？?]\s*$/.test(next?.text ?? ""), isOverText, isOverName });
  });
  const sections = new Set<number>();
  const unsure: number[] = [];
  /** The runs that go on from one chapter to the next, by how they are written. */
  const latest = new Map<string, Run>();
  const chains: Run[] = [];
  for (const all of runs) {
    const sure = all.filter(({ isOverText }) => isOverText);
    // Those with a name right after them are one title each with it, and only their order is looked at.
    const own = sure.length * 2 > all.length || all.every(({ isOverName }) => isOverName) ? all : sure;
    if (!own.length) continue;
    if (own.filter(({ isAsked }) => isAsked).length > own.length * ASKED) continue;
    // Numbers with names go on from no bare ones.
    const key = `${own[0]!.way}|${own[0]!.level}|${own.every(({ isOverName }) => isOverName)}`;
    const chain = latest.get(key);
    if (chain && chain.at(-1)!.n + 1 === own[0]!.n) chain.push(...own);
    else {
      latest.set(key, own);
      chains.push(own);
    }
  }
  for (const own of chains) {
    const isInOrder = own.length > 1 && own.every(({ n }, i) => n === i + 1);
    // Those that open pages of their own are the chapters of a part.
    const isChapters = own.filter(({ at }) => infos[at]!.pageBreakBefore).length * 2 > own.length;
    const areNamed = own.every(({ isOverName }) => isOverName);
    for (const { at, level, isOverName } of own) {
      if (!isInOrder) unsure.push(at);
      if (areNamed) continue;
      if (isInOrder) infos[at]!.headingLevel = level;
      else if (isChapters && own.length > 1) infos[at]!.headingLevel ||= level;
      // One set as a title stays so though the order is broken, and is one title with its name right after it.
      if (infos[at]!.headingLevel && !isChapters && (isInOrder || !isOverName)) sections.add(at);
    }
  }
  return { sections, unsure: unsure.sort((a, b) => a - b) };
}
