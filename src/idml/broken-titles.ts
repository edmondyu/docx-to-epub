import type { ReportItem } from "../types.js";
import { PROSE, TITLE_CHARS, chainFrom, isLatinGap, isMatter, isNextTitle, isNumber, joinedTitle, nameAfterNumber, type Level, type Titles } from "./headings.js";
import { lettersOf, reachIn } from "./print.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import { told } from "./structure.js";

/** The lines of one title are no further apart than this, in their size. */
const PITCH = 2.2;
/** A line this wide, to the widest on its page, was broken for want of room, and has no space after it. */
const WIDE = 0.85;

type Book = Pick<IdmlBook, "infos" | "paragraphs" | "print" | "joined" | "gaps" | "isVertical" | "parted" | "unproven">;

const lettersAt = ({ paragraphs }: Pick<Book, "paragraphs">, at: number): string => lettersOf(textOf(paragraphs[at]!));

/** Where a paragraph begins in print. One too short to be found by itself is right after the one before it, or right before the one after. */
function placeOf(book: Book, at: number): { page: number; at: number } | null {
  const { paragraphs, print } = book;
  const own = paragraphs[at]!.place;
  if (own) return own;
  const letters = lettersAt(book, at);
  const [before, after] = [paragraphs[at - 1]?.place, paragraphs[at + 1]?.place];
  const guesses = [before && { page: before.page, at: before.at + lettersAt(book, at - 1).length }, after && { page: after.page, at: after.at - letters.length }];
  return guesses.find((one) => one && one.at >= 0 && letters && print[one.page]?.letters.startsWith(letters, one.at)) ?? null;
}

/** Where a paragraph begins across its lines, and how long its first line is beside the widest of its page, null where it is not found in print. */
function lineOf(book: Book, at: number): { page: number; across: number; share: number } | null {
  const place = placeOf(book, at);
  const page = place && book.print[place.page];
  if (!page) return null;
  const [along, across] = book.isVertical ? [page.y, page.x] : [page.x, page.y];
  const own = along.slice(place.at, place.at + reachIn(book.print, place, book.paragraphs[at]!));
  const [widest, wide] = [along, own].map((all) => all.reduce((most, one) => Math.max(most, one), -Infinity) - all.reduce((least, one) => Math.min(least, one), Infinity)) as [number, number];
  return { page: place.page, across: across[place.at]!, share: widest > 0 ? wide / widest : 0 };
}

/** The line right after a title, and all that is joined to it, which may be more of it; null where none may be. */
export function lineAfterTitle({ infos, paragraphs, joined, contents }: Pick<IdmlBook, "infos" | "paragraphs" | "joined" | "contents">, first: number): number | null {
  const last = chainFrom(joined, first).at(-1)!;
  let at = last + 1;
  while (infos[at] && !infos[at]!.text.trim()) at += 1;
  const next = infos[at];
  if (!next || contents.has(next.index) || next.inTable || next.text.trim().length > TITLE_CHARS || isNumber(next.text)) return null;
  return paragraphs[next.index]!.page - paragraphs[first]!.page <= 1 ? next.index : null;
}

/** Joins the title on a line, with all that is joined to it, to that on another, as whoever makes the book says they are one. */
export function joinTitles(book: Book, first: number, second: number): void {
  const last = chainFrom(book.joined, first).at(-1)!;
  if (last === second || chainFrom(book.joined, second).includes(first)) return;
  book.joined.set(last, second);
  book.parted?.delete(last);
  // Words in Latin letters have a space between them however full the line is.
  if (!isLatinGap(book.infos[last]!.text, book.infos[second]!.text) && (lineOf(book, last)?.share ?? 0) >= WIDE) book.gaps.set(second, "");
}

/**
 * Parts a title again where lines were joined to it `byHand`, each of which is then what it was; without any, into the lines
 * it was joined from, each a title where the first is. Gives the lines that are apart from now on.
 */
export function partTitle(book: Pick<Book, "infos" | "joined" | "gaps" | "parted" | "unproven">, first: number, byHand: ReadonlySet<number> = new Set()): number[] {
  const { infos, joined, gaps } = book;
  const chain = chainFrom(joined, first);
  const links = chain.slice(1).map((at, i) => [chain[i]!, at] as const);
  const added = links.filter(([, at]) => byHand.has(at));
  const cut = added.length ? added : links;
  for (const [before, at] of cut) {
    joined.delete(before);
    gaps.delete(at);
    book.unproven?.delete(before);
    book.parted = new Set([...(book.parted ?? []), before]);
    if (!added.length) infos[at]!.headingLevel ||= infos[first]!.headingLevel;
  }
  return cut.map(([, at]) => at);
}

/** A label beside a title, as 1a, has no more letters. */
const LABEL_LETTERS = 3;
/** A line all in brackets, which says more of the one before it. */
const IN_BRACKETS = /^\s*[（(][^（()）]+[)）]\s*$/;
/** A bracket closes within so many lines more. */
const CLOSES = 3;
/** Four digits in brackets say when, and are of no section. */
const YEAR = /^[\d０-９〇零○一二三四五六七八九]{4}年?$/;
/** How a line is set, which the lines of one title share. */
const lookAt = ({ infos }: Pick<Book, "infos">, at: number): string => [infos[at]!.styleName, infos[at]!.fontSizePt, infos[at]!.bold].join("|");
const isBeside = ({ paragraphs }: Pick<Book, "paragraphs">, first: number, second: number): boolean => paragraphs[first]!.page === paragraphs[second]!.page && paragraphs[first]!.story === paragraphs[second]!.story;
const isLeftOpen = (text: string): boolean => /[（(][^（()）]*$/.test(text);

/** The paragraphs with words, but for the labels that stand between two of one frame, as those would part a title. */
function readOn({ infos, paragraphs }: Pick<Book, "infos" | "paragraphs">): number[] {
  const own = infos.filter(({ text }) => text).map(({ index }) => index);
  return own.filter((at, i) => {
    const [before, after] = [paragraphs[own[i - 1] ?? -1], paragraphs[own[i + 1] ?? -1]];
    return !(before && after && before.story === after.story && before.page === after.page && paragraphs[at]!.story !== before.story && !infos[at]!.headingLevel && lettersOf(infos[at]!.text).length <= LABEL_LETTERS);
  });
}

/** Joins the lines of a title that a bracket goes on over, and one in brackets to the line above it, all set alike. Gives those that are now of the line before. */
function bindBrackets(book: Book, texts: number[], listed: ReadonlySet<number>, loose: Titles["loose"], unproven: Set<number>): Set<number> {
  const { infos, joined } = book;
  const out = new Set<number>();
  /** What a title says before each of its lines. */
  const said = new Map<number, string>();
  const isTitle = (at: number): boolean => infos[at]!.headingLevel > 0 && !loose.has(at) && !joined.has(at);
  /** Whether one of the next lines, all set alike, closes the bracket, as one that nothing closes is a slip. */
  const isClosed = (i: number, so: string): boolean => {
    let all = so;
    for (const at of texts.slice(i + 1, i + 1 + CLOSES)) {
      if (!isTitle(at) || !isBeside(book, texts[i]!, at) || lookAt(book, texts[i]!) !== lookAt(book, at)) return false;
      all += infos[at]!.text;
      if (!isLeftOpen(all)) return true;
    }
    return false;
  };
  texts.forEach((first, i) => {
    const second = texts[i + 1];
    if (second === undefined || !isTitle(first) || !isTitle(second)) return;
    if (!isBeside(book, first, second) || lookAt(book, first) !== lookAt(book, second)) return;
    const [so, next] = [(said.get(first) ?? "") + infos[first]!.text, infos[second]!.text];
    if (listed.has(first) && listed.has(second)) return;
    // What is in brackets may be a title too, as the number of a section or an appendix.
    const inner = next.replace(/^\s*[（(]|[)）]\s*$/g, "").trim();
    if (isLeftOpen(so) ? !isClosed(i, so) : !IN_BRACKETS.test(next) || (isNumber(inner) && !YEAR.test(inner)) || isMatter({ text: inner })) return;
    joinTitles(book, first, second);
    out.add(second);
    said.set(second, so);
    if (!isLeftOpen(so)) unproven.add(first);
  });
  return out;
}

/** Joins the titles that print has on two lines, each a paragraph of its own set as the other is, but for those that are two in its contents. Gives the first line of each, as nothing proves that they are one. */
export function joinBrokenTitles(book: Book, listed: ReadonlySet<number>, loose: Titles["loose"]): Set<number> {
  const unproven = new Set<number>();
  const { infos, paragraphs, joined } = book;
  const inJoined = new Set([...joined].flat());
  const all = readOn(book);
  const bound = bindBrackets(book, all, listed, loose, unproven);
  const texts = all.filter((at) => !bound.has(at));
  /** Whether a line goes on with the title before it. */
  const goesOn = (first: number | undefined, second: number | undefined): boolean => {
    if (first === undefined || second === undefined) return false;
    const [one, other] = [infos[first]!, infos[second]!];
    if (!one.headingLevel || !other.headingLevel || paragraphs[first]!.page !== paragraphs[second]!.page || lookAt(book, first) !== lookAt(book, second)) return false;
    if (one.headingLevel !== other.headingLevel && listed.has(first) === listed.has(second)) return false;
    return !(listed.has(first) && listed.has(second)) && !PROSE.test(one.text) && !isMatter(one) && !isMatter(other) && ![one, other].some(({ text }) => isNumber(text)) && !nameAfterNumber(other.text) && !isNextTitle(one.text, other.text);
  };
  texts.forEach((first, i) => {
    const [second, third] = [texts[i + 1], texts[i + 2]];
    if (second === undefined || inJoined.has(first) || inJoined.has(second) || !isBeside(book, first, second) || lookAt(book, first) !== lookAt(book, second) || !infos[second]!.headingLevel || listed.has(first) || (third !== undefined && lookAt(book, third) === lookAt(book, first))) return;
    // What such a word is of is named right under it, and so is what a colon leads to.
    if (!/[：:]\s*$/.test(infos[first]!.text) && !(isMatter(infos[first]!) && infos[first]!.headingLevel && !infos[first]!.pageBreakBefore)) return;
    infos[first]!.headingLevel = infos[second]!.headingLevel;
    joinTitles(book, first, second);
    inJoined.add(first).add(second);
    unproven.add(first);
  });
  texts.forEach((first, i) => {
    const second = texts[i + 1];
    // Three or more are a list.
    if (!goesOn(first, second) || goesOn(texts[i - 1], first) || goesOn(second, texts[i + 2]) || inJoined.has(first) || inJoined.has(second!)) return;
    const [from, to] = [lineOf(book, chainFrom(joined, first).at(-1)!), lineOf(book, second!)];
    if (from && to ? from.page !== to.page || Math.abs(from.across - to.across) > PITCH * (infos[first]!.fontSizePt ?? 0) : paragraphs[first]!.story !== paragraphs[second!]!.story) return;
    joinTitles(book, first, second!);
    unproven.add(first);
    const level = infos[listed.has(second!) ? second! : first]!.headingLevel;
    for (const at of chainFrom(joined, first)) {
      infos[at]!.headingLevel = level;
      if (listed.has(first) || listed.has(second!)) loose.delete(at);
    }
  });
  // The name in another language, in brackets on a line of its own under the title.
  texts.forEach((first, i) => {
    const second = texts[i + 1];
    if (second === undefined || !infos[first]!.headingLevel || (infos[second]!.headingLevel && !loose.has(second)) || joined.has(first) || !isBeside(book, first, second) || infos[first]!.styleName !== infos[second]!.styleName || !infos[first]!.styleName || !/^\s*[（(][^（()）]*\p{Script=Latin}[^（()）]*[)）]\s*$/u.test(infos[second]!.text)) return;
    infos[second]!.headingLevel = infos[first]!.headingLevel;
    if (loose.has(second)) loose.set(second, infos[first]!.headingLevel as Level);
    joinTitles(book, first, second);
  });
  return unproven;
}

/** The titles made of two lines only because these are set alike, for someone to look over: they may be a part and its first chapter. */
export function unprovenItems({ infos, paragraphs, print, match, gaps, joined, unproven }: Pick<IdmlBook, "infos" | "paragraphs" | "print" | "match" | "gaps" | "joined" | "unproven">, titles: number[][]): ReportItem[] {
  const own = titles.filter((title) => title.some((at) => unproven?.has(at) && title.includes(joined.get(at)!)));
  return told("titles-joined", `有 ${own.length} 個標題印成兩行，樣式相同，已合成一個標題。如果是兩個標題，請回到標題的步驟分開`, own.map((title) => ({
    number: print[paragraphs[title[0]!]!.place?.page ?? paragraphs[title[0]!]!.page + match.offset]?.number ?? null,
    said: `「${joinedTitle(title.map((at) => ({ text: infos[at]!.text, gap: gaps.get(at) })))}」`,
  })));
}
