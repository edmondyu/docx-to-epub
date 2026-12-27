import { PROSE, TITLE_CHARS, chainFrom, isMatter, isNextTitle, isNumber, nameAfterNumber, type Titles } from "./headings.js";
import { lettersOf, reachIn } from "./print.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";

/** The lines of one title are no further apart than this, in their size. */
const PITCH = 2.2;
/** A line this wide, to the widest on its page, was broken for want of room, and has no space after it. */
const WIDE = 0.85;

type Book = Pick<IdmlBook, "infos" | "paragraphs" | "print" | "joined" | "gaps" | "isVertical" | "parted">;

const LATIN = [/[\p{Script=Latin},.;:!?'’&-]$/u, /^[\p{Script=Latin}&'‘]/u] as const;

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
  const isLatin = LATIN[0].test(book.infos[last]!.text) && LATIN[1].test(book.infos[second]!.text);
  if (!isLatin && (lineOf(book, last)?.share ?? 0) >= WIDE) book.gaps.set(second, "");
}

/** Parts a title again into the lines it was joined from, each a title where the first is, but for those joined `byHand`, which are what they were. */
export function partTitle(book: Pick<Book, "infos" | "joined" | "gaps" | "parted">, first: number, byHand: ReadonlySet<number> = new Set()): void {
  const { infos, joined, gaps } = book;
  const chain = chainFrom(joined, first);
  book.parted = new Set([...(book.parted ?? []), ...chain.slice(0, -1)]);
  for (const at of chain) {
    joined.delete(at);
    if (at === first) continue;
    gaps.delete(at);
    if (!byHand.has(at)) infos[at]!.headingLevel ||= infos[first]!.headingLevel;
  }
}

/** Joins the titles that print has on two lines, each a paragraph of its own set as the other is, but for those that are two in its contents. */
export function joinBrokenTitles(book: Book, listed: ReadonlySet<number>, loose: Titles["loose"]): void {
  const { infos, paragraphs, joined } = book;
  const lookAt = (at: number): string => [infos[at]!.styleName, infos[at]!.fontSizePt, infos[at]!.bold].join("|");
  const inJoined = new Set([...joined].flat());
  const texts = infos.filter(({ text }) => text).map(({ index }) => index);
  /** Whether a line goes on with the title before it. */
  const goesOn = (first: number | undefined, second: number | undefined): boolean => {
    if (first === undefined || second === undefined) return false;
    const [one, other] = [infos[first]!, infos[second]!];
    if (!one.headingLevel || !other.headingLevel || paragraphs[first]!.page !== paragraphs[second]!.page || lookAt(first) !== lookAt(second)) return false;
    if (one.headingLevel !== other.headingLevel && listed.has(first) === listed.has(second)) return false;
    return !(listed.has(first) && listed.has(second)) && !PROSE.test(one.text) && !isMatter(one) && !isMatter(other) && ![one, other].some(({ text }) => isNumber(text)) && !nameAfterNumber(other.text) && !isNextTitle(one.text, other.text);
  };
  texts.forEach((first, i) => {
    const second = texts[i + 1];
    // Three or more are a list.
    if (!goesOn(first, second) || goesOn(texts[i - 1], first) || goesOn(second, texts[i + 2]) || inJoined.has(first) || inJoined.has(second!)) return;
    const [from, to] = [lineOf(book, first), lineOf(book, second!)];
    if (from && to ? from.page !== to.page || Math.abs(from.across - to.across) > PITCH * (infos[first]!.fontSizePt ?? 0) : paragraphs[first]!.story !== paragraphs[second!]!.story) return;
    joinTitles(book, first, second!);
    const level = infos[listed.has(second!) ? second! : first]!.headingLevel;
    for (const at of [first, second!]) {
      infos[at]!.headingLevel = level;
      if (listed.has(first) || listed.has(second!)) loose.delete(at);
    }
  });
}
