import type { ReportItem } from "../types.js";
import { append, pagesOf } from "./lists.js";
import { readable } from "./colours.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { BookBoxes } from "./boxes.js";

/** So many lines in columns are rows of a table, each no longer than this and parted by a tab or the space between frames. */
const ROWS = 3;
const ROW_CHARS = 80;

/** Whether a colour is neither black nor a grey nor the paper's, by the name InDesign gives it. */
export function isColour(name: string): boolean {
  const own = name.replace(/^Color\//, "");
  if (!own || own === "Black" || own === "Paper" || /^(?:Swatch|\$ID)/.test(own)) return false;
  // So much black hides the other inks.
  if (Number(/K=([\d.]+)/.exec(own)?.[1]) >= 90) return false;
  const [c, m, y] = (/C=([\d.]+) M=([\d.]+) Y=([\d.]+)/.exec(own) ?? []).slice(1).map(Number);
  const [r, g, b] = (/R=(\d+) G=(\d+) B=(\d+)/.exec(own) ?? []).slice(1).map(Number);
  if (r !== undefined) return !(r === g && g === b);
  // A mix of all three inks alike is a grey.
  return c === undefined || Math.max(c, m!, y!) - Math.min(c, m!, y!) > 10;
}

/** The colour of a title as the book has it, null where it has none that can be read. */
export const titleColour = ({ colours = [] }: BookPara, book: Pick<IdmlBook, "colours">): string | null => (colours.length === 1 ? readable(book.colours.get(colours[0]!)) : null);

/** The pages with tables, or with rows of text set in columns one after another. */
function tabledPages(text: BookPara[]): number[] {
  const pages: number[] = [];
  let rows: BookPara[] = [];
  for (const para of [...text, null]) {
    if (para && para.table !== null) pages.push(para.page);
    const own = para && textOf(para).trim();
    const isRow = para && own && (para.columnsAt || para.inlines.some(({ kind }) => kind === "gap")) && own.length <= ROW_CHARS;
    if (!isRow || (rows.length && rows[0]!.story !== para.story)) {
      // Words with what they mean, or years with what happened, are a list of pairs.
      const isTable = rows.some((row) => (row.columnsAt?.length ?? 0) + row.inlines.filter(({ kind }) => kind === "gap").length > 1);
      if (rows.length >= ROWS && isTable) pages.push(...rows.map(({ page }) => page));
      rows = [];
    }
    if (isRow) rows.push(para);
  }
  return pages;
}

/** Tells where print sets text apart in a way the EPUB does not have. */
export function unkeptItems(book: Pick<IdmlBook, "paragraphs" | "contents" | "print" | "match" | "usual" | "colours">, isTitle: (index: number) => boolean, imprint: ReadonlySet<number>, boxes: BookBoxes): ReportItem[] {
  const { paragraphs, contents, print, match, usual } = book;
  const numberOf = (page: number): number => print[page + match.offset]?.number ?? 0;
  const text = paragraphs.filter((para, index) => !contents.has(index) && !imprint.has(index) && !isTitle(index) && !para.isPicture && textOf(para).trim());
  const found = new Map<string, number[]>();
  const tell = (what: string, page: number): void => append(found, what, numberOf(page));
  for (const page of boxes.pages) if (!boxes.made.some((own) => own.some((para) => para.page === page))) tell("有底色、框線或上下線的方框", page);
  for (const para of text) {
    const { rules, isShaded } = para.look;
    if (isShaded) tell("段落底色", para.page);
    if (rules.above || rules.below || (rules.right && !rules.left)) tell("段落的上下線或右邊線", para.page);
    if (para.colours?.some((colour) => isColour(colour) && colour !== usual.colour)) tell("有顏色的文字（EPUB 一律用深色字）", para.page);
  }
  for (const page of tabledPages(text)) tell("表格或分欄的文字（欄與欄之間只有空格）", page);
  paragraphs.forEach((para, index) => {
    if (isTitle(index) && !contents.has(index) && para.colours?.some(isColour) && !titleColour(para, book)) tell("標題的顏色（太淺或多於一種，EPUB 用深色字）", para.page);
  });
  // Once is enough for what the whole book has.
  if (isColour(usual.colour) && text.length) tell("整本書正文的顏色（EPUB 一律用深色字），由這頁起", text[0]!.page);
  if (!found.size) return [];
  const lines = [...found].flatMap(([what, all]) => {
    const pages = pagesOf(all.filter(Boolean));
    return pages.length ? [`${what}：PDF 第 ${pages.join("、")} 頁`] : [];
  });
  return [{
    level: "yellow", code: "format-not-kept", message: "有些印刷格式沒有放入 EPUB，文字沒有遺漏，請按頁碼核對是否影響閱讀",
    detail: lines.join("\n"), pages: pagesOf([...found.values()].flat().filter(Boolean)),
  }];
}
