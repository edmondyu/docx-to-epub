import type { PdfPictures, PdfSource } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import { mainOf } from "./lists.js";
import { hanOf, heightOf } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { knownFont } from "./styles.js";
import type { PrintFont } from "./types.js";

/** So many pages of text tell what a book is printed in. */
const PAGES = 8;
/** Letters this near to the size of the text are of it. */
const NEAR = 0.06;
/** Fewer letters than this tell nothing. */
const LETTERS = 200;
/** So large a share of them is what the text is printed in. */
const MOST = 0.7;
const NAMES: Partial<Record<PrintFont, string>> = { m: "明體（宋體）", g: "黑體", k: "楷體", f: "仿宋" };

const lengthOf = (text: string): number => hanOf(text).length;
/** What takes up most of what is counted, if it is enough to tell. */
function mostOf(counts: Map<PrintFont | null, number>): PrintFont | null {
  const all = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const most = mainOf(counts);
  return most && all >= LETTERS && counts.get(most)! >= MOST * all ? most : null;
}

/**
 * Tells of a book that is printed in another kind of font than its file has, as where a font was missing when the PDF was made.
 * `text` is the running text of the book, of `size`, and `drawn` has the names of the fonts by the page.
 */
export async function printFontItems(pdf: PdfSource, drawn: PdfPictures[], text: BookPara[], size: number, numberOf: (page: number) => number | null): Promise<ReportItem[]> {
  if (!drawn.some(({ fonts }) => fonts)) return [];
  const own = new Map<PrintFont | null, number>();
  const onPage = new Map<number, number>();
  for (const para of text) {
    if (para.size !== size) continue;
    const odd = [...(para.oddFonts?.values() ?? [])].reduce((sum, count) => sum + count, 0);
    if (odd) own.set(null, (own.get(null) ?? 0) + odd);
    for (const one of para.inlines) if (one.kind === "text") own.set(one.marks.font, (own.get(one.marks.font) ?? 0) + lengthOf(one.text));
    // A font whose name tells nothing is taken for that of a text.
    if (odd) own.set("m", (own.get("m") ?? 0) - odd);
    if (para.place) onPage.set(para.page, (onPage.get(para.page) ?? 0) + lengthOf(textOf(para)));
  }
  const inFile = mostOf(own);
  if (!inFile || !NAMES[inFile]) return [];
  const printed = new Map<PrintFont | null, number>();
  const pages = [...onPage].sort((a, b) => b[1] - a[1]).slice(0, PAGES).flatMap(([page]) => numberOf(page) ?? []).sort((a, b) => a - b);
  for (const number of pages) {
    const fonts = drawn[number - 1]?.fonts;
    if (!fonts) continue;
    for (const item of (await pdf.page(number)).items) {
      const letters = lengthOf(item.str);
      if (!letters || Math.abs(heightOf(item) / size - 1) > NEAR) continue;
      const font = knownFont((fonts[item.fontName ?? ""] ?? "").replace(/^[A-Z]{6}\+/, ""));
      printed.set(font, (printed.get(font) ?? 0) + letters);
    }
  }
  const inPrint = mostOf(printed);
  if (!inPrint || inPrint === inFile || !NAMES[inPrint]) return [];
  return [{ level: "yellow", code: "font-differs", pages, message: `正文的字體，INDD 是${NAMES[inFile]}，PDF 是${NAMES[inPrint]}，可能是匯出 PDF 時換了字型；EPUB 照 INDD，請核對` }];
}
