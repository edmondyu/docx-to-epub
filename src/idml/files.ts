import { parseXml } from "../docx/xml.js";
import type { PdfSource } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { readLayout } from "./layout.js";
import { openIdml } from "./package.js";
import { GRAM, gramsOf, lettersOf } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { excerptOn, textOf } from "./stories.js";
import { IdmlStyles } from "./styles.js";
import { folioOf } from "./types.js";

/** One of the files that a book was joined from, with the PDF it goes with. */
export interface BookFile {
  name: string;
  /** How many pages its PDF has. */
  pages: number;
  /** As `comparePair` found. */
  likeness?: number | null;
}

/** What tells whether an InDesign file and a PDF are of each other. */
export interface FilePair {
  /** The numbers of the InDesign file's pages, as it has them. */
  pages: string[];
  /** The share of its text that the PDF has, null where either has too little to tell. */
  likeness: number | null;
}

/** Text of fewer letters than this tells nothing of the two. */
const TELLING = 100;

/** Looks through an InDesign file and the PDF it is taken to be of, before the book is read. */
export async function comparePair({ idml, pdf }: { idml: Uint8Array; pdf: PdfSource }): Promise<FilePair> {
  const pkg = await openIdml(idml);
  const pages = readLayout(pkg, new IdmlStyles(pkg.styles, pkg.fonts, pkg.graphic)).pages.map(({ name }) => name);
  let printed = "";
  for (let number = 1; number <= pdf.numPages; number += 1) printed += lettersOf((await pdf.page(number)).items.map(({ str }) => str).join(""));
  const grams = gramsOf(printed);
  let [all, met] = [0, 0];
  for (const xml of pkg.stories.values()) for (const { textContent: text } of [...parseXml(xml).getElementsByTagName("Content")]) {
    // One that goes on over a line is there as well, since the letters are taken without what parts them.
    const letters = lettersOf(text!);
    for (let at = 0; at + GRAM <= letters.length; at += GRAM) {
      all += GRAM;
      if (grams.has(letters.slice(at, at + GRAM))) met += GRAM;
    }
  }
  return { pages, likeness: all < TELLING || printed.length < TELLING ? null : met / all };
}

const lastOf = <T>(all: T[], is: (one: T) => boolean): number => all.reduce((last, one, at) => (is(one) ? at : last), -1);

/** What a paragraph ends with, whatever stands after it. */
const ENDED = /[。．.！？!?：:；;…⋯」』”"’'）)】》〉—─~～*＊]\s*$/;
/** A line shorter than this, as a name or a date, ends without a sign. */
const LONG = 20;

/** Tells of the files whose last paragraph has no end, as it may go on in the next, where the book has it as two. */
export function fileEndItems(paragraphs: BookPara[], levels: number[], files: BookFile[], numberOf: (page: number) => number | null): ReportItem[] {
  let last = 0;
  const open = files.slice(0, -1).flatMap(({ pages }) => {
    last += pages;
    const at = lastOf(paragraphs, (para) => !para.isPicture && !para.isCaption && para.table === null && textOf(para).trim() !== "" && (numberOf(para.page) ?? Infinity) <= last);
    const [own, next] = [paragraphs[at], paragraphs[at + 1]];
    return own && next && !levels[at] && !levels[at + 1] && lettersOf(textOf(own)).length >= LONG && !ENDED.test(textOf(own)) ? [own] : [];
  });
  if (!open.length) return [];
  return [{
    level: "yellow", code: "file-end-open", message: `有 ${open.length} 份檔案的最後一段沒有句末標點，可能和下一份檔案的第一段是同一段；EPUB 沒有接合，請核對`,
    detail: open.map((para) => excerptOn(numberOf(para.page), para)).join("\n"), pages: open.flatMap(({ page }) => numberOf(page) ?? []),
  }];
}

/** A PDF with less than this of the text of its InDesign file is of another. */
const ANOTHER = 0.5;

/** Tells of the files whose PDF is of something else, which the text of the whole book would not show. */
export function filePairItems(files: BookFile[]): ReportItem[] {
  const wrong = files.filter(({ likeness }) => typeof likeness === "number" && likeness < ANOTHER);
  if (!wrong.length) return [];
  return [{ level: "red", code: "file-pair-differs", message: `有 ${wrong.length} 份 INDD 和所配的 PDF 文字大部分不同，請返回檢查配對`, detail: wrong.map(({ name }) => name).join("\n") }];
}

/** Which of the files each page of the joined PDFs is of. */
export const fileOfPage = (files: BookFile[]): ((number: number) => number) => {
  const ends = files.map((_, i) => files.slice(0, i + 1).reduce((sum, { pages }) => sum + pages, 0));
  return (number) => ends.findIndex((end) => number <= end);
};

/** The pages in turns from each file, so that a limit on how many are taken falls on all of them alike. */
export function inTurns(numbers: number[], files: BookFile[]): number[] {
  if (files.length < 2) return numbers;
  const fileOf = fileOfPage(files);
  const seen = new Map<number, number>();
  const turns = numbers.map((number) => {
    const turn = seen.get(fileOf(number)) ?? 0;
    seen.set(fileOf(number), turn + 1);
    return { number, turn };
  });
  return turns.sort((a, b) => a.turn - b.turn || a.number - b.number).map(({ number }) => number);
}

/** For each page of the joined PDFs the file it is of and the number printed on it, null where InDesign has no such page. */
export function pagesOfFiles({ files, print, layout, match }: Pick<IdmlBook, "files" | "print" | "layout" | "match">): Map<number, { file: string; page: string | null }> {
  const fileOf = fileOfPage(files);
  const out = new Map<number, { file: string; page: string | null }>();
  print.forEach(({ number }, at) => {
    const file = files[fileOf(number)];
    const own = layout.pages[at - match.offset];
    if (file && !out.has(number)) out.set(number, { file: file.name, page: own && !own.isAdded ? folioOf(own) : null });
  });
  return out;
}
