import type { ParaInfo } from "../types.js";
import { DATE, SECTION, SPREAD, bodyLook, type Level } from "./headings.js";
import { append, mainOf } from "./lists.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";

/** Sizes this near to each other, in those of the text, are one. */
const SAME_SIZE = 0.05;
/** A line of a numbered list is less than this much larger than the text. */
const LIST_SIZE = 1.08;
export const DEEPEST = 4;
/** So few titles that only stand otherwise than others set as they are belong to those. */
const FEW = 2;
/** A group is under another where this share of its chapters have that, and it first there. */
const [WITH, FIRST] = [0.6, 0.8];
/** So many chapters tell which of two is first, whatever their sizes. */
const ENOUGH = 3;

/** Titles that are set alike, all of one level but for those the printed contents has at another. */
export interface TitleGroup {
  /** The same however the levels are settled: the place of its first title in the book. */
  id: number;
  level: Level;
  /** How large they are to the text. */
  size: number;
  align: BookPara["align"];
  /** Their positions in `IdmlBook.infos`. */
  own: number[];
  /** Whether they are the numbers of sections, or the titles of signed pieces, which are not in the contents. */
  isSection?: true;
  /** Of these, whether they are the titles of signed pieces. */
  isSigned?: true;
  /** Whether only how they are set tells that they are titles. */
  isInferred?: true;
}

/** One item of a numbered list, as 1. 山谷 or （2） 山谷. */
const LISTED = /^\s*[（(]?(?!0+[)）.．、])\d{1,2}[)）.．、]\s*\S/;
const isListed = (text: string): boolean => !SECTION.test(text) && LISTED.test(text);

const DIGIT = String.raw`[\d〇零一二三四五六七八九十百]`;
/** The chapter of a passage before its verses, which something parts from them, as 二十章, 八 and 24: do but 101 does not. */
const CHAPTER = String.raw`(?:(?:廿|卅|${DIGIT}){1,5}\s*(?:[章篇]|[:：])|[廿卅〇零一二三四五六七八九十百]{1,5}(?=\s*\d)|\d{1,3}(?=\s+\d))`;
/** Where in the Bible a passage is, alone on a line, as 路加福音廿二章 24~27 節 or 王上八 23-53. */
export const PASSAGE = new RegExp(String.raw`^\s*(?:\d{1,2}[.．、]\s*)?\p{Script=Han}{1,8}?\s*${CHAPTER}\s*(?!\d{4})[\d\s~～\-–—,，、至上下]+節?\s*$`, "u");

const NUMERAL = "[\\d０-９〇零○一二三四五六七八九十廿卅百]";
/** A day without its year, or one of a week. */
export const DAY = new RegExp(`^(?:${NUMERAL}{1,4}\\s*年)?\\s*(?:${NUMERAL}{1,3}\\s*月)?\\s*(?:${NUMERAL}{1,3}\\s*[日號])?\\s*[（(]?(?:(?:星期|週|周|禮拜)[一二三四五六日天])?[）)]?$`);
/** Where in the Bible a passage is, its numbers in Chinese, as 約翰福音三章一節. */
export const VERSE = new RegExp(`^\\p{Script=Han}{1,8}?${NUMERAL}{1,4}\\s*[章篇]\\s*(?:${NUMERAL}+(?:[\\s~～\\-–—,，、至到]+${NUMERAL}+)*\\s*節?\\s*[上下]?)?$`, "u");

/**
 * Which of two groups holds the other, by the first of each in the chapters that have any: `order` where it is the same one in nearly all of enough chapters.
 * `isShared` tells whether chapters that have one mostly have the other, and `before` in what share of those the first group is first.
 */
export function chapterOrder(a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): { order: "over" | "under" | null; isShared: boolean; before: number } {
  const both = [...b.keys()].filter((one) => a.has(one));
  if (both.length < WITH * Math.min(a.size, b.size)) return { order: null, isShared: false, before: 0 };
  const before = both.filter((one) => a.get(one)! < b.get(one)!).length / both.length;
  const isTold = both.length >= ENOUGH;
  return { order: isTold && before >= FIRST ? "over" : isTold && before <= 1 - FIRST ? "under" : null, isShared: true, before };
}

/** The font that most of a paragraph is in. */
export const fontOf = ({ inlines }: BookPara): string => {
  const counts = new Map<string, number>();
  for (const one of inlines) if (one.kind === "text") counts.set(one.marks.font ?? "", (counts.get(one.marks.font ?? "") ?? 0) + one.text.trim().length);
  return mainOf(counts) ?? "";
};

/** A box with fewer letters under its titles than this has only those. */
const BOX_TEXT = 40;
type Runs = { title: BookPara | null; own: BookPara[] }[];

/** Those of the `loose` titles that stand in a box with its text, by what `boxesIn` finds in the text between the titles that are sure. */
export function boxedAmong(paragraphs: BookPara[], infos: ParaInfo[], boxesIn: (runs: Runs, isTitle: (para: BookPara) => boolean) => BookPara[][], loose: ReadonlyMap<number, Level>): Set<number> {
  if (!loose.size) return new Set();
  const runs: Runs = [{ title: null, own: [] }];
  const titles = new Set<BookPara>();
  paragraphs.forEach((para, at) => {
    if (infos[at]!.headingLevel) titles.add(para);
    if (infos[at]!.headingLevel && !loose.has(at)) runs.push({ title: para, own: [] });
    else if (!para.isPicture && !para.isCaption) runs.at(-1)!.own.push(para);
  });
  const lengthOf = (own: BookPara[]): number => own.reduce((sum, para) => sum + (titles.has(para) ? 0 : textOf(para).trim().length), 0);
  const boxes = boxesIn(runs, (para) => titles.has(para)).filter((own) => lengthOf(own) >= BOX_TEXT && own.some((para) => titles.has(para)));
  // What has most of the text of its chapters, as letters do that are set on a ground, is no aside.
  const inBoxes = new Set(boxes.flat());
  const around = runs.filter(({ own }) => own.some((para) => inBoxes.has(para))).flatMap(({ own }) => own);
  return lengthOf([...inBoxes]) * 2 > lengthOf(around) ? new Set() : new Set(paragraphs.flatMap((para, at) => (inBoxes.has(para) ? [at] : [])));
}

/**
 * Settles the titles that are only told by how they are set, `loose` having each with the highest level it may have:
 * those that are none go, and the others have a level by group, under those that are sure. A fifth level is none.
 * Set on `infos`.
 */
export function settleLooseTitles(infos: ParaInfo[], paragraphs: BookPara[], loose: Map<number, Level>, boxed: ReadonlySet<number>, listed: ReadonlySet<number>): void {
  const { size: body } = bodyLook(infos);
  if (!body) return;
  const ratio = (at: number): number => (infos[at]!.fontSizePt ?? body) / body;
  const drop = (at: number): void => {
    infos[at]!.headingLevel = 0;
    loose.delete(at);
  };
  for (const at of [...loose.keys()]) if (boxed.has(at) || DATE.test(infos[at]!.text) || PASSAGE.test(infos[at]!.text) || paragraphs[at]!.isCaption) drop(at);
  // The items of a list are none where the text has titles over them.
  let isUnder = false;
  for (const { index: at, headingLevel, text } of infos) {
    if (!headingLevel) continue;
    if (!loose.has(at)) isUnder = false;
    // Those in the middle of the line, each with text of its own under it, are no items.
    else if (!isListed(text) || ratio(at) >= LIST_SIZE || (ratio(at) > 1 && paragraphs[at]!.align === "align-center" && !!paragraphs[at + 1] && textOf(paragraphs[at + 1]!).trim().length >= TEXT)) isUnder = true;
    else if (isUnder) drop(at);
  }

  // What is under the title of a chapter on a page of their own only says more of it, or who wrote it.
  for (const at of undertitles(infos, paragraphs, listed, loose, ratio, body)) {
    drop(at);
    paragraphs[at]!.isUnderTitle = true;
  }

  const groups = looseGroups(paragraphs, [...loose.keys()].sort((a, b) => a - b), ratio);
  /** The chapter of each title, which one that is sure begins. */
  const chapterOf = new Map<number, number>();
  let chapter = -1;
  for (const { index: at, headingLevel } of infos) {
    if (headingLevel && !loose.has(at)) chapter = at;
    chapterOf.set(at, chapter);
  }
  /** The first of a group in each chapter that has any. */
  const firsts = new Map(groups.map((own) => [own, new Map([...own].reverse().map((at) => [chapterOf.get(at)!, at]))]));
  const isOver = (a: number[], b: number[]): boolean => {
    const { order, isShared, before } = chapterOrder(firsts.get(a)!, firsts.get(b)!);
    const [sizeA, sizeB] = [ratio(a[0]!), ratio(b[0]!)];
    // What ends the chapters in larger letters is beside the titles before it, not under them.
    if (!isShared || order) return order === "over" && sizeB - sizeA <= SAME_SIZE;
    return (sizeA > sizeB && before >= 0.5) || (sizeA === sizeB && groups.indexOf(a) < groups.indexOf(b));
  };
  const over = new Map(groups.map((own) => [own, groups.filter((one) => one !== own && isOver(one, own))]));
  const levels = new Map<number[], number>();
  const levelOf = (own: number[], under: number[][] = []): number => {
    const known = levels.get(own);
    if (known !== undefined) return known;
    // What has so many under it is too deep whatever is over it.
    const above = under.length >= DEEPEST ? [] : over.get(own)!.filter((one) => !under.includes(one)).map((one) => levelOf(one, [...under, own]) + 1);
    const level = Math.max(...own.map((at) => loose.get(at)!), ...above);
    if (!under.length) levels.set(own, level);
    return level;
  };
  for (const own of groups) {
    const level = levelOf(own);
    for (const at of own) infos[at]!.headingLevel = level > DEEPEST ? 0 : (level as Level);
  }
}

/** A title is this many times as large as what is under it. */
const LARGER = 1.2;
/** A page with a paragraph of the text this long is no opener. */
const TEXT = 40;

/** The titles under one that the contents lists, on a page that has only titles and small print, which are smaller and not listed. */
function undertitles(infos: ParaInfo[], paragraphs: BookPara[], listed: ReadonlySet<number>, loose: ReadonlyMap<number, Level>, ratio: (at: number) => number, body: number): number[] {
  const pages = new Map<number, number[]>();
  paragraphs.forEach((para, at) => {
    if (!para.isPicture && textOf(para).trim()) append(pages, para.page, at);
  });
  const found = [...pages.values()].flatMap((own) => {
    const first = own[0]!;
    if (!listed.has(first) || own.some((at) => textOf(paragraphs[at]!).trim().length >= TEXT || Math.abs((paragraphs[at]!.size ?? body) / body - 1) <= SAME_SIZE)) return [];
    return own.slice(1).filter((at) => infos[at]!.headingLevel > 0 && !listed.has(at) && ratio(first) >= LARGER * ratio(at));
  });
  // One in the style of titles elsewhere is one here too, while a size alone tells nothing.
  const lookOf = (at: number): string => `${infos[at]!.styleName}|${infos[at]!.fontSizePt}`;
  const others = new Set(infos.filter(({ index, headingLevel }) => headingLevel > 0 && !loose.has(index) && !found.includes(index)).map(({ index }) => lookOf(index)));
  return found.filter((at) => !infos[at]!.styleName || !others.has(lookOf(at)));
}

/** Titles by how they are set, largest first. */
function looseGroups(paragraphs: BookPara[], titles: number[], ratio: (at: number) => number): number[][] {
  const sizes: number[] = [];
  for (const size of [...new Set(titles.map(ratio))].sort((a, b) => b - a)) if (!sizes.length || sizes.at(-1)! - size > SAME_SIZE) sizes.push(size);
  const looks = new Map<string, Map<string, number[]>>();
  for (const at of titles) {
    const size = sizes.find((one) => one >= ratio(at) && one - ratio(at) <= SAME_SIZE)!;
    const key = `${size}|${fontOf(paragraphs[at]!)}`;
    if (!looks.has(key)) looks.set(key, new Map());
    append(looks.get(key)!, String(paragraphs[at]!.align), at);
  }
  const groups = [...looks.values()].flatMap((byAlign) => {
    const [most = [], ...others] = [...byAlign.values()].sort((a, b) => b.length - a.length);
    const apart = others.filter((own) => own.length > FEW);
    return [[...most, ...others.filter((own) => own.length <= FEW).flat()].sort((a, b) => a - b), ...apart];
  });
  // So is one that a hand set otherwise than the others of its style.
  const styles = new Map<string, number[]>();
  for (const own of groups) if (own.length > FEW) for (const at of own) styles.set(paragraphs[at]!.styleName, own);
  const homeOf = (own: number[]): number[] | undefined => {
    const names = new Set(own.map((at) => paragraphs[at]!.styleName));
    const [name] = names;
    const homes = new Set([...names].map((one) => styles.get(one)));
    return own.length <= FEW && name && !names.has("") && homes.size === 1 ? styles.get(name) : undefined;
  };
  const alone = groups.filter(homeOf);
  for (const own of alone) homeOf(own)!.push(...own);
  return groups.filter((own) => !alone.includes(own)).map((own) => own.sort((a, b) => a - b)).sort((a, b) => ratio(b[0]!) - ratio(a[0]!));
}

/** The titles of a book by how they are set and their level, as they come. */
export function titleGroups(infos: ParaInfo[], paragraphs: BookPara[], joined: ReadonlyMap<number, number>, sections: ReadonlySet<number> = new Set(), signed: ReadonlySet<number> = new Set(), repeated: readonly { own: number[] }[] = []): TitleGroup[] {
  const { size: body } = bodyLook(infos);
  const seconds = new Set(joined.values());
  const ratio = (at: number): number => Math.round(((infos[at]!.fontSizePt ?? body) / (body || 1)) * 100) / 100;
  const inferred = new Set(repeated.flatMap(({ own }) => own));
  const byLevel = new Map<string, number[]>();
  for (const { index, headingLevel } of infos) if (headingLevel && !seconds.has(index) && !inferred.has(index) && textOf(paragraphs[index]!).trim()) append(byLevel, `${headingLevel}${sections.has(index) ? (signed.has(index) ? "t" : "s") : ""}`, index);
  return [...[...byLevel.values()].flatMap((titles) => (sections.has(titles[0]!) ? [titles] : looseGroups(paragraphs, titles, ratio))), ...repeated.map(({ own }) => own)].map((own): TitleGroup => ({
    id: own[0]!, level: infos[own[0]!]!.headingLevel as Level, size: ratio(own[0]!), align: paragraphs[own[0]!]!.align, own, ...(sections.has(own[0]!) && { isSection: true }), ...(signed.has(own[0]!) && { isSigned: true }), ...(inferred.has(own[0]!) && { isInferred: true }),
  })).sort((a, b) => a.level - b.level || a.id - b.id);
}

/** A part of a book and the chapters in it, by their positions in `IdmlBook.infos`. */
export interface BookPart {
  own: number;
  chapters: number[];
}

/** What prefaces and afterwords are called, whose sections are no chapters, unlike those of 序章, 尾聲 and 附錄. */
const ASIDE = /^(?:[推薦荐自代總总原新]{0,3}序[一二三四五六七八九十]?|導[言讀]|导[言读]|引言)$|(?:序言|前言|[後后][記记語语]|致[謝谢]|[鳴鸣][謝谢]|跋)$/;
const isAside = ({ text }: ParaInfo): boolean => ASIDE.test(text.trim().replace(SPREAD, "$1$2").split(/[\s：:·・—─―–|｜／/]/)[0]!);

/** The titles at the top that hold chapters: those under them open pages of their own, as sections of a chapter do not. */
export function partsOf(infos: ParaInfo[], joined: ReadonlyMap<number, number>, sections: ReadonlySet<number> = new Set()): BookPart[] {
  const seconds = new Set(joined.values());
  const parts: BookPart[] = [];
  for (const { index, headingLevel } of infos) {
    if (seconds.has(index) || sections.has(index)) continue;
    if (headingLevel === 1) parts.push({ own: index, chapters: [] });
    else if (headingLevel === 2) parts.at(-1)?.chapters.push(index);
  }
  return parts.filter(({ own, chapters }) => !isAside(infos[own]!) && chapters.filter((at) => infos[at]!.pageBreakBefore).length * 2 > chapters.length);
}
