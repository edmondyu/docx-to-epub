import { shifted } from "./layout.js";
import { append } from "./lists.js";
import { EDGE, PROBE_MIN, lettersOf, repeatedWords } from "./print.js";
import { OUT } from "./pictures.js";
import type { BookPara, IdmlBook } from "./read.js";
import { notesOf, textOf } from "./stories.js";
import { folioOf } from "./types.js";

/** Of the book's text, though it began on another page; of a running head or folio; of a placed file; or drawn again over itself. */
export type Origin = "text" | "head" | "file" | "again";

/** The same letter this near, in points, is the same one drawn twice, as print has those over a picture that lets some show. */
const SAME_SPOT = 0.5;

/** This many letters in a row, said in text that can reach the page, are of it. */
const GRAM = 6;
/** The notes of other pages are many, so more letters in a row tell them. */
const FAR_GRAM = 10;
/** So many letters in a row, printed at the same spots of a page this near, are of a running head, which the file may fill in only as it prints. */
const HEAD_RUN = 3;
const HEAD_NEAR = 4;
/** The numbers of notes have at most this many digits. */
const NOTE_DIGITS = 3;
/** So many paragraphs back, one may still go on over the page. */
const BACK = 3;

/** Whose the letters of a printed page are, by their positions, of which no paragraph beginning there is the owner. */
export function originsOf({ paragraphs, notes, leftOut, layout, print, match }: Pick<IdmlBook, "paragraphs" | "notes" | "leftOut" | "layout" | "print" | "match">, at: number, owned: ReadonlyMap<number, number> = new Map()): Map<number, Origin> {
  const out = new Map<number, Origin>();
  const { letters, x, y } = print[at]!;
  const on = at - match.offset;
  const page = layout.pages[on];
  if (!page) return out;

  const isAtEdge = (i: number): boolean => Math.min(x[i]! / page.width, 1 - x[i]! / page.width, y[i]! / page.height, 1 - y[i]! / page.height) < EDGE;
  // Its number may be a folio, which the file does not know, or one of its own, as in Chapter 1.
  const said = [...repeatedWords(leftOut)];
  const heads = [...new Set(said.flatMap((text) => (/\D/.test(text) ? [text, text.replace(/\d/g, "")] : [])))].filter((head) => letters.includes(head)).sort((a, b) => b.length - a.length);
  // Print may set the folios of both pages of a spread one after the other.
  const [before, own, after] = [on - 1, on, on + 1].map((one) => (layout.pages[one] ? lettersOf(folioOf(layout.pages[one])) : ""));
  const bare = (number: string): string => number.replace(/^0+(?=\d)/, "");
  const isBoth = (text: string, first: string, second: string): boolean => !!first && !!second && [...text].some((_, i) => i > 0 && bare(text.slice(0, i)) === bare(first) && bare(text.slice(i)) === bare(second));
  const isFolio = (text: string): boolean => !!own && (bare(text) === bare(own) || isBoth(text, before!, own) || isBoth(text, own, after!));

  const lettersIn = (paras: Pick<BookPara, "inlines">[]): string[] => paras.map((para) => lettersOf(textOf(para))).filter(Boolean);
  const frames = layout.frames.filter((frame) => frame.page === on);
  const stories = new Set(frames.map(({ story }) => story));
  const goingOn = [...stories].flatMap((story) => paragraphs.filter((para) => para.story === story && para.page < on).slice(-BACK));
  const here = paragraphs.filter((para) => para.page === on);
  const noted = [...goingOn, ...here].flatMap(notesOf).flatMap((id) => notes.get(id) ?? []);
  const reaching = lettersIn([...goingOn, ...here.filter(({ place }) => !place), ...noted]);
  // Those too short to be looked for in print have letters there all the same.
  const shorts = paragraphs.filter((para) => !para.place && Math.abs(para.page - on) <= 1).map((para) => ({ story: para.story, text: lettersOf(textOf(para)) })).filter(({ text }) => text && text.length < PROBE_MIN).sort((a, b) => b.text.length - a.text.length);
  const width = (at: number): number => layout.pages[at]?.width ?? 0;
  // A frame over the fold is of one page only, on whichever side of the other. One within the text has none.
  const near = [
    ...frames,
    ...layout.frames.filter((frame) => Math.abs(frame.page - on) === 1).flatMap(({ story, box, page: at }) => [-width(at), width(on)].map((by) => ({ story, box: shifted(box, by, 0) }))),
  ];
  const framed = new Set(layout.frames.map(({ story }) => story));
  const isIn = (story: string, i: number): boolean => !framed.has(story) || near.some(({ story: one, box }) => one === story && x[i]! >= box.x0 - OUT && x[i]! <= box.x1 + OUT && y[i]! >= box.y0 - OUT && y[i]! <= box.y1 + OUT);
  /** Whether a stretch is short paragraphs and nothing else, each said as often as the book does. */
  const isShorts = (from: number, text: string): boolean => {
    const used = new Set<(typeof shorts)[number]>();
    for (let i = 0; i < text.length; ) {
      const own = shorts.find((one) => !used.has(one) && text.startsWith(one.text, i) && isIn(one.story, from + i));
      if (!own) return false;
      used.add(own);
      i += own.text.length;
    }
    for (const one of used) shorts.splice(shorts.indexOf(one), 1);
    return true;
  };
  const lastsGoingOn = lettersIn(goingOn);
  const far = lettersIn([...notes.values()].flat()).join("\n");
  const isSaid = (text: string): boolean => reaching.some((one) => one.includes(text));

  const mark = (from: number, length: number, origin: Origin): void => {
    for (let i = from; i < from + length; i += 1) out.set(i, origin);
  };
  let spots: Map<string, number[]> | undefined;
  const spotsOf = (letter: string): number[] => {
    if (!spots) {
      spots = new Map();
      for (let i = 0; i < letters.length; i += 1) append(spots, letters[i]!, i);
    }
    return spots.get(letter) ?? [];
  };
  /** Whether a letter is known to be of the text. */
  const isKnown = (i: number): boolean => owned.has(i) || out.get(i) === "text";
  const isAllAtEdge = (start: number, length: number): boolean => Array.from({ length }, (_, i) => start + i).every(isAtEdge);
  const stretches = (from: number, to: number, known: { has(i: number): boolean }): [number, number][] => {
    const found: [number, number][] = [];
    for (let i = from; i < to; i += 1) {
      if (known.has(i)) continue;
      const start = i;
      while (i < to && !known.has(i)) i += 1;
      found.push([start, i]);
    }
    return found;
  };
  let nearby: Set<string> | undefined;
  /** Whether a page near by has the same letter at the same spot. */
  const isRepeated = (i: number): boolean => {
    const spotOf = (one: { letters: string; x: number[]; y: number[] }, j: number): string => `${one.letters[j]}${Math.round(one.x[j]!)},${Math.round(one.y[j]!)}`;
    nearby ??= new Set(print.slice(Math.max(0, at - HEAD_NEAR), at + HEAD_NEAR + 1).filter((one) => one !== print[at] && one.letters).flatMap((one) => one.letters.split("").map((_, j) => spotOf(one, j))));
    return nearby.has(spotOf({ letters, x, y }, i));
  };
  /** What between `from` and `to` nothing is known of yet. */
  const open = (from: number, to: number, parts = /[^]+/g): { from: number; text: string }[] =>
    stretches(from, to, out).flatMap(([start, end]) => [...letters.slice(start, end).matchAll(parts)].map((one) => ({ from: start + one.index, text: one[0] })));

  for (const [from, to] of stretches(0, letters.length, owned)) {
    for (const head of heads) {
      for (const { from: start, text } of open(from, to)) {
        // One letter alone may as well be a label.
        if (head.length === 1 && text.replace(/\d/g, "") !== head) continue;
        for (let i = text.indexOf(head); i >= 0; i = text.indexOf(head, i + head.length)) if (isAllAtEdge(start + i, head.length)) mark(start + i, head.length, "head");
      }
    }
    // A number within a head, as in Chapter 3, is of it.
    for (const { from: start, text } of open(from, to, /\d+/g)) if ((out.get(start - 1) === "head" || out.get(start + text.length) === "head") && isAllAtEdge(start, text.length)) mark(start, text.length, "head");
    for (const { from: start, text } of [...open(from, to), ...open(from, to, /\d+/g)]) if (isFolio(text) && isAllAtEdge(start, text.length)) mark(start, text.length, "head");

    for (const [start, end] of stretches(from, to, out)) {
      for (let i = start; i < end; i += 1) {
        let next = i;
        while (next < end && isAtEdge(next) && isRepeated(next)) next += 1;
        if (next - i >= HEAD_RUN) mark(i, next - i, "head");
        i = Math.max(i, next - 1);
      }
    }

    let hasText = false;
    const setText = (start: number, length: number): void => {
      mark(start, length, "text");
      hasText = true;
    };
    for (const { from: start, text } of open(from, to)) {
      if (isShorts(start, text)) setText(start, text.length);
    }
    // Numbers of notes break up the text in print.
    const owner = paragraphs[owned.get(from - 1) ?? -1];
    // The last few letters on a page, after a paragraph that goes on over it, are of it too, as a note's number or a word spelt another way.
    if (owner?.place && to === letters.length && to - from < PROBE_MIN && lettersOf(textOf(owner)).length > from - owner.place.at) {
      // They follow it on its line, and a label elsewhere does not.
      const near = 2 * (owner.size ?? 10);
      for (const { from: start, text } of open(from, to)) if (start === from && Math.abs(x[start]! - x[start - 1]!) <= near && Math.abs(y[start]! - y[start - 1]!) <= near) setText(start, text.length);
    }
    for (const { from: start, text } of open(from, to, /\D+/g)) {
      // They also put the last letters of a paragraph past where its own were counted to.
      const isTail = start === from && !!owner && notesOf(owner).length > 0 && lettersOf(textOf(owner)).endsWith(text);
      // So few letters may be a label, unless they are the first on the page.
      const isFirst = letters.slice(0, start).split("").every((_, i) => out.get(i) === "head");
      if (isTail || [...(isFirst ? lastsGoingOn : []), ...(text.length < PROBE_MIN ? [] : reaching)].some((one) => one.endsWith(text))) setText(start, text.length);
      else if (text.length >= FAR_GRAM && far.includes(text.slice(0, FAR_GRAM)) && far.includes(text.slice(-FAR_GRAM))) setText(start, text.length);
      else for (let i = 0; i + GRAM <= text.length; i += 1) if (isSaid(text.slice(i, i + GRAM))) setText(start + i, GRAM);
    }
    if (hasText) for (const { from: start, text } of open(from, to, /\d+|\D+/g)) if (isSaid(text) || (/^\d+$/.test(text) && text.length <= NOTE_DIGITS)) mark(start, text.length, "text");
    for (const { from: start, text } of open(from, to)) mark(start, text.length, "file");
  }
  // Once all that is of the text is known.
  for (const [i, origin] of out) {
    if (origin === "file" && spotsOf(letters[i]!).some((j) => j !== i && Math.abs(x[j]! - x[i]!) <= SAME_SPOT && Math.abs(y[j]! - y[i]!) <= SAME_SPOT && isKnown(j))) out.set(i, "again");
  }
  return out;
}
