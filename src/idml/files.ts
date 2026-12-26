import type { PdfSource } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { readLayout } from "./layout.js";
import { openIdml } from "./package.js";
import { GRAM, gramsOf, lettersOf } from "./print.js";
import type { BookPara } from "./read.js";
import { excerptOn, textOf } from "./stories.js";
import { IdmlStyles } from "./styles.js";

/** What tells whether an InDesign file and a PDF are of each other. */
export interface FilePair {
  /** The numbers of the InDesign file's pages, as it has them. */
  pages: string[];
  /** The share of its text that the PDF has, null where either has too little to tell. */
  likeness: number | null;
}

/** Text of fewer letters than this tells nothing of the two. */
const TELLING = 100;
const CONTENT = /<Content>([^<]+)<\/Content>/g;

/** Looks through an InDesign file and the PDF it is taken to be of, before the book is read. */
export async function comparePair({ idml, pdf }: { idml: Uint8Array; pdf: PdfSource }): Promise<FilePair> {
  const pkg = await openIdml(idml);
  const pages = readLayout(pkg, new IdmlStyles(pkg.styles, pkg.fonts)).pages.map(({ name }) => name);
  let printed = "";
  for (let number = 1; number <= pdf.numPages; number += 1) printed += lettersOf((await pdf.page(number)).items.map(({ str }) => str).join(""));
  const grams = gramsOf(printed);
  let [all, met] = [0, 0];
  for (const xml of pkg.stories.values()) for (const [, text] of xml.matchAll(CONTENT)) {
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
export function fileEndItems(paragraphs: BookPara[], levels: number[], files: number[], numberOf: (page: number) => number | null): ReportItem[] {
  let last = 0;
  const open = files.slice(0, -1).flatMap((count) => {
    last += count;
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
