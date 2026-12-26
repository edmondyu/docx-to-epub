import { lettersOf } from "../text/letters.js";
import { append } from "./lists.js";

/** What a PDF gives for a letter it draws but does not name, as when a font has no table for it. */
export const UNNAMED = "\ufffd";
/** The letters of a text with those that are not named in their places. */
export const lettersAndUnnamed = (text: string): string => text.split(UNNAMED).map(lettersOf).join(UNNAMED);

/** So many letters right beside one tell where in the text it may be. */
const KEY = 4;
/** So many letters around one that are the same in the text prove its place, as many as any other piece of text needs. */
const PROOF = 8;
/** How far to look on either side. */
const REACH = 12;
/** More than this many in a row are words of their own, which nothing around them can tell. */
const ROW = 5;

const isDigit = (one: string): boolean => /\p{N}/u.test(one);

/** After which places in the text each few letters stand. */
function placesOf(words: string[]): Map<string, number[]> {
  const places = new Map<string, number[]>();
  for (let i = KEY; i <= words.length; i += 1) append(places, words.slice(i - KEY, i).join(""), i);
  return places;
}

/** Fills in from the left what `words` has in the place of each letter not named, where enough of the letters around it are the same. */
function filled(printed: string[], words: string[], places: Map<string, number[]>): string[] {
  /** How many letters from there on are the same, one not named being any letter or a sign, and numbers of notes being only in print. */
  const ahead = (at: number, on: number, reach = REACH): number => {
    const one = printed[at];
    if (one === undefined || !reach) return 0;
    if (one === UNNAMED) return Math.max(ahead(at + 1, on + 1, reach - 1), ahead(at + 1, on, reach - 1));
    if (one === words[on]) return 1 + ahead(at + 1, on + 1, reach - 1);
    return isDigit(one) ? ahead(at + 1, on, reach - 1) : 0;
  };
  const out: string[] = [];
  /** Which of them the PDF names, as one filled in is no proof of the next. */
  const isRead: boolean[] = [];
  const behind = (on: number): number => {
    let same = 0;
    for (let i = 1; i <= REACH && i <= out.length && out.at(-i) === words[on - i]; i += 1) if (isRead.at(-i)) same += 1;
    return same;
  };
  const put = (one: string, isNamed: boolean): void => {
    out.push(one);
    isRead.push(isNamed);
  };
  /** Those of too many in a row. */
  const isLost = new Array<boolean>(printed.length).fill(false);
  for (let from = 0, to = 0; from < printed.length; from = to + 1) {
    to = from;
    while (printed[to] === UNNAMED) to += 1;
    if (to - from > ROW) isLost.fill(true, from, to);
  }
  const lastRead = printed.reduce((last, one, at) => (one === UNNAMED ? last : at), -1);
  printed.forEach((one, at) => {
    if (one !== UNNAMED || isLost[at]) {
      put(one, one !== UNNAMED);
      return;
    }
    let best = { proof: PROOF - 1, letter: UNNAMED };
    for (const on of places.get(out.slice(-KEY).join("")) ?? []) {
      const before = behind(on);
      // It is a sign, which the text is compared without, or the next letter.
      for (const [next, letter] of [[on, ""], [on + 1, words[on] ?? ""]] as const) {
        const after = ahead(at + 1, next);
        // Where what follows is not the same, a piece may be gone from there on.
        if (!after && at < lastRead) continue;
        const proof = before + after;
        if (proof > best.proof) best = { proof, letter };
        // Of two that are as good, neither is known.
        else if (proof === best.proof && proof >= PROOF && letter && best.letter && letter !== best.letter) best = { proof, letter: UNNAMED };
      }
    }
    if (best.letter) put(best.letter, false);
  });
  return out;
}

/**
 * The letters of printed pages, each one the PDF does not name being what the text has in its place, or left as `UNNAMED`.
 * It is known only by the letters around it, so a piece that either side lacks still shows.
 */
export function namedBy(pages: string[], text: string): string[] {
  if (!pages.some((page) => page.includes(UNNAMED))) return pages;
  const words = [...text];
  const back = [...words].reverse();
  const [places, backwards] = [placesOf(words), placesOf(back)];
  return pages.map((page) => (page.includes(UNNAMED) ? filled(filled([...page], words, places).reverse(), back, backwards).reverse().join("") : page));
}
