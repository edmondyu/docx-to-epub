import type { ReportItem } from "../types.js";
import { CONTENTS, DASH, PAGE_NUMBER, SPREAD, closedUp, isLatinGap, isMatter, isNamedBeside, nameAfterNumber, numberApart, withoutMarks, withSecondLine, signedEntry } from "./headings.js";
import { plainDigits } from "../text/letters.js";
import { append } from "./lists.js";
import { hanOf, lettersOf } from "./print.js";
import type { IdmlBook } from "./read.js";
import { withoutSigns } from "./signs.js";
import { pageIn, told } from "./structure.js";
import { folioOf } from "./types.js";

/** An entry of the printed contents, with the number of its page where it has one. */
interface Entry {
  /** The paragraph of the list. */
  at: number;
  name: string;
  folio: string | null;
}
/** A title of the book by its paragraphs, with the number of its page. */
interface Title {
  own: number[];
  text: string;
  folio: string | null;
}

/** The number at the end of a line, after whatever leads to it; a Roman one only where a wide gap parts it, or in small letters after Chinese ones. */
const FOLIO = new RegExp(String.raw`[\s.．·…⋯｜|]*(?:(?<=[\s.．…⋯])[pP]{1,2}\.\s*)?(?<![\d０-９])(${PAGE_NUMBER})\s*$|(?:(?:\s{2,}|[\t\u3000…⋯])\s*([ivxlIVXL]{1,7})|(?<=[\p{Script=Han}）)」』》〉？！])\s([ivxl]{1,7}))\s*$`, "u");
/** A name after a title, as of whoever wrote it, begins with one of these. */
const APART = /^[\s／/・·◎|｜:：—－-]/;
/** A preface by the name of who wrote it, as 林序. */
const PREFACE = /^\p{Script=Han}{1,3}序$/u;
/** What stands before the number of a part, which reads as that of a page. */
const PART_NUMBER = /^(?:chapter|part|section|vol(?:ume)?|book)$/i;
/** A title is set in no more paragraphs than this and one. */
const PIECES = 2;
/** The most letters such a name has. */
const NAME = 14;

const folioKey = (text: string | null | undefined): string | null => {
  const own = plainDigits(text ?? "");
  return own ? (/^\d+$/.test(own) ? String(Number(own)) : own.toLowerCase()) : null;
};

/** The entry on a line of the list; `titles` are the letters of those of the book, whose own numbers at their ends are of no page. */
function entryOf(at: number, line: string, titles: ReadonlySet<string>): Entry[] {
  if (/[\d０-９ivxlIVXL]\s*$/.test(line) && titles.has(lettersOf(line))) return [{ at, name: line.trim(), folio: null }];
  const [all = "", arabic, ...roman] = FOLIO.exec(line) ?? [];
  const name = line.slice(0, line.length - all.length).replace(/[\s／/]+$/, "").trim();
  return lettersOf(name).length > 1 && !CONTENTS.test(name) ? [{ at, name, folio: folioKey(arabic ?? roman.find(Boolean)) }] : [];
}

/** Its words without the number it opens with. */
const coreOf = (text: string): string => lettersOf(nameAfterNumber(text) || text);

/** What a text says after so many of its letters and what closes them. */
function after(text: string, count: number): string {
  let letters = 0;
  let at = 0;
  for (const one of text) {
    if (letters >= count) break;
    letters += lettersOf(one).length;
    at += one.length;
  }
  return text.slice(at).replace(/^[」』》〉）)】？！?!。]+/, "");
}

/** Whether an entry is of a title: the same but for a number, or with whoever wrote it after it, or with less than the book says there. */
function isOf(entry: string, title: string): boolean {
  const [listed, own] = [coreOf(entry), coreOf(title)];
  if (!own || !listed) return false;
  if (listed === own || lettersOf(entry) === lettersOf(title)) return true;
  const name = nameAfterNumber(entry) || entry;
  if (listed.startsWith(own)) return listed.length - own.length <= NAME && APART.test(after(name, own.length));
  const said = nameAfterNumber(title) || title;
  return listed.length > 1 && own.startsWith(listed) && /^[\s／/・·◎|｜:：—－\-（(]/.test(after(said, listed.length));
}

/** A dash between what a preface is called and its own name. */
const AFTER_PREFACE = /^([推薦荐代自總总]{0,3}序[一二三四五六七八九十]?|前言|[後后][記记])\s*[－–-]\s*(?=\S)/;
/** Without more than one space in a row, a wide one but between words in Latin letters, as print has several to part its columns. */
export const oneGap = (title: string): string => title.replace(/[^\S\n]{2,}|\t|\s*\n\s*/g, (_, at: number) => (isLatinGap(title.slice(0, at), title.slice(at).trimStart()) ? " " : "\u3000"));
/** An entry as the contents of an EPUB has it, each gap in it one wide space. */
export function navName(text: string): string {
  const own = oneGap(withoutSigns(withoutMarks(text)).trim().replace(SPREAD, "$1$2").replace(/\s*[︱︳]\s*/g, DASH)).replace(/^[－–—-]\s*/, "").replace(AFTER_PREFACE, "$1\u3000").replace(/\s+[－–-](?=\S)/g, "\u3000");
  const name = nameAfterNumber(own);
  const numbered = name && !/^[／/]/.test(name) && own.endsWith(name) ? own.slice(0, -name.length).replace(/\s+$/, "\u3000") + name : own;
  return numberApart(closedUp(numbered.replace(/(?<=[\p{Script=Han}》」）】]) (?=\p{Script=Han})/gu, "\u3000")).replace(/(?<=[：，、；！？])\u3000/g, "").replace(/\s+(?=[／/]\S)/g, ""));
}

/** Names of so many letters or more may be told to be the same by how many of them they share. */
const LIKE = { letters: 4, share: 0.9 };
/** Whether two names have nearly the same letters, in any order. */
function isLike(one: string, other: string): boolean {
  if (Math.min(one.length, other.length) < LIKE.letters) return false;
  const rest = [...one];
  const shared = [...other].filter((letter) => {
    const at = rest.indexOf(letter);
    if (at >= 0) rest.splice(at, 1);
    return at >= 0;
  });
  return shared.length >= LIKE.share * Math.max(one.length, other.length);
}
/** Lines this near, in letters, are beside each other. */
const SAME_LINE = 0.7;
/** So near are both lines of a title to what is beside the middle of it. */
const NEAR_LINE = 1.1;

/** What a text says in other scripts than Han. */
const withoutHan = (text: string): string => lettersOf(text).replace(/\p{Script=Han}/gu, "");
/** What a text says but for its spaces. */
const unspacedOf = (text: string): string => text.replace(/\s/g, "");
/** What a preface is called, before whoever wrote it. */
const isPreface = (text: string): boolean => PREFACE.test(text.trim()) || isMatter({ text: text.trim().split(/[・·／/｜|\s]/)[0]! });

/**
 * Names the titles of the book as its printed contents do, each entry with one title and each title with one entry:
 * by their words, and else by a page that has no other title, where both are prefaces.
 * Tells of the entries without a number that the book calls otherwise or does not have, as those with one are told of by themselves.
 */
export function navNames(book: IdmlBook, titles: { own: number[]; text: string }[]): { names: Map<number, string>; report: ReportItem[] } {
  const { infos, contents, layout, paragraphs, print } = book;
  const all: Title[] = titles.map((one) => ({ ...one, folio: folioKey(folioOf(layout.pages[paragraphs[one.own[0]!]!.page]!)) }));
  /** What the contents call a title, by its first paragraph. */
  const names = new Map<number, string>();
  const differ: Parameters<typeof told>[2] = [];
  const missed: Parameters<typeof told>[2] = [];
  const keys = new Set(all.map(({ text }) => lettersOf(text)));
  const isBegun = (letters: string): boolean => [...keys].some((key) => key.startsWith(letters) || isLike(key, letters));
  const lines = [...contents].sort((a, b) => a - b);
  const used = new Set<number>();
  const entries: Entry[] = lines.flatMap((at, i) => {
    if (used.has(at)) return [];
    let { text } = infos[at]!;
    // It may go on under the number of its page, on a line of the paragraph or in the next one.
    const [head = "", ...rest] = text.split("\n");
    const next = rest.length ? undefined : lines[i + 1];
    const whole = rest.length > 1 ? null : withSecondLine(head, rest[0] ?? (next === undefined ? "" : infos[next]!.text), (one, more) => keys.has(one + more));
    if (whole) {
      text = whole;
      if (next !== undefined) used.add(next);
    }
    // A title may be set in several paragraphs there, as over two lines.
    const [listed] = entryOf(at, text, keys);
    // A preface with another of the same name right after it is of no one writer, where the book has one title for both.
    const following = lines[i + 1];
    const called = listed?.name.split(/\s*[／/]/)[0] ?? "";
    const isShared = following !== undefined && /^\s*[／/]/.test(infos[following]!.text) && isPreface(called) && all.filter((title) => isOf(called, title.text)).length === 1;
    const first = listed && isShared ? { ...listed, name: called } : listed;
    if (first && !keys.has(lettersOf(first.name))) {
      let [said, folio] = [first.name, first.folio];
      for (const next of lines.slice(i + 1, i + 1 + PIECES)) {
        const [more] = entryOf(next, infos[next]!.text, keys);
        if (folio !== null || !more || !isBegun(lettersOf(said + more.name))) break;
        used.add(next);
        [said, folio] = [`${said}\n${more.name}`, more.folio];
      }
      if (said !== first.name) return [{ at, name: said, folio }];
    }
    // The name of a part may stand before its first chapter.
    if (first) {
      const part = all.find(({ text: own }) => first.name.startsWith(`${own.trim()} `) && keys.has(lettersOf(after(first.name, lettersOf(own).length))));
      if (part) return [{ at, name: part.text, folio: null }, { at, name: after(first.name, lettersOf(part.text).length).trim(), folio: first.folio }];
    }
    // Two entries may stand in one paragraph, each on its line.
    const own = text.split("\n").flatMap((line) => entryOf(at, line, keys));
    return own.length > 1 && own.every(({ name }) => all.some((title) => isOf(name, title.text))) ? own : first ? [first] : [];
  });
  const isNear = (entry: Entry, title: Title): boolean => entry.folio !== null && entry.folio === title.folio;
  const choices = new Map<Entry, Title[]>();
  for (const entry of entries) {
    const whole = all.filter(({ text }) => isOf(entry.name, text));
    // The book may say more of a title that the list has with whoever wrote it.
    const signed = whole.length ? null : signedEntry(entry.name);
    const like = signed ? all.filter((title) => isOf(signed.title, title.text) && (isNear(entry, title) || isNamedBeside(book, title.own, signed.author))) : whole;
    const near = like.filter((title) => isNear(entry, title));
    choices.set(entry, near.length ? near : like);
  }
  const taken = new Map<Title, Entry[]>();
  for (const [entry, own] of choices) for (const title of own) append(taken, title, entry);
  /** The first line of the list with each of its texts, by its letters. */
  const byLetters = new Map([...lines].reverse().map((at) => [lettersOf(infos[at]!.text), at]));
  /** The line that says the rest of a title, after the words of its entry. */
  const restOf = (entry: Entry, title: Title): number | undefined => {
    const [listed, own] = [lettersOf(entry.name), lettersOf(title.text)];
    return own.length > listed.length && own.startsWith(listed) ? byLetters.get(own.slice(listed.length)) : undefined;
  };
  /** Whoever wrote a piece, after its name. */
  const afterGap = (at: number | undefined): string => (at === undefined ? "" : `\u3000${navName(infos[at]!.text)}`);
  /** Where a line of the list is: down its page, and along it. */
  const lineOf = (at: number): { page: number; line: number; along: number } | null => {
    const { place } = paragraphs[at]!;
    if (!place) return null;
    const [x, y] = [print[place.page]!.x[place.at]!, print[place.page]!.y[place.at]!];
    return { page: place.page, line: book.isVertical ? x : y, along: book.isVertical ? y : x };
  };
  const isBeside = (at: number, other: number, within = SAME_LINE): boolean => {
    const [one, two] = [lineOf(at), lineOf(other)];
    return one !== null && two !== null && one.page === two.page && Math.abs(one.line - two.line) < within * (paragraphs[other]!.size ?? 0);
  };
  /** The columns of writers, by those whose titles have their names too. */
  const columns = new Set(entries.flatMap((entry) => choices.get(entry)!.flatMap((title) => {
    const at = restOf(entry, title);
    return at === undefined ? [] : [paragraphs[at]!.story];
  })));
  const isWriter = (at: number): boolean => columns.has(paragraphs[at]!.story);
  const written = lines.filter((at) => !isWriter(at) && /\p{L}/u.test(infos[at]!.text));
  /** The writer after an entry on its line, with no other entry between them, as where a part is on the line of its first chapter. */
  const writerOf = (entry: Entry): number | undefined => (isWriter(entry.at) ? undefined : lines.find((at) => {
    if (!isWriter(at) || !/\p{L}/u.test(infos[at]!.text) || !isBeside(entry.at, at)) return false;
    const [from, to] = [lineOf(entry.at)!.along, lineOf(at)!.along];
    return from < to && !written.some((one) => isBeside(one, at, NEAR_LINE) && lineOf(one)!.along > from && lineOf(one)!.along < to);
  }));
  const left = entries.filter((entry) => {
    const own = choices.get(entry)!;
    const [title] = own;
    if (!title) return true;
    // What only has its spaces elsewhere is as the book has it.
    const isOnly = own.length === 1 && taken.get(title)!.length === 1;
    const writer = isOnly && lettersOf(entry.name) === lettersOf(title.text) ? writerOf(entry) : undefined;
    if (writer !== undefined) names.set(title.own[0]!, navName(title.text) + afterGap(writer));
    else if (isOnly && unspacedOf(entry.name) !== unspacedOf(title.text)) names.set(title.own[0]!, `${navName(entry.name)}${afterGap(restOf(entry, title))}`);
    return false;
  });
  /** The title of an entry whose words are in another order, or written another way. */
  const alikeTo = (name: string): Title | undefined => {
    const [han, letters] = [hanOf(name), lettersOf(name)];
    return all.find((title) => !taken.has(title) && hanOf(title.text) !== han && isLike(lettersOf(title.text), letters));
  };
  for (const { at, name, folio } of left) {
    const [title, ...others] = folio === null ? [] : all.filter((one) => one.folio === folio);
    const isAlone = title !== undefined && !others.length && !taken.has(title) && left.filter((one) => one.folio === folio).length === 1;
    const alike = folio === null && !nameAfterNumber(name) ? alikeTo(name) : undefined;
    const tellOf = (one: Title): void => void differ.push({ number: pageIn(book, at), said: `「${navName(name)}」，正文是「${one.text}」` });
    // Prefaces of one name may be listed under it by their writers alone.
    if (title && !others.length && isPreface(title.text) && taken.get(title)?.every((entry) => entry.folio === null)) names.set(title.own[0]!, `${navName(title.text)}\u3000${navName(name)}`);
    else if (isAlone && /^[／/]/.test(name) && isPreface(title.text)) names.set(title.own[0]!, navName(title.text) + navName(name));
    else if (isAlone && isPreface(name) && isPreface(title.text)) names.set(title.own[0]!, navName(name));
    // The number of a part, whoever else wrote the piece before, and the rest of an entry whose title has its name are no titles.
    else if (alike) tellOf(alike);
    else if (folio === null || nameAfterNumber(name) || PART_NUMBER.test(name) || /^[／/]/.test(name) || (title && taken.has(title))) continue;
    else if (isAlone && hanOf(name) === hanOf(title.text) && withoutHan(name) === withoutHan(title.text)) continue;
    else if (isAlone) tellOf(title);
    else missed.push({ number: pageIn(book, at), said: `「${navName(name)}」` });
  }
  for (const { own: [first], text } of all) {
    if (!names.has(first!) && numberApart(text) !== text) names.set(first!, numberApart(text));
  }
  return { names, report: [
    ...told("contents-wording", `印刷目次有 ${differ.length} 項的字眼和正文標題不同，EPUB 目錄用正文的寫法，請核對`, differ),
    ...told("contents-untitled", `印刷目次有 ${missed.length} 項在書內找不到標題，EPUB 目錄沒有這些項目，請核對`, missed),
  ] };
}
