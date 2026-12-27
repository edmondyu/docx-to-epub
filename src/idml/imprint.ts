import { HAS_LETTERS, lettersOf } from "../text/letters.js";
import { append } from "./lists.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { lettersAndUnnamed, UNNAMED } from "./unnamed.js";

/** What only a book's imprint says together; one of them alone may be in an advertisement or a list of sources. */
const NUMBER = /ISBN|國際書號|国际书号/i;
/** A line in plain letters with none set apart, as I Ｓ Ｂ Ｎ is ISBN. */
const plain = (line: string): string => line.normalize("NFKC").replace(/\s/g, "");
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
}

/** Finds the page with the book's imprint: a page of its own that has its number, and most of what else an imprint says. */
export function findImprint(paragraphs: BookPara[]): Imprint {
  const pages = new Map<number, number[]>();
  paragraphs.forEach(({ page }, index) => append(pages, page, index));
  const sure: number[] = [];
  const unsure: number[] = [];
  for (const [page, own] of pages) {
    const lines = own.flatMap((index) => textOf(paragraphs[index]!).split("\n")).map((line) => line.trim()).filter(Boolean);
    if (!lines.some((line) => NUMBER.test(plain(line)))) continue;
    const signs = SIGNS.filter((sign) => lines.some((line) => sign.test(line) || sign.test(plain(line)))).length;
    const isApart = paragraphs[own[0]!]!.opensPage && own.at(-1)! - own[0]! === own.length - 1;
    const isShort = lines.join("").length <= CHARS;
    if (signs >= SURE && isApart && isShort) sure.push(page);
    else if (signs >= SURE - 1) unsure.push(page);
  }
  if (sure.length === 1) return { own: new Set(pages.get(sure[0]!)), unsure: [] };
  return { own: null, unsure: [...sure, ...unsure].sort((a, b) => a - b) };
}

/** The paragraphs of a book's imprint, none when that is not certain. */
export const imprintOf = ({ paragraphs }: { paragraphs: BookPara[] }): Set<number> => findImprint(paragraphs).own ?? new Set();

/** What the chapter is called in the contents, as print seldom gives the page a title. */
export function imprintTitle(language = "zh"): string {
  if (/^zh\b/i.test(language)) return /hans|cn|sg/i.test(language) ? "版权页" : "版權頁";
  return /^ja\b/i.test(language) ? "奥付" : "Copyright";
}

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

/** What finds a piece of text, a letter the PDF does not name being any. */
const finder = (piece: string): RegExp => new RegExp([...piece].map((letter) => (letter === UNNAMED ? "." : `[${letter}${UNNAMED}]`)).join(""), "gu");
/** Whether enough of its letters are named to tell anything by. */
const isTold = (line: string): boolean => lettersOf(line).length * 2 > lettersAndUnnamed(line).length;

/** What stands apart in a line, where each is long enough to be a text of its own and no label with its name. */
function columnsOf(line: string): string[] {
  const parts = line.split("\t");
  return parts.length > 1 && parts.every((part) => lettersOf(part).length >= ALIKE && !/[：:]$/.test(part.trim())) ? parts : [];
}

/** The lines that the other side has not, whichever order it has its own in and wherever it breaks them. */
function missingIn(lines: string[], others: string[]): string[] {
  // Two columns beside one another are read as one line, and are two.
  const own = [...others, ...others.flatMap(columnsOf)].map(lettersAndUnnamed).filter(isTold);
  const all = own.join("");
  const isThere = (piece: string): boolean => finder(piece).test(all);
  // One letter that is left of a line is what the two differ in, as the last of a number, unless it is a line of its own.
  const isRestThere = (rest: string): boolean => (rest.length > 1 ? isThere(rest) : !rest || own.includes(rest));
  const pieces = own.filter(({ length }) => length > 1).sort((a, b) => b.length - a.length).map(finder);
  return lines.filter((line) => {
    const words = lettersAndUnnamed(line);
    const columns = columnsOf(line).map(lettersAndUnnamed);
    return isTold(words) && !isThere(words) && !(columns.length && columns.every(isThere)) && !pieces.reduce((rest, piece) => rest.replace(piece, "\n"), words).split("\n").every(isRestThere);
  });
}

/** What the imprint says differently in the two files, line by line. */
function imprintDiffers(here: string[], there: string[]): { both: [string, string][]; onlyHere: string[]; onlyThere: string[] } {
  const [onlyHere, onlyThere] = [missingIn(here, there), missingIn(there, here)];
  const both: [string, string][] = [];
  for (const line of [...onlyHere]) {
    const other = onlyThere.find((one) => isOfOne(line, one)) ?? there.find((one) => isOfOne(line, one) && !here.some((own) => lettersOf(own) === lettersOf(one)));
    if (other === undefined) continue;
    both.push([line, other]);
    onlyHere.splice(onlyHere.indexOf(line), 1);
    if (onlyThere.includes(other)) onlyThere.splice(onlyThere.indexOf(other), 1);
  }
  return { both, onlyHere, onlyThere };
}

/** What a store or a library knows the book by: its numbers first, then its dates and editions. */
const WEIGHTY = [/ISBN|國際書號|国际书号|書號|书号|編號|编号|\bCat(?:alogue)?\b|\bNo\./i, /日期|版次|[初再]版|第.{1,3}版|(?:19|20)\d\d|\bedition\b/i];

/** What differs between the lines of the two files as the report has it, the weightiest first, null where print has none to read. `isAside` tells what of print is no part of it. */
export function imprintRows(here: string[], there: string[], isAside: (line: string) => boolean): string[] | null {
  const written = (lines: string[]): string[] => lines.map((line) => line.replace(/[^\S\t]+/g, " ").trim()).filter((line) => HAS_LETTERS.test(line));
  const printed = written(there);
  if (printed.every(isAside)) return null;
  const { both, onlyHere, onlyThere } = imprintDiffers(written(here), printed);
  const said = (line: string): string => line.replaceAll("\t", " ");
  const weight = (row: string): number => {
    const at = WEIGHTY.findIndex((sign) => sign.test(row));
    return at < 0 ? WEIGHTY.length : at;
  };
  return [
    ...both.map(([own, other]) => `兩邊不同：INDD「${said(own)}」，PDF「${said(other)}」`),
    ...onlyHere.map((line) => `只在 INDD，已保留：「${said(line)}」`),
    ...onlyThere.filter((line) => !isAside(line)).map((line) => `只在 PDF，沒有放入：「${said(line)}」`),
  ].sort((a, b) => weight(a) - weight(b));
}
