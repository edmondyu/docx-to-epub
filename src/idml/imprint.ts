import { append } from "./lists.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";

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
