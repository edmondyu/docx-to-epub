import { HAS_LETTERS, lettersOf, unspaced } from "../text/letters.js";
import { inLanguage } from "../text/language.js";
import { append } from "./lists.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { lettersAndUnnamed, UNNAMED } from "./unnamed.js";

/** What only a book's imprint says together; one of them alone may be in an advertisement or a list of sources. */
const NUMBER = /ISBN|國際(?:標準)?書號|国际(?:标准)?书号/i;
/** Whether a line says something, though its letters are set apart, as I Ｓ Ｂ Ｎ is ISBN. */
const says = (sign: RegExp, line: string): boolean => sign.test(line) || sign.test(unspaced(line));
const linesOf = (own: BookPara[]): string[] => own.flatMap((para) => textOf(para).split("\n")).map((line) => line.trim()).filter(Boolean);
const SIGNS = [
  /版權所有|版权所有|著作權所有|翻印必究|all rights reserved|©|copyright\s*\(c\)/i,
  /^(?:出版日期|出版及印刷日期|初版|再版|版次|[一二三四五六七八九十\d]+版)|(?:first|second|third) (?:edition|published|printing)|published in/i,
  /^(?:出版|發行|发行|印刷|印製|印制|總經銷|publisher|published by|printed by)/i,
  /^(?:作者|著者|譯者|译者|編輯|编辑|責任編輯|责任编辑|主編|主编|設計|设计|書籍設計|封面|裝幀|校對|校对|author|editor|design)/i,
];
const SURE = 3;
/** An imprint is short; a page of text that names a few books is not one. */
const CHARS = 2500;

export interface Imprint {
  /** The paragraphs of the page that is the imprint, null when there is none or no telling. */
  own: Set<number> | null;
  /** The pages that may hold one, when there is no telling. */
  unsure: number[];
  /** The pages beside it that may go on with it, which stay where they are. */
  beside: number[];
}

/** What a page that goes on with an imprint says, line by line. */
const GOES_ON = /出版|發行|发行|印刷|印製|印制|版次|[初再]版|版權|版权|著作權|翻印|定價|定价|售價|售价|地址|電話|电话|傳真|传真|電郵|电邮|網址|网址|書號|书号|ISBN|\bCIP\b|分類|分类|\bcopyright\b|©|all rights reserved|publish|printed|printing|edition|address|\btel\b|\bfax\b|e-?mail|https?:|www\.|@/i;
/** The kinds of what it says, as a list of books has a publisher in each line and no more. */
const KINDS = [/出版|發行|发行|publish/i, /印刷|印製|印制|版次|[初再]版|printed|printing|edition/i, /版權|版权|著作權|翻印|copyright|©|all rights reserved/i, /定價|定价|售價|售价/, /地址|address/i, /電話|电话|傳真|传真|\btel\b|\bfax\b/i, /電郵|电邮|e-?mail|@|網址|网址|https?:|www\./i, /書號|书号|ISBN|\bCIP\b|分類|分类/i];
/** What is none of it, however near it stands. */
const OTHER = /^(?:參考(?:書目|文獻|資料)|参考(?:书目|文献|资料)|(?:引用)?[書书]目|延伸閱讀|延伸阅读|references|bibliography|also by|works cited|謹?獻給|谨?献给|目[錄录次]|contents|(?:作者|譯者|译者|繪者|绘者)?(?:簡介|简介)|關於作者|关于作者|about the|for my\b|to my\b|題辭|题辞|鳴謝|鸣谢|致謝|致谢)/i;
/** Letters this many times as large as those of the imprint are a title. */
const TITLE = 1.3;

/** Whoever designed or drew a book, named on a page before its imprint. */
const CREDIT = /^\s*(?:封\s*面|封\s*底|書\s*衣|書\s*名\s*題\s*字|題\s*字|(?:書\s*籍|美\s*術|內\s*頁|內\s*文|版\s*面)?\s*(?:設\s*計|设\s*计|排\s*版)|裝\s*幀|装\s*帧|插\s*[圖图畫画]|繪\s*[圖畫]|攝\s*影|摄\s*影|校\s*對|校\s*对|(?:責\s*任\s*|執\s*行\s*|特\s*約\s*)?編\s*輯|cover|illustrat|photo|design)[^。！？]{0,12}?(?:[：:｜|／/—\s]|by\b)/i;
const CREDIT_LINES = 10;
const CREDIT_CHARS = 40;
/** Whether a page has nothing but such names. */
function areCredits(own: BookPara[]): boolean {
  const lines = linesOf(own).filter((line) => HAS_LETTERS.test(line));
  return lines.length > 0 && lines.length <= CREDIT_LINES && lines.every((line) => line.length <= CREDIT_CHARS && !/[。！？]/.test(line)) && lines.filter((line) => CREDIT.test(line)).length * 2 >= lines.length;
}

/** Whether the paragraphs of a page beside an imprint go on with it, null where there is no telling. */
function goesOn(own: BookPara[], imprint: BookPara[]): boolean | null {
  const lines = linesOf(own).filter((line) => HAS_LETTERS.test(line));
  if (!lines.length || lines.join("").length > CHARS || lines.some((line) => says(OTHER, line))) return false;
  const said = lines.filter((line) => says(GOES_ON, line)).length;
  if (!said) return false;
  const size = Math.max(...imprint.map((para) => para.size ?? 0));
  if (size && own.some((para) => (para.size ?? 0) > size * TITLE)) return said * 2 >= lines.length ? null : false;
  // One line that says so may be the address of a shop in a text.
  if (said * 2 >= lines.length && (said > 1 ? KINDS.filter((kind) => lines.some((line) => says(kind, line))).length > 1 : own[0]!.story === imprint[0]!.story)) return true;
  return said > 1 && said * 4 >= lines.length ? null : false;
}

/**
 * Finds the page with the book's imprint: a page of its own that has its number, and most of what else an imprint says.
 * A page beside it that has a title or is in the contents, by `isTaken`, is no part of it for sure.
 */
export function findImprint(paragraphs: BookPara[], isTaken: (index: number) => boolean = () => false): Imprint {
  const pages = new Map<number, number[]>();
  paragraphs.forEach(({ page }, index) => append(pages, page, index));
  const sure: number[] = [];
  const unsure: number[] = [];
  for (const [page, own] of pages) {
    const lines = linesOf(own.map((index) => paragraphs[index]!));
    if (!lines.some((line) => NUMBER.test(unspaced(line)))) continue;
    const signs = SIGNS.filter((sign) => lines.some((line) => says(sign, line))).length;
    const isApart = paragraphs[own[0]!]!.opensPage && own.at(-1)! - own[0]! === own.length - 1;
    const isShort = lines.join("").length <= CHARS;
    if (signs >= SURE && isApart && isShort) sure.push(page);
    else if (signs >= SURE - 1) unsure.push(page);
  }
  const [first] = sure;
  if (first === undefined || sure.length > 1) return { own: null, unsure: [...sure, ...unsure].sort((a, b) => a - b), beside: [] };
  const own = [...pages.get(first)!];
  const imprint = own.map((index) => paragraphs[index]!);
  const beside: number[] = [];
  for (const page of [first - 1, first + 1]) {
    const next = pages.get(page) ?? [];
    const said = next.map((index) => paragraphs[index]!);
    const isOn = next.length && said[0]!.opensPage ? (page < first && areCredits(said)) || goesOn(said, imprint) : false;
    if (isOn && !next.some(isTaken)) own.push(...next);
    else if (isOn !== false) beside.push(page);
  }
  return { own: new Set(own.sort((a, b) => a - b)), unsure: [], beside };
}

/** The paragraphs of a book's imprint, none when that is not certain. */
export const imprintOf = ({ paragraphs }: { paragraphs: BookPara[] }): Set<number> => findImprint(paragraphs).own ?? new Set();

/** The pages it is on. */
export const imprintPagesOf = (book: { paragraphs: BookPara[] }): Set<number> => new Set([...imprintOf(book)].map((index) => book.paragraphs[index]!.page));

/** What an imprint calls the book, whoever wrote it and its publisher, by the words before each on its line. */
export interface Named {
  /** Without its subtitle. */
  title?: string;
  subtitle?: string;
  /** The two as they are printed. */
  fullTitle?: string;
  author?: string;
  /** The name it puts its books out under, where it has one, or else the publisher without the person in charge; short, as books are listed by it. */
  publisher?: string;
  /** The company, where `publisher` is such a name. */
  company?: string;
  /** All that it goes by here, in full and short, any of which names it. */
  publisherNames?: string[];
  /** Those it names, where it has more than one. */
  publishers?: string[];
  /** When the ebook came out, such as 2026-12, or 2026-12-23 where the day is named; the date of the printed book is another. */
  date?: string;
}
/** What follows 出版 on a line that names no publisher: whoever is in charge, a place or a date. */
const NOT_PUBLISHER = "(?!日\\s*期|時\\s*間|时\\s*间|年\\s*份|地\\s*[點点區区]|人\\s|[經经]\\s*理|[總总]\\s*[監监編编]|(?:19|20)\\d\\d|[〇零○一二三四五六七八九]{4}\\s*年)";
const NAMES: Record<"title" | "author" | "publisher", RegExp> = {
  title: /^\s*[書书]\s*名\s*(?:[：:｜|／/]|—+|\s)\s*(\S.*)$/,
  author: /^\s*(?:原\s*)?(?:作\s*者|著\s*者)(?:\s*[／/]\s*\p{Script=Han}{2}(?=[\s：:]))?\s*(?:[：:｜|／/]|—+|\s)\s*(\S.*)$/u,
  // The record of a library has the place before a colon.
  publisher: new RegExp(`^\\s*出\\s*版\\s*(?:社|者|[發发]\\s*行|公\\s*司)?\\s*(?:[／/、及]\\s*(?:[發发]\\s*行|印\\s*刷|[製制]\\s*作)\\s*(?:者)?(?=[\\s：:｜|／/—]))?\\s*(?:[：:｜|／/]|—+|\\s)\\s*${NOT_PUBLISHER}([^\\s：:—][^：:]*)$`),
};

/** The month an ebook came out, on a line that says it is of one. */
const EBOOK = /^\s*[電电]\s*子\s*(?:[書书]|版)[^\d：:]{0,8}[：:｜|／/—\s]*((?:19|20)\d\d)\s*[年./-]\s*(1[0-2]|0?[1-9])(?!\d)(?:\s*[月./-]\s*(3[01]|[12]\d|0?[1-9])(?!\d))?/;

interface Line { text: string; size: number }
/** The name of whoever made the book, before which an imprint has its title without a label. */
const MAKER = /^(?:原?作者|著者|編著|编著|譯者|译者|author)/i;
/** So few lines stand above that. */
const HEAD_LINES = 6;
/** The number of a book in a series, as Life 003 or LF009. */
const SERIAL = /^[\p{Script=Latin}\s]*\p{N}+$/u;
/** The name of a series, whatever follows it on its line. */
const SERIES = /^.+?(?:書系|书系|叢書|丛书|系列)[】〕\]．·：:\s]*/u;
const JOINS = /(?:[—–─]+|[：:])\s*$/;
const HAN = /\p{Script=Han}/u;
/** Lines this near the size of the largest are as large. */
const AS_LARGE = 0.95;
/** Titles are set apart by room within them, which is none of their letters. */
const close = (text: string): string => text.replace(/\s+/g, " ").replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "").trim();

/** The title that stands above whoever made the book, the largest of what is there, null where there is none or more than one. */
function unlabelledTitle(lines: Line[]): { full: string; next?: string } | null {
  const end = lines.findIndex(({ text }) => MAKER.test(unspaced(text)));
  if (end < 1 || end > HEAD_LINES) return null;
  const isHan = HAN.test(lines[end]!.text);
  const above = lines.slice(0, end).map(({ text, size }) => ({ text: text.replace(SERIES, "").trim(), size }));
  const isTitle = ({ text }: Line): boolean => HAS_LETTERS.test(text) && !SERIAL.test(text) && (!isHan || HAN.test(text));
  const most = Math.max(0, ...above.filter(isTitle).map(({ size }) => size));
  const largest = above.filter((one) => isTitle(one) && one.size >= most * AS_LARGE);
  if (largest.length !== 1) return null;
  const at = above.indexOf(largest[0]!);
  const before = above[at - 1];
  if (before && isTitle(before) && JOINS.test(before.text)) return { full: `${before.text}${largest[0]!.text}` };
  const next = above[at + 1];
  return { full: largest[0]!.text, ...(next && isTitle(next) && { next: next.text }) };
}

/** The record of a library: the title, whoever made the book and how after a stroke, then the edition after a stop and two hyphens. */
const RECORD = /^\s*(\S.*?)\s*[/／]\s*[^/／]+?[作著編编譯译繪绘撰]\s*[.．]\s*[-—–]{1,2}\s*\S/;
/** What such a record is headed, which may stand on its line. */
const RECORD_HEAD = /^.*?(?:在版|[預预]行)[編编]目\s*(?:[（(]\s*CIP\s*[）)])?\s*(?:資料|资料|數據|数据)?\s*(?:[（(]\s*CIP\s*[）)])?[\s：:]*/i;
/** What parts a subtitle from its title. */
const SUBTITLE = /\s*(?:[—–─]{2,}|[：:])\s*/;
/** The title in such a record, where the imprint has it nowhere else. */
function recordedTitle(lines: Line[]): { full: string; next?: string } | null {
  const [full, ...others] = new Set(lines.flatMap(({ text }) => RECORD.exec(text.replace(RECORD_HEAD, ""))?.[1]?.replace(/\s*\[[^\]]*\]/g, "").split(/\s+[=＝]\s+/)[0]?.trim() || []));
  return full && !others.length ? { full } : null;
}
function titleIn(labelled: string[], lines: Line[]): Pick<Named, "title" | "subtitle" | "fullTitle"> {
  const found = labelled.length ? (labelled.length === 1 ? { full: labelled[0]!, next: undefined } : null) : unlabelledTitle(lines) ?? recordedTitle(lines);
  if (!found) return {};
  const full = close(found.full);
  const mark = SUBTITLE.exec(full);
  const [title, subtitle] = mark?.index ? [full.slice(0, mark.index), full.slice(mark.index + mark[0].length)] : [full, close(found.next ?? "")];
  return { title, ...(subtitle && { subtitle, fullTitle: mark?.index ? full : `${title}——${subtitle}` }) };
}

const BRAND = /^\s*品\s*牌\s*(?:[：:｜|／/]|—+|\s)\s*(\S.*)$/;
/** The same name in another language after it. */
const ASIDE = /\s*[（(][^）)\p{Script=Han}]*[）)]\s*$/u;
const COMPANY = /公司|出版|書[店局坊屋房]|书[店局坊屋房]|社$|作室|文化|文藝|文艺|集團|集团|基金|大學|大学|[教協协學学]會|协会|中心/;
const isPerson = (name: string): boolean => /^\p{Script=Han}{2,4}$/u.test(unspaced(name)) && !COMPANY.test(name);
/** The publishers of a line without the people beside them, all of them where it has only people. */
function withoutPeople(line: string): string {
  const names = line.split(/\s*[／/、；;]\s*/).filter(Boolean);
  const own = names.filter((name) => !isPerson(name));
  return own.length && own.length < names.length ? own.join("／") : line;
}

/** The same name in English after a Chinese one, which takes two words or stands after a whole name, as one word or a number may be part of it. */
const ENGLISH = /(?:(?<=[\p{Script=Han}）)])\s+(?=\p{Script=Latin}[^\s]*\s+\p{Script=Latin})|(?<=公司)\s*(?=\p{Script=Latin}))[^\p{Script=Han}]*$/u;
/** What kind of company it is. */
const LIMITED = /\s*(?:股份|責任|责任)?有限(?:責任|责任)?公司$/;
/** So few letters without that may be any name. */
const NAME_LEAST = 3;
/** What parts the names on a line, and not the words within one or in brackets. */
const BETWEEN = /(\s*(?:[／、；;]|(?<!\p{Script=Latin})\/|\/(?!\p{Script=Latin}))\s*)(?![^（(]*[）)])/u;
function shortName(name: string): string {
  const cut = name.replace(ENGLISH, "").replace(ASIDE, "").trim();
  // What is all in English has nothing to cut, its brackets being part of it.
  const own = /\p{Script=Han}/u.test(cut) ? cut : name;
  const short = own.replace(LIMITED, "").trim();
  return lettersOf(short).length < NAME_LEAST ? own : short;
}
/** The publishers of a line, and what stands before each. */
const namesOn = (line: string): { name: string; before: string }[] => {
  const parts = line.trim().split(BETWEEN);
  return parts.flatMap((name, at) => (at % 2 || !name.trim() ? [] : [{ name: name.trim(), before: parts[at - 1] ?? "" }]));
};
/** A line of them as books are listed by it, each once. */
const shortNames = (line: string): string => namesOn(line).map(({ name, before }) => ({ name: shortName(name), before }))
  .filter(({ name }, at, all) => all.findIndex((one) => one.name === name) === at).map(({ name, before }, at) => (at ? before : "") + name).join("");
/** All that may be given for it: the line as it is or short, and each of its names. */
const everyName = (line: string): string[] => [line, shortNames(line), ...namesOn(line).flatMap(({ name }) => [name, shortName(name)])];

/** What a book is called, by whom and from where, as its imprint has them, none of what it does not say or says in two ways. */
export function namedIn(book: { paragraphs: BookPara[] }): Named {
  const rows = [...imprintOf(book)].flatMap((index) => textOf(book.paragraphs[index]!).split("\n").map((text): Line => ({ text, size: book.paragraphs[index]!.size ?? 0 }))).filter(({ text }) => text.trim());
  const lines = rows.map(({ text }) => text);
  const said = (sign: RegExp): string[] => [...new Set(lines.flatMap((line) => sign.exec(line)?.[1]?.trim() ?? []))];
  const only = (found: string[]): string | undefined => (found.length === 1 ? found[0] : undefined);
  const publishers = [...new Set(said(NAMES.publisher).map(withoutPeople))];
  const [author, company, brand] = [only(said(NAMES.author)), only(publishers), only([...new Set(said(BRAND))])];
  const full = brand ?? company;
  const publisher = full && shortNames(full);
  const publisherNames = [...new Set([...(brand ? [brand] : []), ...publishers].flatMap(everyName))];
  const date = only([...new Set(lines.flatMap((line) => {
    const [, year, ...rest] = EBOOK.exec(line) ?? [];
    return year ? [[year, ...rest.flatMap((part) => part?.padStart(2, "0") ?? [])].join("-")] : [];
  }))]);
  return { ...titleIn(said(NAMES.title), rows), ...(author && { author }), ...(publisher && { publisher }), ...(publisherNames.length && { publisherNames }), ...(brand && company && shortNames(brand) !== shortNames(company) && { company }), ...(!brand && publishers.length > 1 && { publishers }), ...(date && { date }) };
}

/** What the chapter is called in the contents, as print seldom gives the page a title. */
export const imprintTitle = (language = "zh"): string => inLanguage(language, { hant: "版權頁", hans: "版权页", ja: "奥付", other: "Copyright" });

/** What a line says it is about, as 編輯 before a colon. */
const labelOf = (line: string): string => lettersOf(/^([^：:]{1,20})[：:]/.exec(line)?.[1] ?? "");
/** Two lines that begin with this many letters alike, and at least half of the shorter, say the same thing in two ways. */
const ALIKE = 4;

function isOfOne(a: string, b: string): boolean {
  if (labelOf(a) && labelOf(a) === labelOf(b)) return true;
  const [one, other] = [lettersOf(a), lettersOf(b)];
  let same = 0;
  while (same < Math.min(one.length, other.length) && one[same] === other[same]) same += 1;
  return same >= ALIKE && same * 2 >= Math.min(one.length, other.length);
}

/** What finds a piece of text wherever its lines break, a letter the PDF does not name being any. A number is found whole, not within another. */
const finder = (piece: string): RegExp => new RegExp(`${/^\p{N}/u.test(piece) ? "(?<!\\p{N})" : ""}${[...piece].map((letter) => (letter === UNNAMED ? "[^\\n]" : `[${letter}${UNNAMED}]`)).join("\\n?")}${/\p{N}$/u.test(piece) ? "(?!\\p{N})" : ""}`, "u");
/** Whether enough of its letters are named to tell anything by. */
const isTold = (line: string): boolean => lettersOf(line).length * 2 > lettersAndUnnamed(line).length;

/** What stands apart in a line, where each is long enough to be a text of its own and no label with its name. */
function columnsOf(line: string): string[] {
  const parts = line.split("\t");
  return parts.length > 1 && parts.every((part) => lettersOf(part).length >= ALIKE && !/[：:]$/.test(part.trim())) ? parts : [];
}

const TWO_NUMBERS = /(?<=\p{N})\s*[\s/／、|｜]\s*(?=\p{N})/u;

/** The lines that the other side has not, whichever order it has its own in and wherever it breaks them. */
function missingIn(lines: string[], others: string[]): string[] {
  // Two columns beside one another are read as one line, and are two.
  const own = [...others, ...others.flatMap(columnsOf)].map(lettersAndUnnamed).filter(isTold);
  // Two numbers beside one another are not one.
  const all = [...own, ...others.filter((line) => TWO_NUMBERS.test(line)).map((line) => line.split(TWO_NUMBERS).map(lettersAndUnnamed).join("\n"))].join("\n");
  const isThere = (piece: string): boolean => finder(piece).test(all);
  // One letter that is left of a line is what the two differ in, as the last of a number, unless it is a line of its own.
  const isRestThere = (rest: string): boolean => (rest.length > 1 ? isThere(rest) : !rest || own.includes(rest));
  const pieces = own.filter(({ length }) => length > 1).sort((a, b) => b.length - a.length).map((piece) => new RegExp(finder(piece), "gu"));
  return lines.filter((line) => {
    const words = lettersAndUnnamed(line);
    const parts = [columnsOf(line), TWO_NUMBERS.test(line) ? line.split(TWO_NUMBERS) : []].map((own) => own.map(lettersAndUnnamed));
    return isTold(words) && !isThere(words) && !parts.some((own) => own.length && own.every(isThere)) && !pieces.reduce((rest, piece) => rest.replace(piece, "\n"), words).split("\n").every(isRestThere);
  });
}

/** What a line says after its label. */
const withoutLabel = (line: string): string => (labelOf(line) ? line.slice(line.search(/[：:]/) + 1) : line);
/** Whether all that one line says is in the other, as where that has more after it. */
function isWithin(short: string, long: string): boolean {
  const own = lettersOf(withoutLabel(short));
  return own.length > 1 && own.length < lettersOf(long).length && finder(own).test(lettersOf(long));
}

/** What the imprint says differently in the two files, line by line. The title of the book may be a running head too, so `all`, with those, tells what print has. */
function imprintDiffers(here: string[], there: string[], all: string[]): { both: [string, string][]; onlyHere: string[]; onlyThere: string[] } {
  const [onlyHere, onlyThere] = [missingIn(here, all), missingIn(there, here)];
  const both: [string, string][] = [];
  const drop = (lines: string[], line: string): void => void (lines.includes(line) && lines.splice(lines.indexOf(line), 1));
  /** The line of the other side that says the same thing in another way, of all it has that this side has not word for word. */
  const pairOf = (line: string, first: string[], more: string[], own: string[]): string | undefined => {
    const others = more.filter((one) => !own.some((mine) => lettersOf(mine) === lettersOf(one)) && !both.some((pair) => pair.includes(one)));
    return first.find((one) => isOfOne(line, one)) ?? others.find((one) => isOfOne(line, one)) ?? [...first, ...others].find((one) => isWithin(line, one) || isWithin(one, line));
  };
  for (const line of [...onlyHere]) {
    const other = pairOf(line, onlyThere, there, here);
    if (other === undefined) continue;
    both.push([line, other]);
    drop(onlyHere, line);
    drop(onlyThere, other);
  }
  for (const line of [...onlyThere]) {
    const other = pairOf(line, [], here, there);
    if (other === undefined) continue;
    both.push([other, line]);
    drop(onlyThere, line);
  }
  return { both, onlyHere, onlyThere };
}

/** What a store or a library knows the book by: its numbers first, then its dates and editions. */
const WEIGHTY = [/ISBN|國際書號|国际书号|書號|书号|編號|编号|\bCat(?:alogue)?\b|\bNo\./i, /日期|版次|[初再]版|第.{1,3}版|(?:19|20)\d\d|\bedition\b/i];

/** A folio, with whatever stands around it. */
const FOLIO = /^\P{L}{1,6}$/u;

/** A printed line without the running heads and the folio that may stand in it, nothing where it has no more. */
function withoutHeads(line: string, heads: ReadonlySet<string>): string {
  const isAside = (part: string): boolean => FOLIO.test(part.trim()) || heads.has(lettersOf(part));
  const bare = lettersOf(line);
  // The two of them in one line, with or without room between.
  if (isAside(line) || [bare.replace(/^\p{N}{1,4}/u, ""), bare.replace(/\p{N}{1,4}$/u, "")].some((rest) => rest !== bare && heads.has(rest))) return "";
  const parts = line.split("\t");
  // Within a line, the title of the book is one of its words.
  if (parts.length > 1 && [parts[0]!, parts.at(-1)!].some((part) => heads.has(lettersOf(part)))) {
    while (parts.length && isAside(parts[0]!)) parts.shift();
    while (parts.length && isAside(parts.at(-1)!)) parts.pop();
  }
  return parts.join("\t");
}

/** What differs between the lines of the two files as the report has it, the weightiest first, null where print has none to read. `heads` are the letters of the running heads, which are no part of it. */
export function imprintRows(here: string[], there: string[], heads: ReadonlySet<string>): string[] | null {
  const written = (lines: string[]): string[] => lines.map((line) => line.replace(/[^\S\t]+/g, " ").trim()).filter((line) => HAS_LETTERS.test(line));
  const printed = written(there.map((line) => withoutHeads(line, heads)));
  if (!printed.length) return null;
  const { both, onlyHere, onlyThere } = imprintDiffers(written(here), printed, written(there));
  const said = (line: string): string => line.replaceAll("\t", " ");
  const weight = (row: string): number => {
    const at = WEIGHTY.findIndex((sign) => sign.test(row));
    return at < 0 ? WEIGHTY.length : at;
  };
  return [
    ...both.map(([own, other]) => `兩邊不同：INDD「${said(own)}」，PDF「${said(other)}」`),
    ...onlyHere.map((line) => `只在 INDD，已保留：「${said(line)}」`),
    ...onlyThere.map((line) => `只在 PDF，沒有放入：「${said(line)}」`),
  ].sort((a, b) => weight(a) - weight(b));
}
