import { opensPart } from "../rules/unnumbered-headings.js";
import { chapterNumber, isNumberedTitle, parseChineseNumber, type ChapterNumber } from "../rules/chapter-numbers.js";
import type { ParaInfo, StructureLabel } from "../types.js";
import { append, longestChain, mainOf } from "./lists.js";
import { lettersOf } from "./print.js";
import { withoutSigns } from "./signs.js";
import { plainDigits } from "../text/letters.js";
import type { PagedContents } from "./toc.js";

export type Level = 1 | 2 | 3 | 4;

/** A label for a title of a book from InDesign, which may be a level deeper than those of Word. */
export interface IdmlLabel {
  index: number;
  role: StructureLabel["role"] | "h4";
}

export interface Titles {
  /** The paragraphs of the printed list of contents. */
  contents: Set<number>;
  /** Titles set in two paragraphs, such as a chapter's number and its name: the first to the second. */
  joined: Map<number, number>;
  /** What stands before those of the second paragraphs that the printed contents tells it of: a dash before a subtitle, and nothing before what only goes on with a line that print broke for want of room. */
  gaps: Map<number, "" | typeof DASH>;
  /** The titles that nothing tells but how they are set, each with the highest level it may have. */
  loose: Map<number, Level>;
  /** The deepest level that the printed contents goes to, null where none was read. */
  contentsLevel: Level | null;
  /** The titles that the printed contents has. */
  listed: ReadonlySet<number>;
  /** The titles that the book has in another place among the others than the page numbers of the printed contents do. */
  moved: number[];
}

/** The levels of the paragraphs of a book, 0 for text, as whoever settles the titles has them; one set in two is one to them. */
export function levelsOf({ infos, joined }: { infos: ParaInfo[]; joined: ReadonlyMap<number, number> }, labels: IdmlLabel[]): (Level | 0)[] {
  const levels = infos.map(({ headingLevel }) => headingLevel);
  for (const { index, role } of labels) if (index in levels) levels[index] = role === "body" ? 0 : (Number(role[1]) as Level);
  // Those joined by hand may come in any order.
  const seconds = new Set(joined.values());
  for (const first of joined.keys()) if (!seconds.has(first)) for (const at of chainFrom(joined, first)) levels[at] = levels[first]!;
  return levels;
}

/** A line this long is no title. */
export const TITLE_CHARS = 45;
export const LARGER = 1.15;
const SENTENCE = /(?:[。，、；：！？,;:…⋯]|\.{2,})$/;
export const CONTENTS = /^(?:目\s*[錄録录次]|contents)$/i;
/** The pages a printed list of contents may run over. */
const CONTENTS_PAGES = 8;
export const PROSE = /[。！？]\s*$/;
/** A title with the number of its page. */
const ENTRY = /[^\d\s].*\d\s*$/;
/** An entry with dots that lead to the number of its page. */
const LED = /\S\s*(?:[…⋯]{2,}|[.．·]{4,})\s*\d{1,4}\s*$/;
const LEADERS = 3;
/** An entry with a number before it. */
const LEADING = /^\s*\d{1,3}\s+\S/;
/** What a style's name says of its level, as in H1 or Heading 2. */
const NAMED = /(?:^|[^a-z])h(?:eading)?\s*-?\s*([1-3])(?!\d)|標題\s*([1-3])/i;
const namedLevel = (styleName: string): Level | null => {
  const found = NAMED.exec(styleName);
  return found && (Number(found[1] ?? found[2]) as Level);
};
/** The name of a style for small titles within a piece. */
const SUBHEAD = /小[標标](?!楷)/;
export const isTitleStyle = (styleName: string): boolean => namedLevel(styleName) !== null || SUBHEAD.test(styleName);
/** The name of a part that a preface may have, as 序章. */
const PART = /[章部卷篇幕]\s*$/;
/** The number of a part, on a line of its own over its name. */
const ROMAN = /^[ivxlc]+$/i;
/** A section numbered under its chapter, as 1.2 or 1.2.3. */
export const SECTION = /^\s*\d{1,3}\s*[.．]\s*\d{1,3}(\s*[.．]\s*\d{1,3})?(?!\d)/;
/** How far below a chapter's number its name may stand, with a picture or an epigraph between. */
export const NUMBER_REACH = 4;
/** The name of a part is in at most this many paragraphs, with the signs between them. */
const PIECES = 6;
/** A line that is a date alone, as 二〇二二年四月 or 27.4.2022. */
export const DATE = /^\s*(?:[\d〇零○一二三四五六七八九十]{2,4}\s*年(?:\s*[\d〇零一二三四五六七八九十]{1,3}\s*月(?:\s*[\d〇零一二三四五六七八九十]{1,3}\s*[日號])?)?|\d{1,4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,4})\s*$/;
/** A title with its number is on so many lines at most, for it to be told from its author. */
const TITLE_LINES = 3;
/** Lines that look alike must be this many to be taken for titles by their looks. */
const ALIKE = 3;
const BRACKETS = /^[\s〈《【「『（(\\/|｜]+|[\s〉》】」』）)\\/|｜]+$/g;

export const isNumber = (text: string): boolean => numberOf(text) !== null;

/** The number of a line that is a number alone, as 第三章, 十四 or \一\. */
function numberOf(text: string): number | null {
  const bare = plainDigits(text).replace(/\s/g, "").replace(BRACKETS, "");
  const found = /^第?([\d〇零一二三四五六七八九十百]{1,5})[章課回部篇卷節話幕]?$/.exec(bare)?.[1];
  return found ? parseChineseNumber(found) : null;
}

/** The counter and number a title opens with, as 第三章, 三、山谷, ～三～ or Chapter 3; no counter is "". */
function openingNumber(text: string): ChapterNumber | null {
  const line = plainDigits(withoutMarks(text)).trim().replace(BRACKETS, "");
  // Print may set the characters of a number apart, as 十 一.
  const [, alone, counter = ""] = /^第?([\d〇零一二三四五六七八九十百]{1,5})([章課回部篇卷節話幕集]?)$/.exec(line.replace(/\s/g, "")) ?? [];
  const lone = alone ? parseChineseNumber(alone) : null;
  if (lone !== null) return { unit: counter, n: lone };
  const [, english] = /^chapter\s+(\d{1,3})(?!\d)/i.exec(line) ?? [];
  if (english) return { unit: "章", n: Number(english) };
  const [, own, unit = ""] = /^第?\s*([\d〇零一二三四五六七八九十百]{1,5})\s*([章課回部篇卷節話幕集]?)(?=$|[\s、.．:：])(?![.．]\d)/.exec(line) ?? [];
  const n = own ? parseChineseNumber(own) : null;
  return n === null ? chapterNumber(line) : { unit, n };
}

/** What counts chapters, but for words that only begin as these do, as 第一課堂. */
const COUNTER = "(?:章|課(?!堂|題|程|本)|回(?!合|應|憶|家)|話(?!題)|幕(?!間|後))";
const AFTER_NUMBER = new RegExp(String.raw`^\s*(?:第\s*)?[\d０-９〇零一二三四五六七八九十百]{1,5}\s*(?:${COUNTER}|(?=[\s、.．:：]))[\s、.．:：]*(\S.*)$`);
/** What counts parts and sections, but for words that only begin as these do, as 第一部分 and 第一節課. */
const PART_COUNTER = "(?:部(?!分|隊|落|門|曲|電影|小說|作品)|篇(?!章|幅|文|小說)|卷(?!軸|宗)|節(?!課|目|日|奏|氣|慶|拍|車))";
/** The number of a chapter that its name follows with nothing between them, as 第一章山谷. */
const CLOSE_NUMBER = new RegExp(String.raw`^(\s*第\s*[\d０-９〇零一二三四五六七八九十百]{1,5}\s*(?:${COUNTER}|${PART_COUNTER}))(?=[\p{L}\p{N}「『《〈“])`, "u");
/** A title with a wide space between its number and its name. */
export const numberApart = (title: string): string => title.replace(CLOSE_NUMBER, "$1\u3000");

/** What follows the number that a line opens with, as 山谷 in 第三章 山谷 or 3 山谷, "" where it has none or is no more than that; a section under a chapter, as 1.2, has none, nor a part. */
export function nameAfterNumber(text: string): string {
  const [, rest] = AFTER_NUMBER.exec(withoutMarks(text)) ?? [];
  return rest !== undefined && openingNumber(text) !== null ? rest : "";
}

/** Whether a title is the one after a number alone, and not its name, which may well begin with a number, as 30 歲那年. */
export function isNextTitle(number: string, title: string): boolean {
  const next = openingNumber(title);
  // Under the number of a part, whatever has a number is a chapter of it.
  return isNumberedTitle(title) || (next !== null && (next.n === (numberOf(number) ?? NaN) + 1 || HOLDS_CHAPTERS.has(openingNumber(number)?.unit ?? "")));
}

/** Counters of what holds chapters, which may have been missed. */
const HOLDS_CHAPTERS = new Set(["部", "卷", "篇", "集"]);

/** Counters of chapters, by which a book numbered without one may still name its next. */
const CHAPTERS = new Set(["章", "回", "話", "課", "幕"]);

/** Whether the highest titles found are chapters numbered from one on with none missing, and no other line has the number that would come next. */
export function hasChapterSequence(infos: Pick<ParaInfo, "text" | "headingLevel" | "pageBreakBefore">[]): boolean {
  const titles = infos.filter(({ headingLevel }) => headingLevel);
  const top = Math.min(...titles.map(({ headingLevel }) => headingLevel));
  const numbers = titles.filter(({ headingLevel }) => headingLevel === top).flatMap(({ text }) => openingNumber(text) ?? []);
  if (numbers.length < ALIKE) return false;
  const { unit } = numbers[0]!;
  if (HOLDS_CHAPTERS.has(unit) || !numbers.every((one, i) => one.unit === unit && one.n === i + 1)) return false;
  return !infos.some(({ text, headingLevel, pageBreakBefore }) => {
    if (headingLevel || (text.length > TITLE_CHARS && !isNumberedTitle(text)) || /[。．.]\s*$/.test(text)) return false;
    const next = openingNumber(text);
    if (next?.n !== numbers.length + 1 || (next.unit !== unit && (unit || !CHAPTERS.has(next.unit)))) return false;
    // Within a page, a number without a counter may be of a list, and 第四回見面 of the text.
    return pageBreakBefore || (next.unit !== "" && isNumberedTitle(text));
  });
}

const ownLetters = (text: string): string => lettersOf(text.replace(/^\s*[\d０-９]{1,3}\s+/, ""));
export const sortedLetters = (letters: string): string => [...letters].sort().join("");
/** The letters of a title in a fixed order, as the contents may say 丹麥 Denmark where the page has Denmark 丹麥. */
const keyOf = (text: string): string => sortedLetters(ownLetters(text));
/** The key of a title whose letters another in the contents has in another order, as 山林 and 林山. */
const exactKeyOf = (text: string): string => `=${ownLetters(text)}`;
/** The key by which the contents has a title, if it does. */
const keyIn = (entries: Map<string, Entry>, text: string): string | undefined => [keyOf(text), exactKeyOf(text)].find((key) => entries.has(key)) ?? keyByNumber(entries, text);

/** The number and the name of each title of a list, told once, as many lines are looked up. */
const parted = new WeakMap<Entry, { n: number | undefined; name: string }>();
function partsOf(entry: Entry): { n: number | undefined; name: string } {
  const own = parted.get(entry) ?? { n: openingNumber(entry.text)?.n, name: lettersOf(nameAfterNumber(entry.text)) };
  parted.set(entry, own);
  return own;
}

/** The key of the one title with the same number and name, however either writes the number, as 一、山谷 and 1 山谷. */
function keyByNumber(entries: Map<string, Entry>, text: string): string | undefined {
  const name = text.length <= TITLE_CHARS * 2 ? lettersOf(nameAfterNumber(text)) : "";
  if (!name) return undefined;
  const { n } = openingNumber(text)!;
  const own = [...entries].filter(([, entry]) => partsOf(entry).n === n && partsOf(entry).name === name);
  return own.length === 1 ? own[0]![0] : undefined;
}
/** Whether the contents has a title. */
export const isEntry = (entries: Map<string, Entry>, text: string): boolean => keyIn(entries, text) !== undefined;
const usual = (levels: Level[]): Level => ([1, 2, 3] as const).reduce((best, one) => (levels.filter((level) => level === one).length > levels.filter((level) => level === best).length ? one : best), 1 as Level);
/** An entry in a list of contents without its page number at the end. */
/** The number of a page, up to 1799, as a year is seldom before that. */
export const PAGE_NUMBER = String.raw`[1１][0-7０-７][\d０-９]{2}|[\d０-９]{1,3}`;
const ENDS_IN_FOLIO = new RegExp(String.raw`[\s.．·…⋯｜|]*(?<![\d０-９])(?:${PAGE_NUMBER})\s*$|[\s.．·…⋯｜|]*[\d０-９]{1,3}\s*$`);
export const withoutFolio = (line: string): string => line.replace(ENDS_IN_FOLIO, "");
export const hasFolio = (line: string): boolean => /[\d０-９]\s*$/.test(line);
/** An entry may name the author after the title. */
const withoutAuthor = (line: string): string => line.replace(/\s*[／/][^／/]*$/, "");

/** The name of a part, which has a page to itself and no number on the list, may have a second title after a dash. */
const withoutSubtitle = (line: string): string => line.replace(/\s*(?:——|──|――).*$/, "");

const isTitleLike = ({ text }: ParaInfo): boolean => text.length <= TITLE_CHARS && !SENTENCE.test(text);
/** Whether a line may be a title among others like it, where one may well ask something. */
const isTitleOrQuestion = (info: ParaInfo): boolean => isTitleLike(info) || (info.text.length <= TITLE_CHARS && /[？！?!]$/.test(info.text));
/** Whether a line is as long as a paragraph, which takes more letters in Latin script. */
const isLong = (text: string): boolean => text.length > (/\p{Script=Han}/u.test(text) ? 60 : 120);
/** A title without the name of the book it is about, as 《山谷》解說. */
const withoutBook = (text: string): string => text.replace(/^\s*《[^》]+》\s*(?=\S)/, "");
/** A preface or the like of one edition, as 文庫版後記. */
const EDITION = /^\S{1,6}版(?=\S)/;
/** One of several prefaces, as 序一. */
const PREFACES = /^\s*序\s*[一二三四五六七八九十](?:$|[\s：:])/;
export const isMatter = ({ text }: Pick<ParaInfo, "text">): boolean => {
  const own = withoutBook(text).replace(BRACKETS, "").replace(/\s+/g, " ");
  return opensPart(own) || opensPart(own.replace(EDITION, "")) || PREFACES.test(own);
};
/** Two entries on one line, as 解說／甲（作家） 推薦序／乙. */
const entriesIn = (line: string): string[] => line.split(/(?<=[）)])\s+(?=[^\s／/]{1,8}[／/])/);
const BULLET = /^[•·‧●○◆◇■□▪▶►※*＊-]/;

/** The paragraphs that may be titles, for someone to look over: a title set in two is one, and the printed contents go. */
export function titleInfos({ infos, contents, joined, gaps }: Pick<Titles, "contents" | "joined" | "gaps"> & { infos: ParaInfo[] }): ParaInfo[] {
  const seconds = new Set(joined.values());
  return infos.flatMap((info) => {
    if (contents.has(info.index) || seconds.has(info.index)) return [];
    const own = chainFrom(joined, info.index).map((index) => ({ text: infos[index]!.text.trim(), gap: gaps.get(index) })).filter((one) => withoutSigns(one.text));
    const text = own.length < 2 ? info.text : joinedTitle(own);
    return [{ ...info, text: info.headingLevel ? titleWords(text) : text }];
  });
}

/** A paragraph and those joined to it, one after another. */
export function chainFrom(joined: ReadonlyMap<number, number>, first: number): number[] {
  const out = [first];
  for (let next = joined.get(first); next !== undefined && !out.includes(next); next = joined.get(next)) out.push(next);
  return out;
}

/** The size and weight most of the text is set in. */
export function bodyLook(infos: ParaInfo[]): { size: number; bold: string } {
  const chars = new Map<string, number>();
  for (const { fontSizePt, bold, text } of infos) if (fontSizePt !== null) chars.set(`${fontSizePt}|${bold}`, (chars.get(`${fontSizePt}|${bold}`) ?? 0) + text.length);
  const [size = "0", bold = "false"] = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0].split("|") ?? [];
  return { size: Number(size), bold };
}

/** Where the author's name begins in a line that has it after a title of the list of contents, null for any other line. */
export function authorAt(text: string, entries: Map<string, Entry>): number | null {
  if (text.length > TITLE_CHARS || keyIn(entries, text) !== undefined) return null;
  const [, title, gap, author] = /^(\S.*?)([\s\u3000]+)([\p{L}·‧・．.]{2,12})$/u.exec(text) ?? [];
  return title && gap && author && keyIn(entries, title) !== undefined && keyIn(entries, author) === undefined ? title.length + gap.length : null;
}

/** The number of a page of the front matter after an entry, as 自序  xix. */
const ROMAN_FOLIO = /(?<=\p{Script=Han}[^\n]*\s)[ivxl]{1,7}[^\S\n]*$/gmu;

/** An appendix by its number and its name, as 附錄二：索引. */
const APPENDIX = /^\s*附[錄録录]\s*[\d〇零一二三四五六七八九十]*\s*[：:]\s*(\S.*)$/;

/** Finds the printed list of contents: its paragraphs, and the letters of its entries with the level of each. */
export function printedContents(given: ParaInfo[], pages: string[]): { paragraphs: Set<number>; entries: Map<string, Entry> } {
  const infos = given.map((info) => ({ ...info, text: plainDigits(info.text).replace(ROMAN_FOLIO, "0") }));
  const paragraphs = new Set<number>();
  const start = infos.findIndex(({ text }) => CONTENTS.test(text));
  if (start < 0) return { paragraphs, entries: new Map() };
  const lines: { text: string; size: number }[] = [];
  let entriesLed = 0;
  /** What follows the last entry of each page. */
  const tails: number[][] = [];
  const isSmaller = ({ text, size }: { text: string; size: number }): boolean => !hasFolio(text) && size < Math.max(0, ...lines.filter((line) => LED.test(line.text)).map((line) => line.size));
  let run: number[] = [];
  /** The title of the list where it has a page to itself. */
  let alone: number[] = [];
  /** What stands under the last entry of the page before. */
  let rest: number[] = [];
  const seen = new Set<string>();
  for (let i = start; i <= infos.length; i += 1) {
    if (run.length && (i === infos.length || pages[i] !== pages[run[0]!])) {
      const own = run.flatMap((at) => infos[at]!.text.split("\n")).filter((line) => line.trim());
      const numbered = own.filter((line) => /(?:^\s*\d{1,3}\s+\S)|(?:\S.*\d{1,3}\s*$)|^\s*\d{1,3}\s*$/.test(line)).length;
      if (!seen.size && !alone.length && own.every((line) => CONTENTS.test(line.trim()))) {
        alone = run;
        run = i < infos.length ? [i] : [];
        continue;
      }
      // A chapter that opens on the page after the list may have a number too, over its name or its text.
      const isChapter = seen.size + alone.length > 0 && !own.some((line) => ENTRY.test(line)) && (numbered < 2 || own.filter((line) => PROSE.test(line)).length >= numbered);
      // Under each entry may stand what it is about, where dots that lead to the numbers tell the entries.
      const led = own.filter((line) => LED.test(line)).length;
      if ((numbered * 3 < own.length && led < LEADERS && !(led && entriesLed + led >= LEADERS && own.filter((line) => PROSE.test(line)).length <= led)) || isChapter || seen.size >= CONTENTS_PAGES) break;
      seen.add(pages[run[0]!]!);
      // The text that follows on the same page is not of the list.
      // A list without page numbers has those of its chapters.
      const isOfList = own.some(hasFolio) ? hasFolio : (line: string): boolean => LEADING.test(line);
      let end = run.map((at) => isOfList(infos[at]!.text)).lastIndexOf(true) + 1;
      // What has no number after them, as an afterword, is set as they are or by its name of the book's matter.
      const lookOf = (at: number): string => `${infos[at]!.styleName}|${infos[at]!.fontSizePt}`;
      const looks = new Set(run.slice(0, end).filter((at) => LEADING.test(infos[at]!.text)).map(lookOf));
      // A preface may begin right under the list, whose name is said nowhere else.
      const isOnlyListed = (at: number): boolean => {
        if (!run.some((one) => one > at && PROSE.test(infos[one]!.text))) return true;
        const own = lettersOf(infos[at]!.text);
        return infos.some(({ text, index }) => text.length <= TITLE_CHARS && pages[index] !== pages[at] && lettersOf(text) === own);
      };
      const isMore = (at: number): boolean => infos[at]!.text.length <= TITLE_CHARS && !PROSE.test(infos[at]!.text) && (looks.has(lookOf(at)) || (isMatter(infos[at]!) && isOnlyListed(at)) || !infos[at]!.text);
      if (isOfList !== hasFolio) while (end < run.length && isMore(run[end]!)) end += 1;
      const listed = run.slice(0, end);
      const list = (at: number): void => {
        paragraphs.add(at);
        for (const text of infos[at]!.text.split("\n").flatMap(entriesIn)) lines.push({ text, size: infos[at]!.fontSizePt ?? 0 });
      };
      alone.forEach((at) => paragraphs.add(at));
      // Where the list goes on over the page, so did the name of a part at the foot of the last.
      if (!led) rest.forEach(list);
      rest = led ? [] : run.slice(listed.length).filter((at) => infos[at]!.text && infos[at]!.text.length <= TITLE_CHARS && !PROSE.test(infos[at]!.text));
      listed.forEach(list);
      entriesLed += led;
      if (led) tails.push(run.slice(listed.length));
      run = [];
    }
    if (i < infos.length) run.push(i);
  }
  // What is set smaller under the entries is said of them, but for the name of a part or the first line of a title, which opens a page of the book.
  const openings = new Set(infos.flatMap(({ pageBreakBefore }, at) => {
    if (!pageBreakBefore || paragraphs.has(at)) return [];
    // A picture may stand over the title, which may be on two lines.
    const [first = "", second = ""] = infos.slice(at, at + NUMBER_REACH + 1).map(({ text }) => lettersOf(text)).filter(Boolean);
    return [first, first + second];
  }));
  openings.delete("");
  const from = lines.findIndex(({ text }) => LED.test(text));
  const isSaid = (line: { text: string; size: number }, at: number): boolean => entriesLed >= LEADERS && at > from && isSmaller(line) && ![line.text, withoutSubtitle(line.text), line.text + withoutFolio(lines[at + 1]?.text ?? "")].some((text) => openings.has(lettersOf(text)));
  // So is what stands under the last entry of a page, where it is set as that is.
  const under = tails.flatMap(([at]) => (at === undefined ? [] : [infos[at]!.fontSizePt ?? 0]));
  const sizes = new Set([...lines.filter(isSaid).map(({ size }) => size), ...under.filter((size, i) => under.indexOf(size) < i && isSmaller({ text: "", size }))]);
  for (const tail of tails) {
    const end = tail.findIndex((at) => infos[at]!.text.length > TITLE_CHARS || PROSE.test(infos[at]!.text) || !sizes.has(infos[at]!.fontSizePt ?? 0));
    for (const at of end < 0 ? tail : tail.slice(0, end)) paragraphs.add(at);
  }
  // Whoever wrote a piece may stand in brackets on a line under it.
  const isBracketed = (text: string): boolean => /^\s*[（(][^（()）]*[)）]\s*$/.test(text) && !PART_NAME.test(text) && lines.some((line) => hasFolio(line.text));
  const listed = lines.filter((line, at) => !CONTENTS.test(line.text.trim()) && !isBracketed(line.text) && !isSaid(line, at));
  const others = infos.filter(({ index, text }) => !paragraphs.has(index) && lettersOf(text));
  return { paragraphs, entries: entriesOf(inParts(withSecondLines(listed, others.filter(({ inTable }) => !inTable), pages), others, pages)) };
}

/** The name of a part in brackets, which is no one who wrote it. */
const PART_NAME = /^\s*[（(]\s*(?:第.+|[上中下前後后])\s*[篇編编部卷冊册集章輯辑]\s*[)）]\s*$/;

/** Whoever wrote a preface, as the list names them after its title. */
const WRITER = /^[\s／/]+[\p{L}·‧・．.\s]{2,14}$/u;

/** An entry of the list, `depth` being its level where the list tells it by more than how it is set. */
interface Line {
  text: string;
  size: number;
  depth?: Level;
}

/** What the parts of a book are counted by, as in 第二部 and 卷三, null for a title that is not numbered so. */
const partUnitOf = (title: string): string | null => {
  const found = /^(?:第\s*[\d〇零一二三四五六七八九十百]{1,5}\s*([部篇卷輯辑])|([部篇卷輯辑])\s*[\d〇零一二三四五六七八九十百]{1,5})(?=$|[\s\p{P}])/u.exec(title.trim());
  return found && (found[1] ?? found[2]!);
};

/** An entry as one line whose title goes on under the number of its page, with whoever wrote it still at the end; null where `isTitle` knows no title of such parts. */
export function withSecondLine(line: string, more: string, isTitle: (first: string, second: string) => boolean): string | null {
  const second = more.trim();
  if (!hasFolio(line) || hasFolio(second) || !lettersOf(second)) return null;
  const entry = withoutFolio(line).trimEnd();
  const signed = signedEntry(entry);
  const title = (signed?.title ?? entry).trimEnd();
  if (![title, nameAfterNumber(title)].some((one) => one && isTitle(lettersOf(one), lettersOf(second)))) return null;
  return `${title}${/^[—–―─]/.test(second) ? "" : " "}${second}${signed ? `\u3000${signed.author}` : ""}${line.slice(entry.length)}`;
}

/**
 * The list with the entries as one line each whose title goes on under the number of its page, as 「山谷 林溪 5」 over 「與漁網」.
 * Only the book tells it from the name of a part: there the two are one title, on the lines of a paragraph or of two set alike.
 */
function withSecondLines(lines: Line[], infos: ParaInfo[], pages: string[]): Line[] {
  const [whole, paired] = [new Set<string>(), new Set<string>()];
  infos.forEach(({ index, text, styleName, fontSizePt }, i) => {
    if (text.length > TITLE_CHARS * 2) return;
    if (text.includes("\n")) whole.add(lettersOf(text));
    const next = infos[i + 1];
    if (next && pages[next.index] === pages[index] && next.styleName === styleName && next.fontSizePt === fontSizePt) paired.add(`${lettersOf(text)}|${lettersOf(next.text)}`);
  });
  const out: Line[] = [];
  for (const line of lines) {
    const before = out.at(-1);
    const both = before && withSecondLine(before.text, line.text, (first, second) => whole.has(first + second) || paired.has(`${first}|${second}`));
    if (both) out[out.length - 1] = { ...before, text: both };
    else out.push(line);
  }
  return out;
}

/** What the number that a title begins with counts, where that is chapters, as in 第一章 and 第3課; null for any other. */
const chapterUnitOf = (title: string): string | null => /^第\s*[\d〇零一二三四五六七八九十百]{1,5}\s*([章回講讲課课])(?=$|[\s\p{P}])/u.exec(title.trim())?.[1] ?? null;

/** The list with an entry for each part whose name stands on the line of its first chapter, and without the names of those who wrote the prefaces. */
function inParts(lines: Line[], infos: ParaInfo[], pages: string[]): Line[] {
  const pairs = infos.slice(1).flatMap((second, i) => {
    const first = infos[i]!;
    return [first, second].every(({ text }) => text.length <= TITLE_CHARS) ? [{ first, second, both: lettersOf(first.text) + lettersOf(second.text), isApart: pages[first.index] !== pages[second.index] }] : [];
  });
  const units = lines.map(({ text }) => chapterUnitOf(text));
  /** Whether what opens a page is but the number of a chapter among others of the list, which has its name near, on the page after. */
  const isChapter = ({ text, index }: ParaInfo, name: ParaInfo): boolean => {
    const own = /[章回講讲課课]\s*$/.test(text) ? chapterUnitOf(text) : null;
    return own !== null && name.index - index <= NUMBER_REACH && units.filter((one) => one === own).length > 1;
  };
  let isUnder = false;
  let unit: string | null = null;
  /** Whether the entry before is of a preface, with whoever wrote it. */
  let isAfterPreface = false;
  return lines.flatMap((given): Line[] => {
    // What several prefaces are called may stand before the first of those who wrote them alone.
    const writer = withoutFolio(given.text).trim();
    const own = isAfterPreface && NAMES.test(writer) ? pairs.find(({ first, second, isApart }) => !isApart && first.pageBreakBefore && isMatter(first) && lettersOf(second.text) === lettersOf(writer)) : undefined;
    const line = own ? { ...given, text: `${own.first.text.trim()} ${given.text.trimStart()}` } : given;
    const { title } = signedEntry(withoutFolio(line.text)) ?? {};
    isAfterPreface = title !== undefined && isMatter({ text: title });
    const [letters, name] = [lettersOf(withoutFolio(line.text)), withoutFolio(line.text).trim()];
    // A title may be on two lines, but not on two pages.
    const part = pairs.find(({ first, second, both, isApart }) => isApart && both === letters && name.startsWith(`${first.text.trim()} `) && !isChapter(first, second));
    if (part) {
      isUnder = true;
      const { text } = part.first;
      unit = partUnitOf(text);
      return [{ ...line, text: text.trim(), depth: 1 }, { ...line, text: line.text.trimStart().slice(text.trim().length).trimStart(), depth: 2 }];
    }
    // Another part may stand on a line of its own.
    const isPart = unit !== null && partUnitOf(name) === unit;
    if (!isMatter({ text: name })) return [isUnder ? { ...line, depth: isPart ? 1 : 2 } : line];
    // What comes after the parts is of none.
    isUnder = false;
    const preface = pairs.find(({ first, second, both, isApart }) => !isApart && first.pageBreakBefore && isMatter(first) && letters.startsWith(both) && letters !== both && WRITER.test(name.slice(name.indexOf(second.text.trim()) + second.text.trim().length)));
    return [preface ? { ...line, text: `${preface.first.text.trim()} ${preface.second.text.trim()}${line.text.slice(withoutFolio(line.text).length)}` } : line];
  });
}

export interface Entry {
  level: Level;
  /** Whether it is set smaller than others, and so one level down where one of those stands before it. */
  isSmall: boolean;
  letters: string;
  /** All it says, its signs too. */
  text: string;
  /** The number of its page there, null where it has none. */
  folio: number | null;
}

/** The size that most lines have, 0 for none. */
function commonSize(sizes: number[]): number {
  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(size, (counts.get(size) ?? 0) + 1);
  return mainOf(counts) ?? 0;
}

/** Each entry by its letters, with its level by its number and its size beside the others'. */
function entriesOf(lines: Line[]): Map<string, Entry> {
  const own = lines.map(({ text, size, depth }) => ({ text: withoutFolio(text).trim(), size, depth, isNumbered: hasFolio(text), folio: Number(/((?<!\d)1[0-7]\d\d|\d{1,3})\s*$/.exec(text)?.[1] ?? NaN) || null }))
    .filter(({ text, isNumbered }, _, all) => (ROMAN.test(lettersOf(text)) ? isNumbered || (lettersOf(text).length > 1 && !all.some((one) => one.isNumbered)) : lettersOf(text).length > 1));
  // Where the others have numbers, one without is a part.
  const isPaged = own.filter(({ isNumbered }) => isNumbered).length * 2 >= own.length;
  const [ofParts, ofOthers] = [false, true].map((isNumbered) => commonSize(own.flatMap((one) => (one.isNumbered === isNumbered ? [one.size] : []))));
  // One of the parts may be set larger than the others by hand.
  const largest = isPaged && ofParts! > ofOthers! ? ofParts! : Math.max(0, ...own.map(({ size }) => size));
  const entries = new Map<string, Entry>();
  /** The titles of each key, by their letters in order. */
  const titles = new Map<string, Map<string, Entry>>();
  const parts: { key: string; entry: Entry }[] = [];
  let above = "";
  for (const { text, size, depth, isNumbered, folio } of own) {
    const section = SECTION.exec(text);
    const letters = lettersOf(text);
    const isPart = above.length > 2 && letters !== above && letters.startsWith(above);
    const level: Level = section ? (section[1] || depth === 2 ? 3 : 2) : depth ?? (isPart ? 2 : 1);
    const entry = { level, letters, text, folio, isSmall: level === 1 && size < largest * 0.99 && !isMatter({ text: withoutSigns(text) }) };
    if (level === 1) above = letters;
    if (!isNumbered && above === letters) parts.push({ key: keyOf(withoutSubtitle(text)), entry });
    for (const title of [text, withoutAuthor(text)]) {
      const alike = titles.get(keyOf(title)) ?? new Map<string, Entry>();
      titles.set(keyOf(title), alike);
      if (!alike.has(exactKeyOf(title))) alike.set(exactKeyOf(title), entry);
    }
  }
  // The book may set its second title apart.
  for (const { key, entry } of isPaged ? parts : []) if (key.length > 1 && !titles.has(key) && parts.filter((one) => one.key === key).length === 1) entries.set(key, entry);
  for (const [key, alike] of titles) {
    if (key.length < 2 && !ROMAN.test(key)) continue;
    if (alike.size === 1) entries.set(key, [...alike.values()][0]!);
    else for (const [exact, entry] of alike) entries.set(exact, entry);
  }
  return entries;
}

/** A title with whoever wrote the piece after it, or several of them. */
const SIGNED_ENTRY = /^(\S.*?)\s+((?:[\p{L}·‧・．.]{2,12}[、,，&／/]\s*)*[\p{L}·‧・．.]{2,12})$/u;
/** The title of an entry and what may be the author after it, null where nothing may. */
export function signedEntry(entry: string): { title: string; author: string } | null {
  const [, title, author = ""] = SIGNED_ENTRY.exec(entry.trim()) ?? [];
  return title && NAMES.test(author) && !isNumber(title) ? { title, author } : null;
}
/** What someone did for a book, as its title page has it beside a name. */
const MAKER = /^\s*(?:[著撰編译譯繪绘攝摄文圖图]|作者|編著|攝影|插[圖畫]|[編翻][者譯])\s*(?:[：:／/_＿\s]|$)/;
/** What may stand with a name that signs a piece: what they did, and when. */
const WITH_NAME = /^(?:作者|撰文|[文撰著筆])?[\d〇○零一二三四五六七八九十年月日]*$/u;
/** So many lines after a title may name someone in whatever words. */
const NAME_REACH = 4;
/** Whether the book names someone by a title, before it or up to the next, as whoever signs a piece does at its end. */
export function isNamedBeside({ infos, contents }: { infos: Pick<ParaInfo, "index" | "text" | "headingLevel">[]; contents: ReadonlySet<number> }, title: number[], author: string): boolean {
  const name = lettersOf(author).toLowerCase();
  const last = title.at(-1)!;
  const level = infos[title[0]!]!.headingLevel || Infinity;
  for (let at = Math.max(0, title[0]! - 1); at < infos.length; at += 1) {
    const { index, text, headingLevel } = infos[at]!;
    if (at > last && headingLevel > 0 && headingLevel <= level) return false;
    if (contents.has(index) || text.length > TITLE_CHARS) continue;
    const said = lettersOf(text).toLowerCase();
    if (said.includes(name) && (at <= last + NAME_REACH || WITH_NAME.test(said.replace(name, "")))) return true;
  }
  return false;
}
/** What an entry may say of a title alone: all of it, and that without the number before it or the author after it. */
export function sayingsOf(entry: string): string[] {
  const bare = entry.trim().replace(/^[\d０-９]{1,3}[\s.．、]+(?=\S)/, "");
  const signed = signedEntry(bare);
  return [bare, entry, ...(signed ? [signed.title] : [])];
}
/** Names of two to four characters, or with dots or in Latin letters, as a subtitle seldom is. */
export const NAMES = /^(?:(?:\p{Script=Han}{2,4}|[\p{L}]+(?:[·‧・．.][\p{L}]*)+|\p{Script=Latin}+)(?:[、,，&／/]\s*|$))+$/u;
/** Puts titles in the place of the entries that name an author after them, which the book has on another line: near the title, or in as many entries as make it the way of the list. Gives the lines with the authors alone. */
function dropAuthors(entries: Map<string, Entry>, infos: ParaInfo[], contents: ReadonlySet<number>, pages: string[]): Set<number> {
  const authors = new Set<number>();
  const signed = [...entries].flatMap(([key, entry]) => {
    const [, title, author] = SIGNED_ENTRY.exec(entry.text) ?? [];
    return title && author && key === keyIn(entries, entry.text) && lettersOf(title).length > 1 && !isNumber(title) ? [{ key, entry, title, author }] : [];
  });
  if (!signed.length) return authors;
  const lookAt = (at: number): string => `${infos[at]!.styleName}|${infos[at]!.fontSizePt}`;
  const wanted = new Set(signed.flatMap(({ title, entry }) => [keyOf(title), keyOf(entry.text)]));
  /** Where the book has a title, on so many lines at most, and whether they are all set alike. */
  const places = new Map<string, { at: number; lines: number[]; isAlike: boolean }[]>();
  const lines = infos.filter(({ index, text, inTable }) => !contents.has(index) && !inTable && text.length <= TITLE_CHARS * 2 && lettersOf(text)).map(({ index }) => index);
  lines.forEach((at, i) => {
    for (let n = 1; n <= TITLE_LINES; n += 1) {
      const own = lines.slice(i, i + n);
      if (own.length < n || own.some((one) => pages[one] !== pages[at])) break;
      const key = keyOf(own.map((one) => infos[one]!.text).join(" "));
      if (wanted.has(key)) append(places, key, { at, lines: own, isAlike: own.every((one) => lookAt(one) === lookAt(at)) });
    }
  });
  const found = signed.flatMap(({ key, entry, title, author }) => {
    const own = places.get(keyOf(title)) ?? [];
    const whole = places.get(keyOf(entry.text)) ?? [];
    if (!own.length || entries.has(keyOf(title)) || whole.some(({ isAlike }) => isAlike) || (whole.length && !NAMES.test(author))) return [];
    const near = own.flatMap(({ at }) => infos.slice(Math.max(0, at - 1), at + NUMBER_REACH + 1).filter(({ index }) => index !== at && pages[index] === pages[at]));
    const isNamed = !whole.length && near.some(({ text }) => lettersOf(text).includes(lettersOf(author)));
    const named = near.flatMap(({ index, text }) => (lettersOf(text) === lettersOf(author) ? [index] : []));
    // Who wrote a piece is seldom set larger than its title, wherever the two stand together.
    const sizeAt = (at: number): number => infos[at]!.fontSizePt ?? 0;
    const together = own.flatMap(({ at: from, lines: on }) => named.filter((at) => pages[at] === pages[from]).map((at) => ({ ofName: sizeAt(at), ofTitle: on.every(sizeAt) ? Math.max(...on.map(sizeAt)) : Infinity })));
    const isLarger = together.length > 0 && together.every((one) => one.ofName > one.ofTitle * LARGER);
    return [{ key, isLarger, title, entry, isNamed, named, isOpening: own.some(({ at }) => infos[at]!.pageBreakBefore) }];
  });
  const isUsual = found.filter(({ isOpening }) => isOpening).length >= ALIKE;
  // Where a book sets most of its authors so, that is its design.
  const areLarger = found.filter(({ isLarger }) => isLarger).length * 2 > found.length && found.length > 1;
  for (const { key, isLarger, title, entry, isNamed, named, isOpening } of found) {
    if (isLarger && !areLarger) continue;
    if (!isNamed && !(isUsual && isOpening)) continue;
    entries.delete(key);
    entries.set(keyOf(title), { ...entry, text: title, letters: lettersOf(title) });
    for (const at of named) authors.add(at);
  }
  return authors;
}

/**
 * Suggests which paragraphs are titles: those the printed contents lists, those that look like them,
 * those whose styles say so or whose words are all in a style of titles, `charStyles`, chapters that are only numbers, and prefaces and the like.
 * Only a suggestion, set on `infos`, for someone to confirm.
 */
export function suggestTitles(infos: ParaInfo[], pages: string[], paged: PagedContents | null = null, bylines: Set<number> = new Set(), charStyles: (string | undefined)[] = [], folios: string[] = []): Titles {
  const { paragraphs: contents, entries } = paged?.titles.length ? { paragraphs: paged.paragraphs, entries: new Map<string, Entry>() } : printedContents(infos, pages);
  const authors = dropAuthors(entries, infos, contents, pages);
  const joined = new Map<number, number>();
  const { size: body, bold: bodyBold } = bodyLook(infos);
  // On a page that may be a list of contents, only what opens it and is a title by other proof.
  const isHead = ({ pageBreakBefore, text, styleName }: ParaInfo): boolean => pageBreakBefore && (keyIn(entries, text) !== undefined || NAMED.test(styleName));
  // Whoever signs a preface does so over its date, with no more of the text on the page.
  const signed = new Set(infos.flatMap(({ text }, at) => {
    const name = infos[at - 1];
    // A chapter may open with nothing but its title and the date.
    if (!DATE.test(text) || !name || pages[at] !== pages[at - 1] || name.pageBreakBefore || isNumberedTitle(name.text)) return [];
    // In a style of titles, only one who is named on a line elsewhere too, as on the title page.
    if (isTitleStyle(name.styleName) && !infos.some((one, i) => i !== at - 1 && one.text.trim() === name.text.trim())) return [];
    const next = infos.findIndex((one, after) => after > at && one.text);
    return next < 0 || pages[next] !== pages[at] ? [at - 1, at] : [];
  }).filter((at) => keyIn(entries, infos[at]!.text) === undefined));
  const isOpen = (at: number): boolean => !contents.has(at) && !paged?.labels.has(at) && !paged?.authors.has(at) && !bylines.has(at) && !authors.has(at) && !signed.has(at) && !(paged?.unsure.has(at) && !isHead(infos[at]!)) && !infos[at]!.inTable && infos[at]!.text !== "";
  const sizeAt = (at: number): number => infos[at]!.fontSizePt ?? 0;

  // What the contents lists, once each, where it is set largest.
  const found = new Map<string, number[]>();
  const texts = infos.map(({ text }) => (text.length <= TITLE_CHARS * 2 ? text : ""));
  /** The paragraphs of names in more than two. */
  const pieces = new Set<number>();
  /** The entry that a line is, or that the line which opens a page begins with, whatever else is on it. */
  const keyOfLine = (at: number): string | undefined => {
    const text = texts[at]!;
    const author = infos[at]!.pageBreakBefore ? authorAt(text, entries) : null;
    return [text, withoutBook(text), ...(author === null ? [] : [text.slice(0, author)])].map((one) => keyIn(entries, one)).find((one) => one !== undefined);
  };
  infos.forEach((_, at) => {
    if (!isOpen(at) || !lettersOf(texts[at]!)) return;
    const key = keyOfLine(at);
    if (key !== undefined) append(found, key, at);
    // I and II, each a chapter, are not III on two lines.
    const isRoman = key !== undefined && ROMAN.test(lettersOf(texts[at]!));
    for (let next = at + 1; next <= at + NUMBER_REACH && next < infos.length; next += 1) {
      if (isRoman && ROMAN.test(lettersOf(texts[next]!))) continue;
      const both = keyIn(entries, `${texts[at]} ${texts[next]}`);
      if (!isOpen(next) || !lettersOf(texts[next]!) || both === undefined || joined.has(at)) continue;
      joined.set(at, next);
      append(found, both, at);
    }
    // The name of a part may stand on several lines, or in several frames, where it opens a page.
    if (key !== undefined || joined.has(at) || !infos[at]!.pageBreakBefore) return;
    // The list has a space after a number, as print sets the two apart.
    let said = isNumber(texts[at]!) ? `${texts[at]} ` : texts[at]!;
    for (let end = at + 1; end < Math.min(infos.length, at + PIECES) && pages[end] === pages[at] && isOpen(end); end += 1) {
      said += texts[end]!;
      const all = end - at > 1 && lettersOf(texts[end]!) ? keyIn(entries, said) : undefined;
      if (all === undefined) continue;
      for (let one = at; one < end; one += 1) joined.set(one, one + 1);
      for (let one = at; one <= end; one += 1) pieces.add(one);
      append(found, all, at);
      break;
    }
  });
  // The list may call an appendix by its number too, where the book has that only at the head of its pages, smaller than its text.
  for (const [key, { text }] of entries) {
    const name = lettersOf(APPENDIX.exec(text)?.[1] ?? "");
    if (!name || found.get(key)?.some((at) => sizeAt(at) >= body)) continue;
    const at = infos.findIndex((_, one) => isOpen(one) && !joined.has(one) && lettersOf(texts[one]!) === name && sizeAt(one) >= body * LARGER && pages[one] !== pages[one - 1]);
    if (at >= 0) found.set(key, [at]);
  }
  const letters = new Map<number, string>();
  const lettersAt = (at: number): string => {
    if (!letters.has(at)) letters.set(at, lettersOf(infos[at]!.text));
    return letters.get(at)!;
  };
  /** Joins the first two paragraphs of these letters that stand together on a page in one size, no smaller than `least`. */
  const joinPair = (pair: string[], least: number): void => {
    const at = infos.findIndex((_, one) => infos[one + 1] && pages[one] === pages[one + 1] && sizeAt(one) === sizeAt(one + 1) && sizeAt(one) >= least && pair.every((own, n) => isOpen(one + n) && lettersAt(one + n) === own));
    if (at >= 0 && !joined.has(at)) joined.set(at, at + 1);
  };
  // A title the list sets on two lines, neither with a number, stands on two in the book.
  const lines = [...contents].sort((a, b) => a - b);
  lines.forEach((first, i) => {
    const second = lines[i + 1];
    if (second !== first + 1 || [first, second].some((at) => hasFolio(infos[at]!.text) || !lettersOf(texts[at]!)) || sizeAt(first) !== sizeAt(second) || CONTENTS.test(infos[first]!.text)) return;
    joinPair([lettersAt(first), lettersAt(second)], body * LARGER);
  });
  // So does one whose entry is on two lines, the second with the page.
  for (const index of contents) {
    const own = infos[index]!.text.split("\n");
    own.slice(1).forEach((line, i) => {
      if (hasFolio(own[i]!) || !hasFolio(line)) return;
      const pair = [own[i]!, withoutFolio(line)].map(lettersOf);
      if (pair.every(Boolean)) joinPair(pair, 0);
    });
  }
  const isListed = new Set<number>();
  const loose: Titles["loose"] = new Map();
  const set = (at: number, level: Level): void => {
    infos[at]!.headingLevel = level;
  };
  /** Whether a name stands with what those who made the book did, on a page with no text. */
  const isAmongMakers = (at: number): boolean => {
    const own = infos.filter(({ index }) => pages[index] === pages[at]);
    return own.every(({ text }) => text.length <= TITLE_CHARS && !PROSE.test(text)) && own.some(({ text }) => MAKER.test(text));
  };
  const isOnListed = (at: number, folio: number): boolean => Math.abs(Number(folios[at] || NaN) - folio) <= 1;
  // Only where the numbers on the list are those of the pages do they tell a name that is said elsewhere, as on the title page or in the imprint.
  const onPages = [...found].flatMap(([key, own]) => (entries.get(key)!.folio === null ? [] : [own.some((at) => isOnListed(at, entries.get(key)!.folio!))]));
  const isPagedAlike = onPages.filter(Boolean).length * 2 > onPages.length;
  if (isPagedAlike) for (const [key, own] of found) {
    const { text, folio } = entries.get(key)!;
    if (folio === null || !NAMES.test(text)) continue;
    const near = own.filter((at) => isOnListed(at, folio));
    if (near.length) found.set(key, near);
    else if (own.every((at) => isAmongMakers(at))) found.delete(key);
  }
  const places = [...found].map(([key, own]) => {
    const chainOf = (at: number): number[] => (keyOfLine(at) === key ? [at] : chainFrom(joined, at));
    // The number before a name is of the title where the list has it too.
    const chains = own.map((at) => {
      const chain = chainOf(at);
      return { at, own: chain, isExact: Number(chain.map((one) => lettersOf(texts[one]!)).join("") === entries.get(key)!.letters) };
    });
    // Of two set alike, as a name on the title page and over a preface, the list tells the page of one.
    const { folio } = entries.get(key)!;
    const isListedAt = (at: number): number => Number(folio !== null && Number(folios[at]) === folio);
    const [{ at, own: chain }] = chains.sort((a, b) => b.isExact - a.isExact || sizeAt(b.at) - sizeAt(a.at) || isListedAt(b.at) - isListedAt(a.at) || a.at - b.at) as [(typeof chains)[number]];
    return { at, own: chain, ...entries.get(key)! };
  });
  // The list may be read in another order than it stands in, as over its columns, but its page numbers tell.
  const moved = outOfOrder(places.flatMap(({ at, folio }) => (folio === null ? [] : [{ at, listed: folio }])));
  /** The size in the book of the last title at the top that smaller ones on the list are under. */
  let above: number | null = null;
  /** The looks of the titles at the top. One as large as that has its place there too, where the list has it smaller. */
  const tops = new Set<string>();
  /** Whether the list has a part for the appendices, with no name but that. */
  const hasAppendices = [...entries.values()].some(({ letters }) => /^附[錄録录]$/.test(letters));
  for (const { own, level, isSmall, text } of places.sort((a, b) => a.at - b.at)) {
    const first = own[0]!;
    const isPreface = isMatter(infos[first]!);
    // A part may be called what a preface is, as 序章, and then has a name beside.
    if (level === 1 && !isSmall && (!isPreface || (own.length > 1 && PART.test(infos[first]!.text)))) above = sizeAt(first);
    const { styleName } = infos[first]!;
    const look = `${styleName}|${sizeAt(first)}`;
    const isLower = (isSmall && above !== null && !(tops.has(look) && sizeAt(first) >= above)) || (level === 1 && hasAppendices && APPENDIX.test(text));
    if (level === 1 && !isLower && styleName && !isPreface) tops.add(look);
    for (const at of own) {
      set(at, isLower ? 2 : level);
      isListed.add(at);
    }
  }
  for (const { own, level } of paged?.titles ?? []) {
    for (const at of own) {
      set(at, level);
      isListed.add(at);
    }
    own.slice(1).forEach((at, i) => joined.set(own[i]!, at));
  }
  const listed = new Set(isListed);
  const contentsLevel = isListed.size ? (Math.max(...[...isListed].map((at) => infos[at]!.headingLevel)) as Level) : null;
  // The same title of the book in another language heads a translation of what is listed.
  for (const [key, own] of found) {
    const first = own.find((at) => isListed.has(at));
    if (first === undefined || withoutBook(texts[first]!) === texts[first]) continue;
    for (const at of own) {
      if (isListed.has(at) || withoutBook(texts[at]!) === texts[at] || keyIn(entries, withoutBook(texts[at]!)) !== key || sizeAt(at) < sizeAt(first)) continue;
      set(at, Math.min(3, infos[first]!.headingLevel + 1) as Level);
      isListed.add(at);
    }
  }
  for (const [first, second] of joined) if (!isListed.has(first) || !isListed.has(second)) joined.delete(first);
  const gaps: Titles["gaps"] = new Map();
  for (const { own, letters: said, text } of places) {
    if (own.map((at) => lettersOf(texts[at]!)).join("") !== said) continue;
    own.slice(1).forEach((at, i) => {
      const before = own.slice(0, i + 1);
      const name = withoutSigns(texts[own[i]!]!);
      // What stands after a number, or after what a preface is called, is the name.
      const signs = signsAfter(text, before.map((one) => lettersOf(texts[one]!)).join("").length);
      // What a preface is called has its name after it, unless that has begun on its line.
      if (isNumber(name) || (isMatter({ text: name }) && !/[\s：:─—―－\-·．.｜|（(《〈「]/.test(name))) return;
      if (!signs) gaps.set(at, "");
      else if (BAR.test(signs) && name) gaps.set(at, DASH);
    });
  }

  const looks = new Map<string, number[]>();
  infos.forEach(({ styleName, fontSizePt, bold }, at) => {
    // The pieces of a name are each set their own way, as no other title is.
    if (!isOpen(at) || pieces.has(at)) return;
    const look = [styleName, fontSizePt, bold].join("|");
    append(looks, look, at);
  });
  // Whatever a style calls its level, titles that the list leaves out are under those it has in a larger size.
  const listedIn = (own: number[]): number[] => own.filter((at) => isListed.has(at));
  const main = [...looks.values()].reduce<number[]>((most, own) => (listedIn(own).length > listedIn(most).length ? own : most), []);
  const mainLevel = usual(listedIn(main).map((at) => infos[at]!.headingLevel as Level));
  const under = main.length ? [...looks.values()].filter((own) => !listedIn(own).length && sizeAt(own[0]!) < sizeAt(main[0]!)) : [];
  const saidOf = (own: number[]): Level | null => namedLevel(infos[own[0]!]!.styleName);
  const highest = Math.min(...under.flatMap((own) => saidOf(own) ?? []));
  const levelOf = (own: number[]): Level | null => {
    const level = saidOf(own);
    return level && under.includes(own) ? (Math.min(4, level + Math.max(0, mainLevel + 1 - highest)) as Level) : level;
  };
  const deepest = (): Level => Math.max(1, ...infos.map(({ headingLevel }) => headingLevel)) as Level;
  const least = deepest() + 1;
  const namedLooks = [...looks.values()].flatMap((own) => {
    const level = levelOf(own);
    return level ? [{ level, size: sizeAt(own[0]!) }] : [];
  });
  /** The level of titles that nothing names: under all that the list has, and under those of larger styles that say what they are. */
  const belowAt = (size: number): Level => Math.min(4, Math.max(least, ...namedLooks.flatMap((one) => (one.size > size ? [one.level + 1] : [])))) as Level;
  const hasTitles = isListed.size > 0;
  const setLoose = (at: number, level: Level): void => {
    set(at, level);
    loose.set(at, level);
  };

  for (const own of looks.values()) {
    const lines = own.map((at) => infos[at]!);
    const named = levelOf(own);
    // A style that says it is of titles may be of titles that ask something, but not of whole paragraphs.
    const isLikely = named ? ({ text }: ParaInfo): boolean => text.length <= TITLE_CHARS : isTitleLike;
    // One as long as a paragraph is none, whatever the others are, while a title may well ask something.
    const open = own.filter((at) => !infos[at]!.headingLevel && !isLong(infos[at]!.text));
    const listed = listedIn(own);
    const first = lines[0]!;
    const below = belowAt(first.fontSizePt ?? 0);
    // One line of the text set in it by mistake is no title.
    if (!named && hasTitles && listed.length < own.length * 0.8 && SUBHEAD.test(first.styleName)) {
      for (const at of open) if (isTitleOrQuestion(infos[at]!) && lettersOf(infos[at]!.text).length > 1) setLoose(at, below);
      continue;
    }
    if (!open.length || lines.filter(isLikely).length < lines.length * 0.8) continue;
    const numbers = lines.map(({ text }) => numberOf(text));
    if (named && listed.length < own.length * 0.8) for (const at of open) set(at, named);
    else if (listed.length >= own.length * 0.8) for (const at of open.filter((one) => isLikely(infos[one]!))) {
      // Two prefaces may be called the same, of which the list tells one apart.
      const same = listed.filter((one) => lettersAt(one) === lettersAt(at));
      set(at, usual((same.length ? same : listed).map((one) => infos[one]!.headingLevel as Level)));
    }
    else if (listed.length > 1 && listed.length * 2 >= own.length) for (const at of open.filter((one) => isTitleLike(infos[one]!))) setLoose(at, below);
    else if (own.length < ALIKE || numbers.every((n) => n !== null)) continue;
    else if (hasTitles && first.bold && bodyBold !== "true" && (first.fontSizePt ?? 0) >= body && open.length >= own.length * 0.8) for (const at of open.filter((one) => !BULLET.test(infos[one]!.text) && !SECOND_NAME.test(infos[one]!.text) && isTitleOrQuestion(infos[one]!))) setLoose(at, below);
    else if (!hasTitles && (first.fontSizePt ?? 0) >= body * LARGER) for (const at of open.filter((one) => isTitleOrQuestion(infos[one]!))) setLoose(at, 1);
  }

  // One whose words are all in the character style of titles is a title too, whatever the style of its paragraph.
  const styled = new Map<string, number[]>();
  infos.forEach((_, at) => {
    if (charStyles[at] && isOpen(at)) append(styled, charStyles[at], at);
  });
  for (const own of styled.values()) {
    // One of the text too tells nothing, while whom a letter is to may be set as its titles are.
    if (own.filter((at) => isLong(infos[at]!.text) || PROSE.test(infos[at]!.text)).length > own.length * 0.2) continue;
    const titled = own.filter((at) => infos[at]!.headingLevel);
    // A number alone, or one with the sign of a list, is one only among others such.
    const isOdd = (is: (text: string) => boolean, at: number): boolean => is(infos[at]!.text) && !titled.some((one) => is(infos[one]!.text));
    const like = own.filter((at) => infos[at]!.headingLevel || (isTitleOrQuestion(infos[at]!) && lettersAt(at).length > 1 && !isOdd(isNumber, at) && !isOdd((text) => BULLET.test(text), at)));
    if (titled.length < ALIKE || titled.length < like.length * 0.8) continue;
    const level = usual(titled.map((at) => infos[at]!.headingLevel as Level));
    const sizes = new Set(titled.filter((at) => infos[at]!.headingLevel === level).map(sizeAt));
    const isLoose = titled.every((at) => loose.has(at) || infos[at]!.headingLevel !== level);
    for (const at of like) if (!infos[at]!.headingLevel && sizes.has(sizeAt(at))) (isLoose ? setLoose : set)(at, level);
  }

  // Chapters headed by numbers alone, among lines that look alike.
  for (const own of looks.values()) {
    const numbered = own.filter((at) => !infos[at]!.headingLevel && infos[at]!.pageBreakBefore && isNumber(infos[at]!.text));
    if (numbered.length >= ALIKE && numbered.every((at, i) => numberOf(infos[at]!.text) === i + 1)) for (const at of numbered) set(at, 1);
  }
  // Without a list nothing tells where the front matter ends.
  const first = isListed.size ? Math.min(...isListed) : 0;
  /** Whether a title is of the front matter, which is of no chapter, though it may be set as those are. */
  const isFront = (at: number): boolean => infos[at]!.headingLevel > 1 && infos[at]!.pageBreakBefore && at < first && isOpen(at) && sizeAt(at) >= body * LARGER;
  const lookAt = (at: number): string => `${infos[at]!.styleName}|${sizeAt(at)}`;
  const isMatterTitle = (at: number): boolean => isOpen(at) && isMatter(infos[at]!) && isTitleLike(infos[at]!);
  const isLarge = (at: number): boolean => sizeAt(at) >= body * LARGER || (infos[at]!.pageBreakBefore && sizeAt(at) >= body);
  // One set as these are and called by whoever wrote it is of it too.
  const fronts = new Set(infos.flatMap((_, at) => (isFront(at) && isMatterTitle(at) ? [lookAt(at)] : [])));
  infos.forEach((info, at) => {
    if (isFront(at) ? fronts.has(lookAt(at)) : (!info.headingLevel || loose.get(at) === 1) && isMatterTitle(at) && isLarge(at)) {
      set(at, 1);
      loose.delete(at);
    }
  });
  return { contents, joined, gaps, loose, contentsLevel, listed, moved };
}

/** The fewest of some titles that have to go elsewhere for the others to be in the order they are listed in. */
function outOfOrder(titles: { at: number; listed: number }[]): number[] {
  const sorted = [...titles].sort((a, b) => a.at - b.at);
  const kept = new Set(longestChain(sorted, (before, after) => before.listed <= after.listed));
  return sorted.filter((one) => !kept.has(one)).map(({ at }) => at);
}

/** The other name of a title set on two lines, as ／德國 beside Germany. */
export const SECOND_NAME = /^\s*[／/]/;

/** What a subtitle follows in a title of one line. */
export const DASH = "——";
/** What print may set between the two in its contents. */
const BAR = /[︱︳｜|—─―]/;
/** The signs in a text after so many of its letters. */
function signsAfter(text: string, count: number): string {
  let [letters, signs] = [0, ""];
  for (const one of text) {
    const own = lettersOf(one).length;
    if (own && letters >= count) break;
    letters += own;
    if (!own && letters >= count) signs += one;
  }
  return signs;
}

/** What parts a title from the part of it that follows. */
const titleGap = (part: string): string => (SECOND_NAME.test(part) ? "" : "\u3000");

const SLASHES = String.raw`\\/＼／`;
const SLASH = new RegExp(`[${SLASHES}]`);
const MARK = String.raw`[${SLASHES}|｜~～—–※★☆◆◇■□]`;
/** A mark, or a run of it, at both ends of a line, whose words are between. */
const FRAMED = new RegExp(String.raw`^((${MARK})\2*)([^]*?[\p{L}\p{N}][^]*?)((${MARK})\5*)$`, "u");

/** The marks print sets on both sides of a title, as in \\一\\, and never punctuation such as 〈一〉, which is of its words. */
export function titleOrnament(text: string): [string, string] | null {
  const [, head, open, inner, tail, close] = FRAMED.exec(text) ?? [];
  if (!head || !open || !inner || !tail || !close) return null;
  if (open !== close && !(SLASH.test(open) && SLASH.test(close))) return null;
  // Said again within, it parts the words.
  return inner.includes(open) || inner.includes(close) ? null : [head, tail];
}

/** A title without the marks print sets around it. */
export function withoutMarks(text: string): string {
  const line = text.trim();
  const ornament = titleOrnament(line);
  return ornament ? line.slice(ornament[0].length, -ornament[1].length).trim() : text;
}

/** The words of a title as the table of contents has them; its signs stay where the text has it. */
export const titleWords = (text: string): string => closedUp(withoutSigns(withoutMarks(text)));

/** A word of two letters set apart, as 自 序. */
export const SPREAD = /^(\p{Script=Han})\s+(\p{Script=Han})(?=$|[\s：:])/u;

/** Without the spaces typed after a wide sign, which has its own: they were to part the lines of the title in print. */
export const closedUp = (title: string): string => title.replace(/(?<=[：，、；！？]) +(?=\S)/g, "");

/** The ends of words in Latin letters, which one space parts. */
const LATIN_END = /[\p{Script=Latin},.;:!?'’&-]$/u;
const LATIN_START = /^[\p{Script=Latin}&'‘]/u;
export const isLatinGap = (before: string, after: string): boolean => LATIN_END.test(before) && LATIN_START.test(after);

/** What parts a title so far from its next part, which a sign that ends it does by itself, as a hyphen does within a word. */
export function gapAfter(title: string, part: string): string {
  if (/[：，、；！？]$/.test(title)) return "";
  return isLatinGap(title, part) ? (/\p{Script=Latin}-$/u.test(title) ? "" : " ") : titleGap(part);
}

/** The words of a title set in several paragraphs, as the book has them. */
export const joinedTitle = (parts: { text: string; gap?: string }[]): string =>
  [...parts].sort((a, b) => Number(SECOND_NAME.test(a.text)) - Number(SECOND_NAME.test(b.text))).reduce((title, { text, gap }) => (title ? title + (gap ?? gapAfter(title, text)) : "") + text, "");
