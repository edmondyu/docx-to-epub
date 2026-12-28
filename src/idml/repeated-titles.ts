import { plainDigits } from "../text/letters.js";
import type { ParaInfo } from "../types.js";
import { DATE, bodyLook, type Level } from "./headings.js";
import { append, mainOf, middleOf } from "./lists.js";
import { hanOf, lettersOf, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { DAY, DEEPEST, PASSAGE, VERSE, chapterOrder, fontOf } from "./title-groups.js";

/** The longest line that is taken for a title only by how it is set. */
const MOST = 25;
/** So many lines set alike are titles, or so few in a style that has nothing else. */
const [OFTEN, SELDOM] = [5, 2];
/** The share of a group that are such lines, but for a paragraph or two of the text set as they are, and the share of those with text or a title under them and with room over them. */
const [SHARE, SHARE_SET] = [0.75, 0.7];
/** Text this long under a line is what it is the title of, or a sentence this long, as the first of a list. */
const [TEXT, SENTENCE] = [30, 15];
/** So much further from the text over them than its lines are from each other, and those that are seldom. */
const [ROOM, ROOM_SELDOM] = [1.15, 1.5];
/** Sizes this near to each other, in those of the text, are one. */
const SAME_SIZE = 0.02;
/** So near is one of a hand to the sure titles that it is set as. */
const NEAR_SIZE = 0.06;
/** The lines of a paragraph are further apart than this, in the size of its letters. */
const NEXT_LINE = 0.7;
/** So many letters before a line tell that the paragraph over it ends there. */
const TAIL = 6;
/** So many titles that are sure tell the level of others set as they are, where so many of them have one level. */
const [KNOWN, ONE_LEVEL] = [3, 0.8];
const ENDS = /[。，、；：,;:.…⋯]$/;
/** A number and the name after it. */
const NUMBERED = /^\s*([\d０-９]{1,2})(?:\s*[.．、]\s*|\s+)[「『《〈“\p{L}]/u;
const COLON = /[：:]\s*$/;
/** What begins a line of a list, or tells who is quoted. */
const STARTS = /^(?:[—–―─]|[•·●○▪■◆◎※*＊✧])/;
/** Fewer of the lines of a group than this say what no other does where they are the names of who speaks. */
const DISTINCT = 0.5;
const PAIRS = ["「」", "『』", "（）", "()", "《》", "〈〉", "“”", "【】"];
const isPaired = (text: string): boolean => PAIRS.every(([open, close]) => text.split(open!).length === text.split(close!).length);

/** Titles that only how they are set tells, all of one level. */
export interface RepeatedTitles {
  level: Level;
  /** Their positions in `IdmlBook.infos`. */
  own: number[];
}

/** The font of a paragraph by its name where that has a look of its own, and else by its class. */
function faceOf(para: BookPara): string {
  const odd = mainOf(para.oddFonts ?? new Map<string, number>());
  return odd && para.oddFonts!.get(odd)! * 2 > hanOf(textOf(para)).length ? odd : fontOf(para);
}

/** The style with the most of the text. */
function mainStyle(own: number[], paragraphs: BookPara[]): string {
  const letters = new Map<string, number>();
  for (const at of own) letters.set(paragraphs[at]!.styleName, (letters.get(paragraphs[at]!.styleName) ?? 0) + textOf(paragraphs[at]!).length);
  return mainOf(letters) ?? "";
}

/** Where the lines of the text stand: how far apart they are, and how far a line is from the end of the paragraph over it, null where that is not on its page. */
function spacing(paragraphs: BookPara[], print: Pick<PrintedPage, "letters" | "x" | "y">[], isVertical: boolean, body: number): { pitch: number; over: (at: number, before: number) => number | null } {
  /** How far down the page, or across a page set down, a letter is from the one before it. */
  const stepTo = (page: number, i: number): number => (isVertical ? print[page]!.x[i - 1]! - print[page]!.x[i]! : print[page]!.y[i]! - print[page]!.y[i - 1]!);
  const pitches = paragraphs.flatMap((para) => {
    if (!para.place || para.size !== body || para.isPicture || para.isCaption || para.table !== null) return [];
    const { page, at } = para.place;
    const end = Math.min(print[page]!.letters.length, at + lettersOf(textOf(para)).length);
    for (let i = at + 1; i < end; i += 1) if (stepTo(page, i) > NEXT_LINE * body) return [stepTo(page, i)];
    return [];
  });
  return {
    pitch: pitches.length ? middleOf(pitches) : 0,
    over: (at, before): number | null => {
      const { place } = paragraphs[at]!;
      const tail = lettersOf(textOf(paragraphs[before]!)).slice(-TAIL);
      if (!place || !tail || !print[place.page]!.letters.slice(0, place.at).endsWith(tail)) return null;
      const gap = stepTo(place.page, place.at);
      return gap > 0 ? gap : null;
    },
  };
}

/**
 * Finds the titles that have neither a style nor the printed contents to tell them, but stand out from the text in one way all through the book:
 * short lines apart from each other, with room over them and text under. Lines set as sure titles are go with those.
 * Each group has one level, under the titles that hold it; one whose place is unsure, or that is a fifth level, is none. Set on `infos`.
 */
export function settleRepeatedTitles(infos: ParaInfo[], paragraphs: BookPara[], { print, isVertical, sections, isOut, fontOfStyle }: { print: Pick<PrintedPage, "letters" | "x" | "y">[]; isVertical: boolean; sections: ReadonlySet<number>; isOut: (at: number) => boolean; fontOfStyle: (name: string) => string }): RepeatedTitles[] {
  const { size: body, bold: bodyBold } = bodyLook(infos);
  const from = infos.findIndex(({ headingLevel }) => headingLevel > 0);
  if (!body || from < 0) return [];
  const levelAt = (at: number): number => infos[at]!.headingLevel;
  const texts = infos.flatMap(({ index }) => (paragraphs[index]!.isPicture || textOf(paragraphs[index]!).trim() ? [index] : []));
  const place = new Map(texts.map((at, i) => [at, i]));
  const letters = new Map<string, number>();
  const faces = new Map(texts.map((at) => [at, faceOf(paragraphs[at]!)]));
  for (const at of texts) if (!levelAt(at) && paragraphs[at]!.size === body) letters.set(faces.get(at)!, (letters.get(faces.get(at)!) ?? 0) + textOf(paragraphs[at]!).length);
  const bodyFace = mainOf(letters);
  const sizeOf = (at: number): number => (paragraphs[at]!.size ?? body) / body;
  const isLarger = (at: number): boolean => sizeOf(at) > 1 + SAME_SIZE;
  const isApart = (at: number): boolean => sizeOf(at) >= 1 - SAME_SIZE && (isLarger(at) || (paragraphs[at]!.bold && bodyBold !== "true") || faces.get(at) !== bodyFace);
  const lookOf = (at: number): string => [paragraphs[at]!.styleName, faces.get(at), paragraphs[at]!.bold].join("|");
  const keyOf = (at: number): string => [lookOf(at), paragraphs[at]!.size, paragraphs[at]!.align, paragraphs[at]!.look.left, paragraphs[at]!.look.colour].join("|");

  const isLine = (at: number, text = textOf(paragraphs[at]!).trim()): boolean => {
    const para = paragraphs[at]!;
    if (at < from || para.isPicture || para.isCaption || para.isByline || para.isUnderTitle || para.isLabel || para.table !== null || para.look.mark !== null || para.align === "align-right" || isOut(at)) return false;
    return [...text].length <= MOST && !text.includes("\n") && !ENDS.test(text) && !STARTS.test(text) && isPaired(text) && /\p{L}/u.test(text) && !DATE.test(text) && !DAY.test(text) && !PASSAGE.test(text) && !VERSE.test(text);
  };
  const looks = new Map<string, number[]>();
  const groups = new Map<string, number[]>();
  const styles = new Map<string, number[]>();
  for (const at of texts) {
    append(styles, paragraphs[at]!.styleName, at);
    if (paragraphs[at]!.isPicture || !isApart(at)) continue;
    append(looks, lookOf(at), at);
    if (!levelAt(at)) append(groups, keyOf(at), at);
  }
  const lines = new Set([...groups.values()].flat().filter((at) => isLine(at)));

  const { pitch, over } = spacing(paragraphs, print, isVertical, body);
  const out: RepeatedTitles[] = [];
  const settle = (own: number[], level: number): void => {
    for (const at of own) infos[at]!.headingLevel = level as Level;
    out.push({ level: level as Level, own });
  };
  const isNextTo = (at: number, own: ReadonlySet<number>): boolean => [-1, 1].some((step) => own.has(texts[place.get(at)! + step]!));
  /** Whether lines stand apart and mostly say different things, unlike the names of who speaks. */
  const areApart = (own: number[], all: ReadonlySet<number>): boolean => new Set(own.map((at) => lettersOf(textOf(paragraphs[at]!)))).size >= DISTINCT * own.length && !own.some((at) => isNextTo(at, all));
  // Those set as titles that are sure have the level of these.
  for (const look of looks.values()) {
    for (const size of new Set(look.filter((at) => lines.has(at)).map(sizeOf))) {
      const near = look.filter((at) => Math.abs(sizeOf(at) - size) <= (size > 1 + SAME_SIZE ? NEAR_SIZE : SAME_SIZE));
      const known = near.filter((at) => levelAt(at) && !sections.has(at));
      const alike = look.filter((at) => !levelAt(at) && sizeOf(at) === size);
      const own = alike.filter((at) => lines.has(at));
      const counts = new Map<number, number>();
      for (const at of known) counts.set(levelAt(at), (counts.get(levelAt(at)) ?? 0) + 1);
      const level = mainOf(counts);
      if (!own.length || known.length < KNOWN || !level || level < 2 || counts.get(level)! < ONE_LEVEL * known.length || known.length + own.length < SHARE * (known.length + alike.length) || !areApart(own, new Set(alike))) continue;
      settle(own, level);
    }
  }

  const numberOf = (at: number): number => Number(plainDigits(NUMBERED.exec(textOf(paragraphs[at]!))?.[1] ?? ""));
  /** Those numbered as titles are, each between two that miss it, though it is set otherwise. */
  const missedBy = (own: number[]): number[] => {
    const numbered = own.filter(numberOf);
    return numbered.slice(1).flatMap((at, i) => {
      const before = numbered[i]!;
      if (numberOf(at) !== numberOf(before) + 2) return [];
      const between = texts.slice(place.get(before)! + 1, place.get(at)!).filter((one) => numberOf(one) === numberOf(at) - 1 && !levelAt(one) && isLine(one));
      return between.length === 1 ? between : [];
    });
  };
  /** Whether nearly all are numbered from one on, chapter by chapter. */
  const isCounted = (own: number[]): boolean => {
    const numbers = [...own, ...missedBy(own)].sort((a, b) => a - b).map(numberOf).filter(Boolean);
    return numbers.length >= SHARE_SET * own.length && numbers.includes(2) && numbers.every((n, i) => n === 1 || n === (numbers[i - 1] ?? 0) + 1);
  };
  const isTitled = (at: number): boolean => levelAt(at) > 0 || lines.has(at);
  const isSet = (own: number[], all: number[], room: number): boolean => {
    if (!own.length || own.length < SHARE * all.length) return false;
    if (!areApart(own, new Set(all))) return false;
    const under = own.filter((at) => {
      const next = texts[place.get(at)! + 1];
      if (next === undefined || paragraphs[next]!.isPicture) return false;
      const text = textOf(paragraphs[next]!).trim();
      return isTitled(next) || text.length >= TEXT || (text.length >= SENTENCE && /[。？！?!]$/.test(text));
    });
    if (under.length < SHARE_SET * own.length) return false;
    const gaps = own.flatMap((at) => over(at, texts[place.get(at)! - 1]!) ?? []);
    // Where print does not tell of any, as when each opens a page, numbers in their order do.
    if (!gaps.length) return isCounted(own);
    return pitch > 0 && gaps.filter((gap) => gap >= room * pitch).length >= SHARE_SET * gaps.length;
  };
  const bodyFont = fontOfStyle(mainStyle(texts.filter((at) => paragraphs[at]!.size === body), paragraphs));
  const isStyled = (own: number[], all: number[]): boolean => {
    const { styleName } = paragraphs[own[0]!]!;
    return own.length === all.length && styleName !== "" && !styleName.includes("[") && styles.get(styleName)!.length === own.length && own.every(isLarger) && fontOfStyle(styleName) !== "" && bodyFont !== "" && fontOfStyle(styleName) !== bodyFont;
  };
  const sets = [...groups.values()].flatMap((all) => {
    const own = all.filter((at) => !levelAt(at) && lines.has(at));
    const isOne = own.length >= OFTEN ? isSet(own, all, ROOM) : own.length >= SELDOM && isStyled(own, all) && isSet(own, all, ROOM_SELDOM);
    if (!isOne) return [];
    // A colon after some is no more than a slip.
    const rest = own.length >= OFTEN ? all.filter((at) => !lines.has(at) && isLine(at, textOf(paragraphs[at]!).trim().replace(COLON, ""))) : [];
    return [{ own: [...own, ...rest], missed: isCounted(own) ? missedBy(own) : [] }];
  });
  // A line is of one group alone, the larger where two would have it.
  const taken = new Set<number>();
  const owned = new Map([...sets].sort((a, b) => b.own.length - a.own.length).map((set) => {
    const left = [...set.own, ...set.missed].filter((at) => !taken.has(at)).sort((a, b) => a - b);
    for (const at of left) taken.add(at);
    return [set, left];
  }));
  const found = sets.map((set) => owned.get(set)!).filter((own) => own.length);

  /** Whether titles hold others, or are held by them, in the chapters that those of a level over both begin: by where they stand, their sizes, and which is first. */
  const relation = (one: number[], other: number[], level: number): "over" | "under" | "apart" | "unsure" => {
    const starts = infos.flatMap(({ index }) => (levelAt(index) && levelAt(index) <= level && !sections.has(index) ? [index] : []));
    const firsts = (own: number[]): Map<number, number> => new Map([...own].reverse().map((at) => [starts.filter((start) => start <= at).at(-1) ?? -1, at]));
    const [a, b] = [firsts(one), firsts(other)];
    const { order, isShared, before } = chapterOrder(a, b);
    const [sizeA, sizeB] = [one, other].map((own) => middleOf(own.map(sizeOf))) as [number, number];
    // Where few chapters have both, a smaller one is under the other all the same.
    if (!isShared) return sizeA - sizeB > SAME_SIZE ? "over" : "apart";
    if (order) return order;
    if (Math.abs(sizeA - sizeB) > SAME_SIZE) return sizeA > sizeB ? "over" : "under";
    return before === 1 ? "over" : before === 0 ? "under" : "unsure";
  };
  const sure = [1, 2, 3, 4].map((level) => infos.flatMap(({ index }) => (levelAt(index) === level && !sections.has(index) ? [index] : [])));
  const top = sure.findIndex((own) => own.length) + 1;
  /** The level right under the sure titles that hold a group, 0 where that is not sure. */
  const levelUnder = (own: number[]): number => {
    let level = top + 1;
    const held: number[] = [];
    for (let deeper = top + 1; deeper <= DEEPEST; deeper += 1) {
      const titles = sure[deeper - 1]!;
      if (!titles.length) continue;
      const how = relation(titles, own, deeper - 1);
      if (how === "unsure") return 0;
      if (how === "over") level = deeper + 1;
      if (how === "under") held.push(deeper);
    }
    // What holds titles of its own level has no place.
    return held.some((one) => one <= level) ? 0 : level;
  };
  const levels = new Map(found.map((own) => [own, levelUnder(own)]));
  // Those that hold each other are one under the other, largest first.
  const sorted = [...found].sort((a, b) => middleOf(b.map(sizeOf)) - middleOf(a.map(sizeOf)) || a[0]! - b[0]!);
  for (const [i, own] of sorted.entries()) {
    for (const one of sorted.slice(0, i)) {
      const level = levels.get(one)!;
      if (!level || !levels.get(own)) continue;
      const how = relation(one, own, level - 1);
      if (how === "over") levels.set(own, Math.max(levels.get(own)!, level + 1));
      if (how === "unsure" || (how === "under" && levels.get(own)! >= level)) levels.set(own, 0);
    }
  }
  for (const own of found) if (levels.get(own)! >= 2 && levels.get(own)! <= DEEPEST) settle(own, levels.get(own)!);
  return out;
}
