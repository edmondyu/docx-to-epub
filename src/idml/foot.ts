import type { NoteTitle } from "../build/footnotes.js";
import { CIRCLED_SIGN, circledNumber, noteMarks, noteStart } from "../text/note-marks.js";
import type { ReportItem } from "../types.js";
import { PROSE } from "./headings.js";
import { append, pagesOf } from "./lists.js";
import { unmarked } from "./marks.js";
import { lettersOf } from "./print.js";
import type { BookPara } from "./read.js";
import { excerptOn, isRun, joined, ornamentSize, replaced, runsBefore, runsOf, textOf } from "./stories.js";
import type { Inline, LeftOut, StoryPara, TypedNote } from "./types.js";

/** Notes are set this much smaller than the text. */
const SMALL = 0.9;
/** A note may stand this many pages after its mark, as where a picture takes the page between. */
const BEHIND = 3;
/** The notes before and after one are at most this many pages from it. */
const AROUND = 10;
/** What only the number of a note has in it. */
const NAMED = /[註注]/;
/** A number that nothing parts from the words after it, as in 3個, which is one of them. */
const JOINED = /[0-9０-９]$/;
/** So many numbers to a paragraph, one after another, are of verses. */
const VERSES = 3;
/** What a number after it is no mark of a note for: a power, the page in a list, or the verses of a scripture that opens with one. */
const NO_MARK = /[0-9A-Za-z.．…⋯·]\s*$|^\s*[0-9０-９]/;
/** The title of the notes at the end of a chapter. */
const NOTES_TITLE = /^\s*(?:[〔【［[（(]\s*)?(?:本章)?(?:[註注][釋釈解脚腳]?|附[註注]|尾[註注]|(?:end)?notes)(?:\s*[〕】］\])）])?(?:\s*[:：])?\s*$/i;
/** The ids of the notes made here begin so. */
export const TYPED = "typed-";

interface Note {
  n: number;
  page: number;
  story: string;
  paragraphs: BookPara[];
  /** What the first opens with, or the frame that has the number alone. */
  prefix: string;
  number?: BookPara;
  /** The page of the notes before it, for one known by its look, whose mark is somewhere after that. */
  since?: number;
  /** The rows the book has them in, where number and note stand side by side. */
  row?: BookPara;
}

interface Mark {
  n: number;
  para: BookPara;
  /** The page it is printed on. */
  page: number;
  at: number;
  text: string;
  /** Whether it is only small and off the line, as a power may be too. */
  isLifted: boolean;
  /** Whether it is only small, which tells little where it is alone. */
  isSmall: boolean;
  /** The shapes it is drawn with, which say no number themselves. */
  shapes?: Inline[];
}

const isRaised = ({ marks }: { marks: { position: string | null } }): boolean => marks.position === "super";

/** What a power is of, as in 30 m². */
/** What a raised 2 or 3 after it is a power of. */
export const UNIT = /(?<![A-Za-z])[A-Za-z]{1,2}$/;
/** A bar parts the number of a note from its words. */
const BARRED = /^\s*([0-9０-９]{1,3})\s*[｜|︱]\s*(?=\S)/;

/** The number a paragraph opens with as a note does. */
export function startOf(para: BookPara): ReturnType<typeof noteStart> {
  const barred = BARRED.exec(runsOf(para));
  if (barred) return { n: Number(barred[1]!.normalize("NFKC")), prefix: barred[0] };
  const start = noteStart(runsOf(para));
  return start && JOINED.test(start.prefix) && !para.inlines.filter(isRun).filter(({ text }) => text.trim()).slice(0, 1).some(isRaised) ? null : start;
}

/** The page that a letter of a paragraph is printed on. */
type PageOf = (para: BookPara, letter: number) => number;
const pageOfMark = (para: BookPara, at: number, pageOf: PageOf): number => pageOf(para, lettersOf(textOf({ inlines: runsBefore(para.inlines, at) })).length);

/** The numbers in circles of a paragraph, and the plain digits that stand alone where `n` tells which, as print may draw a digit in a circle by the font alone. */
function signsIn(para: BookPara, sign: RegExp, valueOf: (text: string) => number | null, pageOf: PageOf): Mark[] {
  return [...runsOf(para).matchAll(sign)].flatMap(({ 0: text, index: at }) => {
    const n = valueOf(text);
    if (n === null || !runsOf(para).slice(0, at).trim()) return [];
    return [{ n, para, page: pageOfMark(para, at, pageOf), at, text, isLifted: false, isSmall: false }];
  });
}
const DIGITS_ALONE = /(?<![\d０-９.,．，])[\d０-９]{1,2}(?![\d０-９.,．]\d?)/g;

/** The marks in circles for a titled list of notes: the last that count up from its first number, one of which may be a plain digit between its neighbours. */
function circledFor({ text, notes }: NoteList, own: ReadonlySet<BookPara>, pageOf: PageOf): Mark[] {
  const paragraphs = [...text].filter((para) => !own.has(para));
  const all = paragraphs.flatMap((para) => signsIn(para, CIRCLED_SIGN, circledNumber, pageOf));
  const from = all.map(({ n }) => n).lastIndexOf(notes[0]!.n);
  if (from < 0) return [];
  const marks = all.slice(from).filter(({ n }) => notes.some((note) => note.n === n));
  const order = new Map(paragraphs.map((para, i) => [para, i]));
  const isAfter = (a: Mark, b: Mark): boolean => order.get(a.para)! - order.get(b.para)! > 0 || (a.para === b.para && a.at > b.at);
  for (const { n } of notes) {
    const [before, after] = [marks.find((mark) => mark.n === n - 1), marks.find((mark) => mark.n === n + 1)];
    if (marks.some((mark) => mark.n === n) || !before || !after) continue;
    const found = paragraphs.slice(order.get(before.para)!, order.get(after.para)! + 1)
      .flatMap((para) => signsIn(para, DIGITS_ALONE, (digits) => Number(digits.normalize("NFKC")), pageOf))
      .filter((mark) => mark.n === n && isAfter(mark, before) && isAfter(after, mark));
    if (found.length === 1) marks.push(found[0]!);
  }
  return marks;
}

/** A shape no higher than this, in the letters around it, may be a number drawn in a circle. */
const SIGN_HIGH = 1.6;

/**
 * The marks of a titled list that are drawn as shapes, as a font may have circles for the first ten alone.
 * Only where there are as many as the numbers that the text lacks, and in reading order each comes just where one is lacking.
 */
function drawnFor({ text, notes }: NoteList, own: ReadonlySet<BookPara>, marks: Mark[], pageOf: PageOf): Mark[] {
  const known = marks.filter((mark) => text.has(mark.para) && notes.some(({ n }) => n === mark.n));
  const lacking = notes.filter(({ n }) => !known.some((mark) => mark.n === n));
  if (!known.length || !lacking.length) return [];
  const all: Omit<Mark, "n">[] = [];
  for (const para of text) {
    if (own.has(para) || para.table !== null || para.isPicture) continue;
    let at = 0;
    let last: Inline[] | undefined;
    for (const one of para.inlines) {
      if (isRun(one)) at += one.text.length;
      const [width, height] = one.kind === "graphic" && one.ornament !== null && !one.placed && !one.dot ? ornamentSize(one.ornament) : [];
      if (one.kind !== "graphic" || !width || !height || Math.max(width, height) > SIGN_HIGH * (para.size ?? 10)) last = undefined;
      else if (last) last.push(one);
      else {
        last = [one];
        if (runsOf(para).slice(0, at).trim()) all.push({ para, page: pageOfMark(para, at, pageOf), at, text: "", isLifted: false, isSmall: false, shapes: last });
      }
    }
  }
  if (all.length !== lacking.length) return [];
  const drawn = all.map((mark, i): Mark => ({ ...mark, n: lacking[i]!.n }));
  const place = new Map([...text].map((para, i) => [para, i]));
  const inOrder = [...known, ...drawn].sort((a, b) => place.get(a.para)! - place.get(b.para)! || a.at - b.at);
  return inOrder.every(({ n }, i) => i === 0 || n > inOrder[i - 1]!.n) ? drawn : [];
}

/** The numbers set above the line, or small and off it, which may refer to notes, but the one a paragraph opens with. */
function marksIn(para: BookPara, pageOf: PageOf): Mark[] {
  const runs = para.inlines.filter(isRun);
  const eachLetter = (is: (one: (typeof runs)[number]) => boolean): boolean[] => runs.flatMap((one) => Array<boolean>(one.text.length).fill(is(one)));
  const raised = eachLetter((one) => isRaised(one) || !!one.isLifted || !!one.isSmall);
  if (!raised.includes(true)) return [];
  const lifted = eachLetter((one) => !!one.isLifted);
  const small = eachLetter((one) => !!one.isSmall);
  // All kinds of brackets around a raised number are as good.
  return noteMarks(runsOf(para).replace(/[〔【]/g, "［").replace(/[〕】]/g, "］"), raised).flatMap(({ n, at, mark, style }) => {
    const before = runsOf(para).slice(0, at);
    const isLifted = lifted.slice(at, at + mark.length).includes(true);
    const isSmall = small.slice(at, at + mark.length).includes(true);
    if (style !== "raised" || !before.trim() || ((isLifted || isSmall) && UNIT.test(before))) return [];
    return [{ n, para, page: pageOfMark(para, at, pageOf), at, text: runsOf(para).slice(at, at + mark.length), isLifted, isSmall }];
  });
}

/** So many small paragraphs of a look, or so many of them, that open with the number of a mark are notes, though nothing parts that from their words. */
const ALIKE = 3;
const MOST = 0.8;
/** One that opens as a date does, as 1日本 may. */
function dayStart(para: BookPara): ReturnType<typeof noteStart> {
  const [prefix, digits] = /^\s*(\d{1,2})(?=[年月日]\p{Script=Han})/u.exec(runsOf(para)) ?? [];
  return digits ? { n: Number(digits), prefix: prefix! } : null;
}
const lookOf = ({ styleName, size }: BookPara): string => `${styleName}|${size}`;

/** The looks of the small paragraphs in frames of their own that most often open with the number of a mark before them. */
function noteLooks(paragraphs: BookPara[], body: number, isMarked: (n: number, page: number) => boolean): Set<string> {
  const looks = new Map<string, boolean[]>();
  for (const para of paragraphs) {
    if (!para.isPlaced || para.isPicture || para.isCaption || para.table !== null || para.cells || !para.styleName || !para.size || para.size >= body * SMALL || startOf(para)) continue;
    const start = listStart(para);
    if (start) append(looks, lookOf(para), isMarked(start.n, para.page));
  }
  return new Set([...looks].flatMap(([look, own]) => { const { length } = own.filter(Boolean); return length >= ALIKE && length >= MOST * own.length ? [look] : []; }));
}

/** The notes typed in frames of their own, each opening with its number or beside a frame that has it. */
function notesIn(paragraphs: BookPara[], body: number, isMarked: (n: number, page: number) => boolean, looks: ReadonlySet<string>): Note[] {
  /** The number one opens with, by its look where nothing parts it from the words. */
  const startIn = (para: BookPara): ReturnType<typeof noteStart> => startOf(para) ?? (looks.has(lookOf(para)) ? (listStart(para) ?? dayStart(para)) : null);
  const pages = new Map<number, Map<string, BookPara[]>>();
  for (const para of paragraphs) {
    if (!para.isPlaced || para.isPicture || para.isCaption || para.table !== null || !para.size || para.size >= body * SMALL || !textOf(para).trim()) continue;
    const own = pages.get(para.page) ?? new Map<string, BookPara[]>();
    pages.set(para.page, own);
    append(own, para.story, para);
  }
  const out: Note[] = [];
  for (const [page, stories] of [...pages].sort(([a], [b]) => a - b)) {
    const alone = [...stories.values()].flatMap((own) => (own.every((para) => /^\s*\d{1,3}\s*$/.test(textOf(para))) ? own : []));
    for (const [story, own] of stories) {
      if (own.some(({ cells }) => cells)) {
        for (const row of own) {
          const [number, ...parts] = row.cells ?? [];
          if (number && parts.length && /^\s*\d{1,3}\s*$/.test(textOf(number))) out.push({ n: Number(textOf(number)), page, story, paragraphs: parts, prefix: "", number, row });
        }
        continue;
      }
      if (own.length === alone.length && !alone.includes(own[0]!) && own.every((para) => para.size === alone[0]!.size && !startOf(para))) {
        const numbers = [...alone].sort((a, b) => Number(textOf(a)) - Number(textOf(b)));
        own.forEach((para, i) => out.push({ n: Number(textOf(numbers[i]!)), page, story, paragraphs: [para], prefix: "", number: numbers[i]! }));
        continue;
      }
      if (alone.includes(own[0]!) || !startIn(own[0]!)) continue;
      const isKnown = !startOf(own[0]!);
      let last: Note | null = null;
      for (const para of own) {
        const start = startIn(para);
        // Numbers may begin again with a new piece, or leave out one that is elsewhere.
        if (start && (!last || start.n === last.n + 1 || ((start.n === 1 || start.n > last.n) && isMarked(start.n, page)))) out.push((last = { n: start.n, page, story, paragraphs: [para], prefix: start.prefix, ...(isKnown && { since: -1 }) }));
        else last!.paragraphs.push(para);
      }
    }
  }
  return out;
}

/** The number a line of a list of notes opens with, which nothing may part from its words. */
function listStart(para: BookPara, isDrawnToo = true): ReturnType<typeof noteStart> {
  // InDesign may draw it, and the file has no letter of that.
  const drawn = isDrawnToo && para.look?.mark?.kind === "number" ? /^\s*(\d{1,3})\D*$/.exec(para.number ?? "")?.[1] : undefined;
  if (drawn) return { n: Number(drawn), prefix: "" };
  return startOf(para) ?? noteStart(runsOf(para));
}

/** The notes together at the end of a chapter, with the text they may be of: what comes after the notes before. */
interface NoteList {
  /** The title they are under, if any. */
  title?: BookPara;
  text: Set<BookPara>;
  notes: Note[];
  /** What may go on with the last note, or be the next piece. */
  rest: BookPara[];
}

function noteLists(paragraphs: BookPara[]): NoteList[] {
  const out: NoteList[] = [];
  /** What is of the notes before, though it comes after them. */
  const given = new Set<BookPara>();
  let from = 0;
  let last = 0;
  for (let at = 0; at < paragraphs.length; at += 1) {
    const title = paragraphs[at]!;
    if (title.isPicture || title.table !== null || !NOTES_TITLE.test(textOf(title))) continue;
    const notes: Note[] = [];
    let next = at + 1;
    for (; next < paragraphs.length; next += 1) {
      const para = paragraphs[next]!;
      // The next piece begins with a title, which is larger than the notes, or with notes of its own.
      if (para.isPicture || para.table !== null || para.cells || (notes.length && (para.story !== notes[0]!.story || para.size !== notes[0]!.paragraphs[0]!.size))) break;
      const start = listStart(para);
      // They may count on from those of the chapter before.
      if (start && (notes.length ? start.n === notes.at(-1)!.n + 1 : start.n === 1 || start.n === last + 1)) notes.push({ n: start.n, page: para.page, story: para.story, paragraphs: [para], prefix: start.prefix });
      else if (!notes.length || start?.n === 1 || NOTES_TITLE.test(textOf(para))) break;
      else notes.at(-1)!.paragraphs.push(para);
    }
    if (!notes.length) continue;
    last = notes.at(-1)!.n;
    // What follows the first paragraph of the last may as well be the next piece.
    const rest = notes.at(-1)!.paragraphs.splice(1);
    next -= rest.length;
    // A frame of notes at the foot of a page may come before the last of the text on it.
    const stories = new Set(paragraphs.slice(from, at).map(({ story }) => story));
    let end = next;
    while (end < paragraphs.length && paragraphs[end]!.page <= title.page && !NOTES_TITLE.test(textOf(paragraphs[end]!))) end += 1;
    const after = paragraphs.slice(next, end).filter(({ story }) => title.story !== story && stories.has(story));
    out.push({ title, text: new Set([...paragraphs.slice(from, at).filter((para) => !given.has(para)), ...after]), notes, rest: rest.filter((para) => textOf(para).trim()) });
    for (const para of after) given.add(para);
    from = next;
    at = next - 1;
  }
  return out;
}

/**
 * The same with no title, known by their marks: lines that count up from 1, or from where the last ended, each with a mark of its number in the text before, in that order.
 * `isOpen` tells what is of no other note.
 */
function untitledLists(paragraphs: BookPara[], marks: Mark[], isOpen: (para: BookPara) => boolean, body: number): NoteList[] {
  const out: NoteList[] = [];
  const order = new Map(paragraphs.map((para, i) => [para, i]));
  let [from, last] = [0, 0];
  for (let at = 0; at < paragraphs.length; at += 1) {
    // With no title, only small type tells one that InDesign counts from any other list.
    const isSmall = (paragraphs[at]!.size ?? body) < body * SMALL;
    const first = listStart(paragraphs[at]!, isSmall);
    if (!first || (first.n !== 1 && first.n !== last + 1)) continue;
    const notes: Note[] = [];
    let next = at;
    for (; next < paragraphs.length; next += 1) {
      const para = paragraphs[next]!;
      if (!isOpen(para) || para.isPicture || para.isCaption || para.table !== null || para.cells || para.size !== paragraphs[at]!.size) break;
      const start = listStart(para, isSmall);
      if (start?.n === first.n + notes.length) notes.push({ n: start.n, page: para.page, story: para.story, paragraphs: [para], prefix: start.prefix });
      else if (para.story !== notes.at(-1)!.story || (para.size ?? body) >= body * SMALL) break;
      else notes.at(-1)!.paragraphs.push(para);
    }
    const before = marks.filter(({ para }) => { const i = order.get(para); return i !== undefined && i >= from && i < at; });
    let seen = -1;
    const isMarked = notes.every(({ n }) => {
      seen = before.findIndex((mark, i) => i > seen && mark.n === n);
      return seen >= 0;
    });
    if (notes.length < 2 || !isMarked) continue;
    out.push({ text: new Set(paragraphs.slice(from, at)), notes, rest: [] });
    [from, last] = [next, notes.at(-1)!.n];
    at = next - 1;
  }
  return out;
}

/** The feet of pages that have the number of the page and a title parted by a bar, on several pages. */
function pageFeet(paragraphs: BookPara[], nameOf: (page: number) => string): Set<BookPara> {
  const own = paragraphs.filter((para) => para.isPlaced && !PROSE.test(textOf(para)) && Number(BARRED.exec(runsOf(para))?.[1]?.normalize("NFKC") ?? NaN) === Number(nameOf(para.page)));
  return new Set(new Set(own.map(({ page }) => page)).size >= FEET ? own : []);
}
/** So many tell that they are no notes. */
const FEET = 3;

/**
 * Makes notes of the book of those typed at the foot of its pages or the end of its chapters, where each has one mark in the text and each mark one note.
 * Of those without one, the ones at the foot of a page go to the end of their chapter, as `isLooseNote`, and the others stay. All are told of.
 */
export function linkTypedNotes(paragraphs: BookPara[], notes: Map<string, StoryPara[]>, { body, pageOf, nameOf, numberOf }: { body: number; pageOf: PageOf; nameOf: (page: number) => string; numberOf: (page: number) => number | null }): { leftOut: LeftOut[]; report: ReportItem[]; typedNotes: TypedNote[]; numbers: Map<string, number>; titles: Map<string, NoteTitle>; bodies: BookPara[] } {
  const all = paragraphs.flatMap((para) => marksIn(para, pageOf));
  const isNear = (mark: Mark, page: number): boolean => mark.page <= page && mark.page >= page - BEHIND;
  const lists = noteLists(paragraphs);
  const listed = new Set(lists.flatMap(({ notes: own }) => own.flatMap(({ paragraphs: parts }) => parts)));
  const feet = pageFeet(paragraphs, nameOf);
  const open = paragraphs.filter((para) => !listed.has(para) && !feet.has(para));
  const looks = noteLooks(open, body, (n, page) => all.some((mark) => mark.n === n && mark.page <= page && mark.page >= page - AROUND));
  const typed = notesIn(open, body, (n, page) => all.some((mark) => mark.n === n && isNear(mark, page)), looks);
  const inLists = lists.flatMap(({ notes: listNotes }) => listNotes);
  for (const note of typed) if (note.since !== undefined) note.since = Math.max(-1, ...[...typed.filter(({ since }) => since !== undefined), ...inLists].flatMap(({ story, page }) => (story !== note.story && page < note.page ? [page] : [])));
  /** Whether a mark may be of a note by where the two are. */
  const isBefore = (mark: Mark, { page, since }: Note): boolean => (since === undefined ? isNear(mark, page) : mark.page <= page && mark.page > since);
  const own = new Set([...listed, ...typed.flatMap(({ paragraphs: parts, row }) => (row ? [row] : parts))]);
  const text = all.filter(({ para }) => !own.has(para));
  // One small number may be anything, but not where several are of notes.
  const smallOf = new Set(text.flatMap((mark) => (mark.isSmall && (typed.some((note) => note.n === mark.n && isBefore(mark, note)) || lists.some(({ text: of, notes: listNotes }) => of.has(mark.para) && listNotes.some(({ n }) => n === mark.n))) ? [mark.n] : [])));
  const isSure = ({ isSmall }: Mark): boolean => !isSmall || smallOf.size > 1;
  const marks = text.filter(isSure);
  const pairs: { note: Note; mark: Mark }[] = [];
  const linked = new Set<Note>();
  const taken = new Set<Mark>();
  /** Whether it is one of several that count up within a paragraph, as the verses of a scripture do. */
  const isVerse = (mark: Mark): boolean => {
    const own = marks.filter(({ para }) => para === mark.para);
    const at = own.indexOf(mark);
    let [from, to] = [at, at];
    while (from > 0 && own[from - 1]!.n === own[from]!.n - 1) from -= 1;
    while (to < own.length - 1 && own[to + 1]!.n === own[to]!.n + 1) to += 1;
    return to - from + 1 >= VERSES;
  };
  const free = (note: Note, isOf: (mark: Mark) => boolean): Mark[] => {
    const found = marks.filter((mark) => mark.n === note.n && !taken.has(mark) && isOf(mark));
    const raised = found.filter(({ isLifted, isSmall }) => !isLifted && !isSmall);
    const best = raised.length ? raised : found;
    const apart = best.filter((mark) => !isVerse(mark));
    return apart.length ? apart : best;
  };
  const pair = (rows: { note: Note; found: Mark[] }[]): void => {
    const uses = new Map<Mark, number>();
    for (const mark of rows.flatMap(({ found }) => found)) uses.set(mark, (uses.get(mark) ?? 0) + 1);
    // The words of a row put together from cells are of no one paragraph of the file.
    for (const { note, found: [mark, ...more] } of rows) if (mark && !more.length && uses.get(mark) === 1 && mark.para.table === null && !mark.para.cells) {
      pairs.push({ note, mark });
      linked.add(note);
    }
    for (const mark of uses.keys()) taken.add(mark);
  };
  // A mark is of the note on its own page, if there is one, and only else of one on a page after.
  const rows = typed.filter(({ since }) => since !== undefined).map((note) => ({ note, found: free(note, (mark) => isBefore(mark, note)) }));
  // Those of the look of the others come before a list of the sources beside them, which has numbers of its own and no marks.
  pair(rows.filter(({ found }) => found.length));
  const others = typed.filter(({ since }) => since === undefined).map((note) => ({ note, found: free(note, (mark) => mark.page === note.page) }));
  pair(others.filter(({ found }) => found.length));
  pair([...rows, ...others].filter(({ found }) => !found.length).map(({ note }) => ({ note, found: free(note, (mark) => isBefore(mark, note)) })));
  const paired = new Set(pairs.flatMap(({ note }) => note.paragraphs));
  /** Whether the notes of a list have marks of another kind, so that numbers in circles only count what the text says. */
  const isRaisedIn = ({ text: of, notes: listNotes }: NoteList): boolean => listNotes.filter(({ n }) => marks.some((mark) => mark.n === n && of.has(mark.para))).length * 2 >= listNotes.length;
  // Numbers in circles are as often of a list or a map, but not where a titled list of notes has the same.
  marks.push(...lists.flatMap((list) => (isRaisedIn(list) ? [] : circledFor(list, own, pageOf))));
  marks.push(...lists.flatMap((list) => drawnFor(list, own, marks, pageOf)));
  const untitled = untitledLists(paragraphs, text.filter((mark) => !taken.has(mark) && !lists.some(({ text: of, notes: listNotes }) => of.has(mark.para) && listNotes.some(({ n }) => n === mark.n))), (para) => !listed.has(para) && !feet.has(para) && !paired.has(para), body);
  const inUntitled = new Set(untitled.flatMap(({ notes: listNotes }) => listNotes.flatMap(({ paragraphs: parts }) => parts)));
  marks.push(...text.filter((mark) => !isSure(mark) && untitled.some(({ text: of }) => of.has(mark.para))));
  lists.push(...untitled);
  pair(lists.flatMap(({ text, notes: listNotes }) => listNotes.map((note) => ({ note, found: free(note, (mark) => text.has(mark.para)) }))));
  // Print that lacks letters may tell the wrong page, where a mark still comes between those of the notes before and after its own.
  const order = new Map(text.map((mark, i) => [mark, i]));
  const markOf = new Map(pairs.map(({ note, mark }) => [note, mark]));
  const frameOf = ({ page, story }: Note): string => `${page} ${story}`;
  const known = new Set([...linked].map(frameOf));
  /** Whether a note is one of several in a frame, none of which has a mark, as the lines of a list are. */
  const isOfList = (note: Note): boolean => !known.has(frameOf(note)) && typed.filter((one) => frameOf(one) === frameOf(note)).length > 1;
  pair(typed.flatMap((note, i) => {
    if (linked.has(note) || inUntitled.has(note.paragraphs[0]!) || isOfList(note)) return [];
    /** The mark of the nearest note on one side that has one, if its number is on that side too. */
    const beside = (own: Note[], isInTurn: (n: number) => boolean): Mark | undefined => {
      const near = own.find((one) => markOf.has(one));
      return near && Math.abs(near.page - note.page) <= AROUND && isInTurn(near.n) ? markOf.get(near) : undefined;
    };
    const [before, after] = [beside(typed.slice(0, i).reverse(), (n) => n < note.n), beside(typed.slice(i + 1), (n) => n > note.n)];
    const found = free(note, (mark) => Math.abs(mark.page - note.page) <= BEHIND);
    return [{ note, found: before && after && found.every((mark) => order.get(mark)! > order.get(before)! && order.get(mark)! < order.get(after)!) ? found : [] }];
  }));
  const places = new Set([...linked].map(frameOf));
  // A list of numbered lines in a small frame is none, unless it says so or others beside it are.
  const loose = typed.filter((note) => !linked.has(note) && !inUntitled.has(note.paragraphs[0]!) && (places.has(frameOf(note)) || note.since !== undefined || (!note.number && NAMED.test(note.prefix))));

  // Numbers that count up and are of no note may be the marks of notes that were not known.
  const lone = text.filter((mark) => !pairs.some((one) => one.mark === mark) && mark.para.table === null && !mark.para.isPicture && !NO_MARK.test(runsOf(mark.para).slice(0, mark.at)));
  const rowsUp = lone.reduce<Mark[][]>((sum, mark) => {
    if (sum.length && mark.n === sum.at(-1)!.at(-1)!.n + 1) sum.at(-1)!.push(mark);
    else sum.push([mark]);
    return sum;
  }, []);
  // Verses are numbered closer than notes are called for.
  const areVerses = (row: Mark[]): boolean => row.length >= VERSES * new Set(row.map(({ para }) => para)).size;
  const unlinked = rowsUp.filter((row) => row.length > 1 && row[0]!.n === 1 && !areVerses(row)).flat();

  const leftOut: LeftOut[] = [];
  const typedNotes = pairs.map(({ note, mark }): TypedNote => ({
    paragraph: textOf(mark.para), before: textOf({ inlines: runsBefore(mark.para.inlines, mark.at) }), mark: mark.text,
    body: note.paragraphs.map(textOf), number: note.number ? textOf(note.number) : note.prefix, isNumberApart: !!note.number, ...(!note.number && !note.prefix && { drawn: note.n }), ...(mark.shapes && { drawnMark: mark.n }),
  }));
  const numbers = new Map<string, number>();
  const gone = new Set<BookPara>();
  const bodies: BookPara[] = [];
  const kept = lists.flatMap(({ notes: listNotes }) => listNotes.filter((note) => !linked.has(note)));
  /** What print has over the notes, which goes with them. */
  const titled = new Map<Note, NoteTitle>();
  const titles = new Map<string, NoteTitle>();
  // Nothing is left under a title whose notes are all at their marks.
  for (const { title, notes: listNotes } of lists) {
    if (!title || !listNotes.every((note) => linked.has(note))) continue;
    gone.add(title);
    const own = { text: textOf(title).trim() };
    for (const note of listNotes) titled.set(note, own);
  }
  // From the last on, as each takes letters out of its paragraph.
  pairs.sort((a, b) => b.mark.at - a.mark.at).forEach(({ note, mark }) => {
    // Two lists that end on one page may both have a first note.
    const plain = `${TYPED}${note.page}-${note.n}-${note.story}`;
    const id = notes.has(plain) ? `${plain}-${notes.size}` : plain;
    const { shapes } = mark;
    mark.para.inlines = shapes ? mark.para.inlines.flatMap((one) => (one === shapes[0] ? [{ kind: "note" as const, id }] : shapes.includes(one) ? [] : [one])) : replaced(mark.para.inlines, mark.at, mark.text.length, [{ kind: "note", id }]);
    const [first, ...rest] = note.paragraphs;
    const own = [{ ...(first!.number === undefined ? first! : unmarked(first!)), inlines: replaced(first!.inlines, 0, note.prefix.length) }, ...rest];
    notes.set(id, own);
    numbers.set(id, note.n);
    if (titled.has(note)) titles.set(id, titled.get(note)!);
    bodies.push(...own);
    const leave = (text: string, page: number): void => void leftOut.push({ reason: "note-number", text: text.trim(), page: nameOf(page) });
    if (note.number || note.prefix) leave(note.number ? textOf(note.number) : note.prefix, note.page);
    if (mark.text) leave(mark.text, mark.page);
    for (const para of note.row ? [note.row] : [...note.paragraphs, ...(note.number ? [note.number] : [])]) gone.add(para);
  });
  for (const { number, paragraphs: parts, row } of loose) {
    if (row) row.isLooseNote = true;
    if (row) continue;
    for (const para of number ? [number, ...parts] : parts) para.isLooseNote = true;
    if (!number) continue;
    // Its number goes along right before it.
    const at = paragraphs.indexOf(number);
    const next = paragraphs[at + 1];
    if (number.opensPage && next?.page === number.page) next.opensPage = true;
    number.opensPage = false;
    paragraphs.splice(at, 1);
    paragraphs.splice(paragraphs.indexOf(parts[0]!), 0, number);
  }
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const para = paragraphs[index]!;
    if (!gone.has(para)) continue;
    const next = paragraphs[index + 1];
    if (para.opensPage && next?.page === para.page) next.opensPage = true;
    paragraphs.splice(index, 1);
  }

  const shownSmall = new Set(unlinked.map(({ para }) => para));
  for (const para of shownSmall) {
    const own = unlinked.filter((mark) => mark.para === para);
    let end = 0;
    para.inlines = para.inlines.map((one) => {
      if (!isRun(one)) return one;
      const start = end;
      end += one.text.length;
      return (one.isSmall || one.isLifted) && own.some(({ at, text: mark }) => at < end && at + mark.length > start) ? { ...one, marks: { ...one.marks, position: "super" } } : one;
    });
  }

  // Those that refer to no note are of the text around them; those in a table are asked for when it becomes a picture.
  for (const para of [...paragraphs, ...paragraphs.flatMap(({ cells }) => cells ?? []), ...[...notes.values()].flat()]) {
    if (para.table === null && para.inlines.some((one) => isRun(one) && (one.isLifted || one.isSmall))) para.inlines = joined(para.inlines.map((one) => (isRun(one) && (one.isLifted || one.isSmall) ? { ...one, isLifted: undefined, isSmall: undefined } : one)));
  }

  const pages = (list: Note[]): number[] => pagesOf(list.flatMap(({ page }) => numberOf(page) ?? []));
  const report: ReportItem[] = [];
  if (pairs.length) report.push({ level: "green", code: "typed-notes-linked", message: `已把 ${pairs.length} 條手打註釋轉成 EPUB 註腳`, pages: pages([...linked]) });
  const drawn = pairs.flatMap(({ mark }) => (mark.shapes ? [mark] : [])).sort((a, b) => a.page - b.page || a.n - b.n);
  if (drawn.length) {
    report.push({
      level: "yellow", code: "typed-notes-drawn", message: `有 ${drawn.length} 個註號在 INDD 是小圖形，已按次序補上號碼並連結，請核對`,
      detail: drawn.map(({ page, n }) => `PDF 第 ${numberOf(page) ?? "?"} 頁：${n}`).join("\n"), pages: pagesOf(drawn.flatMap(({ page }) => numberOf(page) ?? [])),
    });
  }
  const tell = (code: string, list: Note[], where: string): void => {
    if (!list.length) return;
    report.push({
      level: "yellow", code, message: `有 ${list.length} 條手打註釋未能配對唯一的註號，${where}，請核對`,
      detail: list.map(({ page, paragraphs: [first] }) => excerptOn(numberOf(page), first!)).join("\n"), pages: pages(list),
    });
  };
  tell("typed-notes-loose", loose, "已移到該章末尾");
  tell("typed-notes-kept", kept, "已照原樣保留在章末");
  if (unlinked.length) {
    report.push({
      level: "yellow", code: "note-marks-unlinked", message: `正文有 ${unlinked.length} 個像註號的小數字，未能認出所屬的註釋，已照樣縮小，但沒有連結，請核對`,
      detail: [...shownSmall].map((para) => excerptOn(numberOf(para.page), para)).join("\n"), pages: pagesOf(unlinked.flatMap(({ para }) => numberOf(para.page) ?? [])),
    });
  }
  const after = lists.flatMap(({ rest: [first] }) => (first ? [first] : []));
  if (after.length) {
    report.push({
      level: "yellow", code: "typed-notes-after", message: `有 ${after.length} 處章末註釋之後還有文字，未能確定是否屬於最後一條註釋，已留在正文，請核對`,
      detail: after.map((para) => excerptOn(numberOf(para.page), para)).join("\n"), pages: pagesOf(after.flatMap(({ page }) => numberOf(page) ?? [])),
    });
  }
  return { leftOut, report, typedNotes, numbers, titles, bodies };
}
