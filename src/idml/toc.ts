import type { ParaInfo } from "../types.js";
import { CONTENTS, LARGER, PAGE_NUMBER, PROSE, TITLE_CHARS, NAMES, isMatter, isNumber as isNumberLine, sayingsOf, sortedLetters, type Level } from "./headings.js";
import { plainDigits } from "../text/letters.js";
import { append } from "./lists.js";
import { lettersOf, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";

/** What a list of contents printed with its page numbers apart says of the book. */
export interface PagedContents {
  /** The paragraphs of the list. */
  paragraphs: Set<number>;
  titles: { own: number[]; level: Level }[];
  /** The entries whose pages do not open with what they say, with the page of the list and those they name. */
  missed: { page: number; targets: number[]; text: string }[];
  /** The names of parts printed again over the pieces after the first, which are no titles there. */
  labels: Set<number>;
  /** The names of authors right under the titles. */
  authors: Set<number>;
  /** Those of a page that looks like such a list, though the pages it names do not open with what it says. */
  unsure: Set<number>;
}

/** So many numbers alone on a page may be a list of contents, and so many when nothing else tells. */
const NUMBERS = 3;
const NUMBERS_ALONE = 6;
/** By a list there may be a remark, and no more text. */
const REMARKS = 1;
/** The share of the numbers whose pages must open with a title of the list. */
const VERIFIED = 0.6;
/** In so many entries, a name under the title is that of its author. */
const SIGNED = 3;
/** A title is among the first few paragraphs of its page, and may be set in as many as this. */
const OPENING = 6;
const PARTS = 2;
/** How far, in its own size, a title may stand from the line of its number. */
const LINE = 1.5;
/** The name of a part stands at most this many pages ahead of its first piece. */
const AHEAD = 4;

/** A title and the number of its page on one line. */
const IN_LINE = /^(\S.*?)[\s.．·…⋯]*(?<!\d)(1[0-7]\d\d|\d{1,3})$/;
const ALONE = new RegExp(`^(?:${PAGE_NUMBER})$`);

/** A title of the list as its page has it, and the lines of the list that say it. */
interface Match {
  /** The number it was found by. */
  number: number;
  title: number[];
  parts: number[];
  page: number;
  /** Whether it is a preface or the like, or the list labels it so. */
  isMatter: boolean;
}

/** Finds a list of contents whose page numbers stand apart from its titles, by looking the titles up on the pages it names. */
export function pagedContents(infos: ParaInfo[], paragraphs: BookPara[], print: PrintedPage[], names: string[], { body, isVertical }: { body: number; isVertical: boolean }): PagedContents {
  const pages = new Map<number, number[]>();
  paragraphs.forEach(({ page }, at) => append(pages, page, at));
  const lettersAt = infos.map(({ text }) => (text.length <= TITLE_CHARS * 2 ? lettersOf(text) : ""));
  const sizeAt = (at: number): number => infos[at]!.fontSizePt ?? 0;
  const across = (at: number): number | null => {
    const { place } = paragraphs[at]!;
    return place && (isVertical ? print[place.page]!.x[place.at]! : print[place.page]!.y[place.at]!);
  };

  const found: { own: number[]; page: number; isMatter: boolean; size: number }[] = [];
  const out: PagedContents = { paragraphs: new Set(), titles: [], missed: [], labels: new Set(), authors: new Set(), unsure: new Set() };
  const used = new Set<number>();
  const listed: number[] = [];
  const isNumber = (at: number): boolean => ALONE.test(infos[at]!.text) && !infos[at]!.inTable;
  const numberAt = (at: number): number => Number(plainDigits(infos[at]!.text));
  /** The pages of a number, which the text may begin again after the front matter. */
  const targetsOf = (named: number): number[] => names.flatMap((name, target) => (/^\d+$/.test(name) && Number(name) === named ? [target] : []));
  /** What some lines of the list may say of a title, each by its letters. */
  const sayings = (parts: number[], text: string): { parts: number[]; letters: string }[] => [...new Set(sayingsOf(text).map(lettersOf))].filter(Boolean).map((letters) => ({ parts, letters }));
  /** What the pages open with of the titles beside the numbers on a page, or on one line with them. */
  const matchesOf = (page: number, texts: number[], numbers: { at: number; n: number; title?: string }[]): Match[] => {
    const matches = numbers.flatMap(({ at: number, n: named, title: inLine }) => {
      const targets = targetsOf(named).filter((target) => target !== page);
      const line = across(number);
      const isNear = (at: number): boolean => line === null || across(at) === null || Math.abs(across(at)! - line) <= LINE * sizeAt(at);
      const near = inLine ? [number] : texts.filter(isNear);
      const said = inLine ? sayings([number], inLine) : near.flatMap((at) => {
        const both = [at - 1, at + 1].filter((one) => texts.includes(one) && paragraphs[one]!.story === paragraphs[at]!.story && sizeAt(one) === sizeAt(at)).map((one) => [one, at].sort((a, b) => a - b));
        return [[at], ...both].flatMap((parts) => (parts.every((one) => lettersAt[one]) ? sayings(parts, parts.map((one) => infos[one]!.text).join(" ")) : []));
      });
      const openings = targets.map((target) => ({ target, opening: (pages.get(target) ?? []).filter((at) => infos[at]!.text && !infos[at]!.inTable).slice(0, OPENING) }));
      const options = openings.flatMap(({ target, opening }) => opening.flatMap((_, i) =>
        Array.from({ length: PARTS }, (_, n) => opening.slice(i, i + n + 1)).filter((title, n) => title.length === n + 1 && title.every((at) => lettersAt[at]) && !(n && isMatter(infos[title[0]!]!))).flatMap((title) => {
          const letters = title.map((at) => lettersAt[at]).join("");
          const same = said.find((one) => {
            // What follows is within the paragraph that the title ends in.
            const isWithin = letters.length - one.letters.length < lettersAt[title.at(-1)!]!.length;
            const rest = isWithin && letters.startsWith(one.letters) ? letters.slice(one.letters.length) : null;
            // The page may name the author after the title, and the list say the title in another language too.
            return (one.letters.length === letters.length && sortedLetters(one.letters) === sortedLetters(letters)) || (rest && texts.some((at) => lettersAt[at] === rest)) || (title.length === 1 && isMatter(infos[title[0]!]!) && one.letters.startsWith(letters) && /^[a-z]+$/i.test(one.letters.slice(letters.length)));
          });
          return same ? [{ target, title, parts: same.parts, size: Math.max(...title.map(sizeAt)), length: letters.length }] : [];
        }),
      ));
      const [best] = options.sort((a, b) => b.size - a.size || b.length - a.length);
      return best ? [{ number, title: best.title, parts: best.parts, page: best.target, isMatter: [best.title[0]!, ...(line === null ? [] : near)].some((at) => isMatter(infos[at]!)) }] : [];
    });
    // A piece may be called by a year, as 一九八四.
    const isChapterNumber = (text: string): boolean => isNumberLine(text) && !/^\s*[〇零一二三四五六七八九]{4}\s*$/.test(text);
    /** Whether the second line of a title is but a name, set otherwise than the first. */
    const isSigned = ({ title: [first, second] }: Match): boolean => second !== undefined && NAMES.test(infos[second]!.text.trim()) && !isMatter(infos[first!]!) && !isChapterNumber(infos[first!]!.text) && sizeAt(second) <= sizeAt(first!) && (infos[first!]!.styleName !== infos[second]!.styleName || sizeAt(first!) !== sizeAt(second));
    if (matches.filter(isSigned).length < SIGNED) return matches;
    return matches.map((one) => {
      if (!isSigned(one)) return one;
      out.authors.add(one.title[1]!);
      return { ...one, title: one.title.slice(0, 1) };
    });
  };
  /** Takes a page of the list, up to where a text of the book begins under it. */
  const take = (own: number[], matches: Match[], numbers: { at: number; n: number; title?: string }[]): void => {
    const known = new Set(matches.map(({ number }) => number));
    /** Whether a number is of the chapters, which are counted from one in a column of their own beside that of the pages. */
    const isCounter = (at: number): boolean => {
      const { story } = paragraphs[at]!;
      const column = numbers.filter((one) => !one.title && paragraphs[one.at]!.story === story);
      return column.length >= NUMBERS && column.every(({ n }, i) => n === i + 1) && [...known].some((one) => paragraphs[one]!.story !== story);
    };
    for (const { at, n, title } of numbers) if (!known.has(at) && !isCounter(at)) out.missed.push({ page: paragraphs[at]!.page, targets: targetsOf(n), text: title ? `${title} ${n}` : String(n) });
    for (const { title, parts, page: target, isMatter: isApart } of matches) {
      found.push({ own: title, page: target, isMatter: isApart, size: Math.max(...parts.map(sizeAt)) });
      for (const at of parts) used.add(at);
    }
    const end = own.map((at) => used.has(at) || isNumber(at)).lastIndexOf(true) + 1;
    const list = own.slice(end).some((at) => infos[at]!.text.length > TITLE_CHARS) ? own.slice(0, end) : own;
    listed.push(...list.filter((at) => !isNumber(at) && lettersAt[at]));
    // A title may ask or call out, which no remark under a list does.
    for (const at of list) if (infos[at]!.text.length <= TITLE_CHARS && !/。\s*$/.test(infos[at]!.text)) out.paragraphs.add(at);
  };

  const proved: number[] = [];
  for (const [page, own] of pages) {
    const numbers = own.filter(isNumber);
    if (new Set(numbers.map(numberAt)).size < NUMBERS) continue;
    const texts = own.filter((at) => !isNumber(at) && lettersAt[at]);
    const apart = numbers.map((at) => ({ at, n: numberAt(at) }));
    const matches = matchesOf(page, texts, apart);
    if (matches.length < NUMBERS || matches.length < numbers.length * VERIFIED) {
      // Labels on a map are many short lines with numbers too, but over text.
      const isList = numbers.length >= NUMBERS_ALONE && texts.length >= numbers.length && own.filter((at) => !isNumber(at) && (infos[at]!.text.length > TITLE_CHARS || PROSE.test(infos[at]!.text))).length <= REMARKS;
      if (isList) for (const at of own) out.unsure.add(at);
      continue;
    }
    take(own, matches, apart);
    proved.push(page);
  }
  // The list may go on over the pages beside, with too few numbers to tell by themselves.
  for (const [from, step] of proved.flatMap((page) => [[page, 1], [page, -1]] as const)) {
    for (let page = from + step; pages.has(page) && !proved.includes(page); page += step) {
      const own = pages.get(page)!;
      const numbers = own.flatMap((at) => {
        if (isNumber(at)) return [{ at, n: numberAt(at) }];
        const [, title, n] = (!infos[at]!.inTable && lettersAt[at] && IN_LINE.exec(plainDigits(infos[at]!.text))) || [];
        return title ? [{ at, n: Number(n), title }] : [];
      });
      const matches = matchesOf(page, own.filter((at) => !isNumber(at) && lettersAt[at]), numbers);
      const lines = own.filter((at) => infos[at]!.text);
      // The title of the list may have a page to itself.
      if (lines.length && lines.every((at) => CONTENTS.test(infos[at]!.text))) for (const at of lines) out.paragraphs.add(at);
      if (!matches.length || matches.length < numbers.length * VERIFIED) break;
      take(own, matches, numbers);
      proved.push(page);
      for (const at of own) out.unsure.delete(at);
    }
  }
  if (!found.length) return out;

  // The names of parts have no number, and stand on a page of their own ahead of the first piece.
  const heads = listed.filter((at) => !used.has(at) && lettersAt[at]!.length > 1);
  const pieces = [...new Map(found.map((one) => [one.own[0]!, one])).values()].sort((a, b) => a.own[0]! - b.own[0]!);
  // Or no page at all, and are printed small over the title of each piece.
  const labelOf = ({ own: [first] }: { own: number[] }): { at: number; head: number } | null => {
    const { page } = paragraphs[first!]!;
    const over = (pages.get(page) ?? []).filter((at) => at < first! && infos[at]!.text && !infos[at]!.inTable);
    const head = over.length === 1 ? heads.find((one) => lettersAt[one] === lettersAt[over[0]!]) : undefined;
    return head === undefined ? null : { at: over[0]!, head };
  };
  let last = "";
  const parts = pieces.flatMap((piece, i): { at: number; head: number }[] => {
    const { page } = piece;
    const from = Math.max(page - AHEAD, (pieces[i - 1]?.page ?? -1) + 1);
    const ahead = heads.flatMap((head) =>
      Array.from({ length: Math.max(page - from, 0) }, (_, n) => pages.get(from + n) ?? []).flat()
        .filter((at) => lettersAt[at] === lettersAt[head] && !out.paragraphs.has(at) && sizeAt(at) >= body * LARGER)
        .map((at) => ({ at, head })),
    );
    const [best = labelOf(piece)] = ahead.sort((a, b) => sizeAt(b.head) - sizeAt(a.head) || sizeAt(b.at) - sizeAt(a.at));
    // Each piece of a part may be labelled with its name.
    const isNew = best !== null && lettersAt[best.head] !== last;
    if (best && !isNew) out.labels.add(best.at);
    if (best) last = lettersAt[best.head]!;
    return isNew ? [best] : [];
  });
  const under = parts.map(({ at }, i) => pieces.filter((one) => (!one.isMatter || labelOf(one)) && one.own[0]! > at && one.own[0]! < (parts[i + 1]?.at ?? Infinity)));
  // A part of one piece may be only what that is called by, unless the list sets it larger.
  const isLarger = parts.length > 0 && parts.every(({ head }) => sizeAt(head) > Math.max(...pieces.map(({ size }) => size)));
  const lower = new Set(isLarger || under.some((own) => own.length > 1) ? under.flat() : []);
  // One without a page is a title only over what is under it.
  const named = parts.filter(({ at }, i) => sizeAt(at) >= body * LARGER || under[i]!.some((one) => lower.has(one)));
  out.titles = [...named.map(({ at }) => ({ own: [at], level: 1 as Level })), ...pieces.map((one) => ({ own: one.own, level: (lower.has(one) ? 2 : 1) as Level }))].sort((a, b) => a.own[0]! - b.own[0]!);
  return out;
}
