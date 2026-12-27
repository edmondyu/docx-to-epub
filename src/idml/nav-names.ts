import type { ReportItem } from "../types.js";
import { CONTENTS, DASH, closedUp, isMatter, nameAfterNumber, sortedLetters, withoutMarks } from "./headings.js";
import { append } from "./lists.js";
import { lettersOf } from "./print.js";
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

/** The number at the end of a line, after whatever leads to it; a Roman one only where a wide gap parts it. */
const FOLIO = /[\s.．·…⋯｜|]*(?<!\d)(\d{1,3})\s*$|(?:\s{2,}|[\t\u3000…⋯])\s*([ivxl]{1,7})\s*$/i;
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

const folioKey = (text: string | null | undefined): string | null => (text ? (/^\d+$/.test(text) ? String(Number(text)) : text.toLowerCase()) : null);

/** The entry on a line of the list; `titles` are the letters of those of the book, whose own numbers at their ends are of no page. */
function entryOf(at: number, line: string, titles: ReadonlySet<string>): Entry[] {
  if (/\d\s*$/.test(line) && titles.has(lettersOf(line))) return [{ at, name: line.trim(), folio: null }];
  const [all = "", arabic, roman] = FOLIO.exec(line) ?? [];
  const name = line.slice(0, line.length - all.length).trim();
  return lettersOf(name).length > 1 && !CONTENTS.test(name) ? [{ at, name, folio: folioKey(arabic ?? roman) }] : [];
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
const LATIN_END = /[\p{Script=Latin},.;:!?'’&-]$/u;
const LATIN_START = /^[\p{Script=Latin}&'‘]/u;
/** Without more than one space in a row, a wide one but between words in Latin letters, as print has several to part its columns. */
export const oneGap = (title: string): string => title.replace(/[^\S\n]{2,}|\t|\s*\n\s*/g, (_, at: number) => (LATIN_END.test(title.slice(0, at)) && LATIN_START.test(title.slice(at).trimStart()) ? " " : "\u3000"));
/** A word of two letters set apart, as 自 序. */
const SPREAD = /^(\p{Script=Han})\s+(\p{Script=Han})(?=$|[\s：:])/u;

/** An entry as the contents of an EPUB has it, each gap in it one wide space. */
export function navName(text: string): string {
  const own = oneGap(withoutSigns(withoutMarks(text)).trim().replace(SPREAD, "$1$2").replace(/\s*[︱︳]\s*/g, DASH)).replace(/^[－–—-]\s*/, "").replace(AFTER_PREFACE, "$1\u3000").replace(/\s+[－–-](?=\S)/g, "\u3000");
  const name = nameAfterNumber(own);
  const numbered = name && !/^[／/]/.test(name) && own.endsWith(name) ? own.slice(0, -name.length).replace(/\s+$/, "\u3000") + name : own;
  return closedUp(numbered.replace(/(?<=[\p{Script=Han}》」）】]) (?=\p{Script=Han})/gu, "\u3000")).replace(/(?<=[：，、；！？])\u3000/g, "").replace(/\s+(?=[／/]\S)/g, "");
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

/** What a text says in Han script, as the same name in two languages may have either first. */
const hanOf = (text: string): string => (text.match(/\p{Script=Han}/gu) ?? []).join("");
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
  const lines = [...contents].sort((a, b) => a - b);
  const used = new Set<number>();
  const entries: Entry[] = lines.flatMap((at, i) => {
    if (used.has(at)) return [];
    const { text } = infos[at]!;
    // A title may be set in several paragraphs there, as over two lines.
    const [listed] = entryOf(at, text, keys);
    // A preface with another of the same name right after it is of no one writer.
    const following = lines[i + 1];
    const isShared = following !== undefined && /^\s*[／/]/.test(infos[following]!.text) && !/^\s*[／/]/.test(text);
    const first = listed && isShared ? { ...listed, name: listed.name.split(/\s*[／/]/)[0]! } : listed;
    if (first && !keys.has(lettersOf(first.name))) {
      let [said, folio] = [first.name, first.folio];
      for (const next of lines.slice(i + 1, i + 1 + PIECES)) {
        const [more] = entryOf(next, infos[next]!.text, keys);
        if (folio !== null || !more || ![...keys].some((key) => key.startsWith(lettersOf(said + more.name)) || isLike(key, lettersOf(said + more.name)))) break;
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
    const like = all.filter(({ text }) => isOf(entry.name, text));
    const near = like.filter((title) => isNear(entry, title));
    choices.set(entry, near.length ? near : like);
  }
  const taken = new Map<Title, Entry[]>();
  for (const [entry, own] of choices) for (const title of own) append(taken, title, entry);
  /** Whether a line is what a title says after the words of its entry. */
  const isRestOf = (entry: Entry, title: Title, line: string): boolean => {
    const [listed, own] = [lettersOf(entry.name), lettersOf(title.text)];
    return own.length > listed.length && own.startsWith(listed) && lettersOf(line) === own.slice(listed.length);
  };
  /** Whoever wrote it, where the list has them in a column of their own and the title of the book after it. */
  const besideOf = (entry: Entry, title: Title): string => {
    const beside = lines.find((at) => isRestOf(entry, title, infos[at]!.text));
    return beside === undefined ? "" : `\u3000${navName(infos[beside]!.text)}`;
  };
  /** Where a line of the list is: down its page, and along it. */
  const lineOf = (at: number): { page: number; line: number; along: number } | null => {
    const { place } = paragraphs[at]!;
    if (!place) return null;
    const [x, y] = [print[place.page]!.x[place.at]!, print[place.page]!.y[place.at]!];
    return { page: place.page, line: book.isVertical ? x : y, along: book.isVertical ? y : x };
  };
  const isBeside = (at: number, other: number): boolean => {
    const [one, two] = [lineOf(at), lineOf(other)];
    return one !== null && two !== null && one.page === two.page && Math.abs(one.line - two.line) < SAME_LINE * (paragraphs[other]!.size ?? 0);
  };
  /** The columns of writers, by those whose titles have their names too. */
  const writers = new Set(entries.flatMap((entry) => choices.get(entry)!.flatMap((title) => lines.flatMap((at) => (isRestOf(entry, title, infos[at]!.text) ? [paragraphs[at]!.story] : [])))));
  const writerOf = (entry: Entry): string => {
    if (writers.has(paragraphs[entry.at]!.story)) return "";
    const beside = lines.find((at) => {
      if (!writers.has(paragraphs[at]!.story) || !isBeside(entry.at, at)) return false;
      // The name of a part may be on the line of its first chapter, further from who wrote that.
      const farOf = (one: number): number => Math.abs(lineOf(one)!.along - lineOf(at)!.along);
      return lines.every((one) => one === entry.at || writers.has(paragraphs[one]!.story) || !/\p{L}/u.test(infos[one]!.text) || !isBeside(one, at) || farOf(one) >= farOf(entry.at));
    });
    return beside === undefined ? "" : `\u3000${navName(infos[beside]!.text)}`;
  };
  const left = entries.filter((entry) => {
    const own = choices.get(entry)!;
    const [title] = own;
    if (!title) return true;
    // What only has its spaces elsewhere is as the book has it.
    const isOnly = own.length === 1 && taken.get(title)!.length === 1;
    const writer = isOnly && lettersOf(entry.name) === lettersOf(title.text) ? writerOf(entry) : "";
    if (writer) names.set(title.own[0]!, navName(title.text) + writer);
    else if (isOnly && unspacedOf(entry.name) !== unspacedOf(title.text)) names.set(title.own[0]!, `${navName(entry.name)}${besideOf(entry, title)}`);
    return false;
  });
  /** The one title of an entry whose words are in another order, or written another way. */
  const like = (name: string): Title | undefined => all.find((title) => !taken.has(title) && hanOf(title.text) !== hanOf(name) && isLike(lettersOf(title.text), lettersOf(name)));
  for (const { at, name, folio } of left) {
    const [title, ...others] = folio === null ? [] : all.filter((one) => one.folio === folio);
    const isAlone = title !== undefined && !others.length && !taken.has(title) && left.filter((one) => one.folio === folio).length === 1;
    // Prefaces of one name may be listed under it by their writers alone.
    if (title && !others.length && isPreface(title.text) && taken.get(title)?.every((entry) => entry.folio === null)) names.set(title.own[0]!, `${navName(title.text)}\u3000${navName(name)}`);
    else if (isAlone && isPreface(name) && isPreface(title.text)) names.set(title.own[0]!, navName(name));
    // The number of a part, whoever else wrote the piece before, and the rest of an entry whose title has its name are no titles.
    else if (folio === null && !nameAfterNumber(name) && like(name)) differ.push({ number: pageIn(book, at), said: `「${navName(name)}」，正文是「${like(name)!.text}」` });
    else if (folio === null || nameAfterNumber(name) || PART_NUMBER.test(name) || /^[／/]/.test(name) || (title && taken.has(title))) continue;
    else if (isAlone && sortedLetters(lettersOf(name)) === sortedLetters(lettersOf(title.text)) && hanOf(name) === hanOf(title.text)) continue;
    else if (isAlone) differ.push({ number: pageIn(book, at), said: `「${navName(name)}」，正文是「${title.text}」` });
    else missed.push({ number: pageIn(book, at), said: `「${navName(name)}」` });
  }
  return { names, report: [
    ...told("contents-wording", `印刷目次有 ${differ.length} 項的字眼和正文標題不同，EPUB 目錄用正文的寫法，請核對`, differ),
    ...told("contents-untitled", `印刷目次有 ${missed.length} 項在書內找不到標題，EPUB 目錄沒有這些項目，請核對`, missed),
  ] };
}
