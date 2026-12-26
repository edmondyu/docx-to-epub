import { tocEntries } from "../epub/nav.js";
import { PANGU, fixMeta, outlineOf, packageBook } from "../finish.js";
import { mergeReport } from "../report.js";
import type { PdfSource } from "../tables/pdf.js";
import type { BlankLines, BookMeta, BuildInput, ImageProcessor, OutlineEntry, ReportItem, StructureLabel } from "../types.js";
import { capturePictures, piecesOf } from "./capture.js";
import { buildIdmlChapters, type IdmlOptions } from "./chapters.js";
import { checkIdml } from "./check.js";
import { skippedItems, strayItems } from "./pictures.js";
import { areaOf, overlap, shifted } from "./layout.js";
import { cutOpeners, cutTitlePages } from "./openers.js";
import { cutPlates, type JudgedPage } from "./plates.js";
import type { IdmlBook } from "./read.js";
import { cutTables } from "./tables.js";
import type { Box, LeftOut } from "./types.js";
import { untoldItems, type Mark } from "./untold.js";
import { uprightPdf } from "./upright.js";

export interface IdmlBuildInput {
  /** What `readIdml` made of the files. */
  book: IdmlBook;
  pdf: PdfSource;
  cover?: BuildInput["cover"];
  meta: BookMeta;
  /** AI or editor calls on paragraphs, by `IdmlBook.infos`, overriding the levels suggested. */
  structure?: StructureLabel[];
  /** Pages of `pageToJudge` with what a model replied; the pictures of pages not here are left out and listed. */
  judged?: JudgedPage[];
  options?: Omit<IdmlOptions, "pangu" | "language" | "plates" | "designs"> & {
    /** Whether pages designed as a whole around their titles have the titles as text, their pictures beside, and not a picture of the page. */
    hasTextOpeners?: boolean;
    autolink?: boolean;
    /** Spaces between Chinese and Latin text; on unless false. */
    pangu?: boolean;
  };
  onPicture?: (done: number, total: number) => void;
}

export interface IdmlBuildResult {
  epub: Uint8Array;
  report: ReportItem[];
  /** The pages of the EPUB that are in its table of contents. */
  outline: OutlineEntry[];
  /** All of its table of contents, as deep as each entry stands there. */
  contents: OutlineEntry[];
  blankLines: BlankLines[];
  /** The text of the file the EPUB lacks, and why. */
  leftOut: LeftOut[];
  counts: { pictures: number; skipped: number; notes: number };
}

/** But for text past its frame, which is told of story by story when the book is read. */
const REASONS: Record<Exclude<LeftOut["reason"], "overset">, string> = {
  master: "主版頁（書眉、頁碼）",
  hidden: "隱藏或不列印",
  pasteboard: "版面以外",
  "no-frame": "沒有放在任何一頁",
  "not-in-pdf": "PDF 沒有的頁（例如書衣）",
  "running-head": "書眉和頁碼",
  "endnote-story": "尾註框內、註釋以外的文字",
  contents: "印刷目次",
  "note-number": "手打的註釋號碼",
  "note-title": "手打註釋的標題，註釋已轉成註腳",
  "in-picture": "圖內文字，已寫入圖片說明",
  "title-ornament": "標題各部份之間的裝飾符號",
};
/** Those someone may want in the book after all. */
const ASKED = new Set<LeftOut["reason"]>(["hidden", "pasteboard", "no-frame", "not-in-pdf", "endnote-story"]);
const LINE = 60;
/** A picture in place of a letter is smaller than this, in points. */
const LETTER_MAX = 24;

function leftOutItems(leftOut: LeftOut[]): ReportItem[] {
  return (Object.keys(REASONS) as (keyof typeof REASONS)[]).flatMap((reason): ReportItem[] => {
    const own = leftOut.filter((one) => one.reason === reason);
    if (!own.length) return [];
    const chars = own.reduce((sum, { text }) => sum + text.length, 0);
    const lines = [...new Set(own.map(({ page, text }) => `${page === null ? "" : `INDD 第 ${page} 頁：`}${text.replace(/\s+/g, " ").slice(0, LINE)}`))];
    return [{
      level: ASKED.has(reason) ? "yellow" : "green",
      code: `left-out-${reason}`,
      message: `沒有放入 EPUB：${REASONS[reason]}，共 ${own.length} 段 ${chars} 字${ASKED.has(reason) ? "，請確認" : ""}`,
      detail: lines.join("\n"),
    }];
  });
}

/** Builds the EPUB of a book read by `readIdml`, with its report. */
export async function buildIdmlWith(input: IdmlBuildInput, processor: ImageProcessor): Promise<IdmlBuildResult> {
  const { book, options = {} } = input;
  const read = withoutContentsPictures(book);
  const pdf = uprightPdf(input.pdf);
  const meta = fixMeta(input.meta);
  const pictures = await picturesOf(book, () => capturePictures(read, pdf, processor, input.onPicture));
  const structure = input.structure ?? [];
  const roles = new Map(structure.map(({ index, role }) => [index, role]));
  const levels = new Map(book.infos.map(({ index, headingLevel }) => [index, headingLevel as number]));
  for (const [index, role] of roles) levels.set(index, role === "body" ? 0 : Number(role[1]));
  for (const [first, second] of book.joined) levels.set(second, levels.get(first) ?? 0);
  const titles = new Set(book.infos.filter(({ index, headingLevel }) => (roles.has(index) ? roles.get(index) !== "body" : headingLevel > 0)).map(({ index }) => index));
  const tabled = await cutTables(book, pdf, processor, titles, pictures.images.size);
  const pictured = new Set(tabled.plates.flatMap(({ words }) => words));
  const design = options.hasTextOpeners ? { openers: [], report: [] } : await cutOpeners(book, pdf, processor, (index) => levels.get(index) ?? 0, meta.title, pictures.images.size + tabled.plates.length);
  const front = await cutTitlePages(book, pdf, processor, titles, meta, pictures.images.size + tabled.plates.length + design.openers.length);
  const designed = new Set([...design.openers.flatMap(({ pages }) => pages), ...front.plates.map(({ page }) => page)]);
  // The pictures on a page that goes in as one are seen there.
  const shown = { ...read, pictures: new Map([...read.pictures].filter(([, { page }]) => !designed.has(page))) };
  const images = new Map([...pictures.images].filter(([id]) => shown.pictures.has(id)));
  const settled = new Set([...front.alone, ...design.openers.flatMap(({ number, isAlone }) => (isAlone ? [number] : []))]);
  const judged = (input.judged ?? []).filter(({ page }) => !settled.has(page.number));
  const framed = [...shown.pictures].flatMap(([id, one]) => (images.has(id) ? [one] : []));
  const chosen = await cutPlates(book, pdf, processor, judged, titles, pictures.images.size + tabled.plates.length + design.openers.length + front.plates.length, { tables: tabled.plates, framed });
  /** Where on its page of the PDF something is. */
  const printedAt = (one: { page: number; box: Box }): Mark => {
    const { number, left, top } = book.print[one.page + book.match.offset]!;
    return { number, box: shifted(one.box, left, top) };
  };
  const isOnDesign = (one: { page: number; box: Box }): boolean => {
    const { number, box } = printedAt(one);
    return [...design.openers, ...front.plates.map(printedAt)].some((own) => own.number === number && overlap(own.box, box) > 0.5 * areaOf(box));
  };
  const plates = [...tabled.plates, ...front.plates, ...chosen.plates.filter((one) => !isOnDesign(one))];
  const built = buildIdmlChapters(book, meta.title, structure, images, { ...options, plates, designs: design.openers, pangu: options.pangu === false ? undefined : PANGU, language: meta.lang });
  const { epub, report: finished } = await packageBook({
    meta, chapters: built.chapters, images: built.images, cover: input.cover, dominantFont: built.dominantFont, css: built.css, autolink: options.autolink !== false, processor,
  });
  const check = await checkIdml(book.data, epub, built.leftOut, book.typedNotes);
  // What a model settled is told of in its own words.
  const isOpen = ({ number }: { number: number | null }): boolean => number === null || !(chosen.settled.has(number) || settled.has(number));
  const skipped = book.skipped.filter(isOpen);
  const inBook = [...design.openers, ...plates.filter(({ isImageOnly }) => !isImageOnly), ...[...shown.pictures].flatMap(([id, one]) => (images.has(id) && !one.isUnderCaption ? piecesOf(book, one) : []))].map((one) => ("number" in one ? one : printedAt(one)));
  /** What is in a picture is seen there. */
  const isUntold = ({ number, box }: Mark): boolean => !inBook.some((one) => one.number === number && overlap(one.box, box) > 0.5 * areaOf(box));
  // One among the words is told of with them.
  const amongWords = new Set(built.report.flatMap(({ code, pages }) => (code === "picture-in-text" ? (pages ?? []) : [])));
  const isAmongWords = ({ number, box }: Mark): boolean => amongWords.has(number) && Math.max(box.x1 - box.x0, box.y1 - box.y0) < LETTER_MAX;
  const told = new Set(chosen.report.flatMap(({ code, pages }) => (code === "small-decoration" ? (pages ?? []) : [])));
  const report = mergeReport(check.report, strayItems(book.stray.filter(isOpen)), book.report, tableItems(book, pictured), tabled.report, front.report, design.report, built.report, pictures.report, skippedItems(skipped), chosen.report, untoldItems(book.lettering.filter(isUntold), book.ornaments.filter((one) => isUntold(one) && !told.has(one.number) && !isAmongWords(one))), orderItems(shown, images), leftOutItems(built.leftOut), finished);
  return {
    epub, report, outline: outlineOf(built.chapters), contents: tocEntries(built.chapters).map(({ href, title, depth }) => ({ file: href, level: depth, title })), blankLines: built.blankLines, leftOut: built.leftOut,
    counts: { pictures: images.size + plates.length + design.openers.length, skipped: skipped.length + chosen.unsure + shown.pictures.size - images.size, notes: check.notes },
  };
}

type Pictures = Awaited<ReturnType<typeof capturePictures>>;
const captured = new WeakMap<IdmlBook, Promise<Pictures>>();

/** The pictures of a book, cut out once however often it is built, as that takes longest and no choice changes them. */
function picturesOf(book: IdmlBook, capture: () => Promise<Pictures>): Promise<Pictures> {
  const known = captured.get(book);
  if (known) return known;
  const own = capture();
  captured.set(book, own);
  own.catch(() => captured.delete(book));
  return own;
}

/** The pictures among the printed list of contents go with it. */
function withoutContentsPictures(book: IdmlBook): IdmlBook {
  const gone = new Set([...book.contents].flatMap((index) => book.paragraphs[index]!.inlines.flatMap((one) => (one.kind === "graphic" ? [one.id] : []))));
  return { ...book, pictures: new Map([...book.pictures].filter(([id]) => !gone.has(id))) };
}

/** Print shows several pictures at once, but an EPUB one after another. */
function orderItems({ pictures, print, match }: IdmlBook, images: Map<string, unknown>): ReportItem[] {
  const counts = new Map<number, number>();
  for (const [id, { page }] of pictures) if (images.has(id)) counts.set(page, (counts.get(page) ?? 0) + 1);
  // The halves of a spread are one page of the PDF, but which of them comes first is known.
  const totals = new Map<number, number>();
  const unsure = new Set<number>();
  for (const [page, count] of [...counts].sort(([a], [b]) => a - b)) {
    const { number } = print[page + match.offset]!;
    totals.set(number, (totals.get(number) ?? 0) + count);
    if (count > 1) unsure.add(number);
  }
  const several = [...totals].filter(([number]) => unsure.has(number));
  if (!several.length) return [];
  return [{
    level: "yellow", code: "picture-order", message: `有 ${several.length} 頁多於一張圖片，先後次序和圖說位置按版面推斷，請核對`,
    detail: several.map(([number, count]) => `PDF 第 ${number} 頁：${count} 張`).join("\n"), pages: several.map(([number]) => number),
  }];
}

function tableItems({ paragraphs, layout, print, match }: IdmlBook, pictured: ReadonlySet<number>): ReportItem[] {
  const tables = new Map<number, { page: number; text: string }>();
  for (const [index, { table, page, inlines }] of paragraphs.entries()) {
    if (table === null || pictured.has(index) || tables.has(table)) continue;
    tables.set(table, { page, text: inlines.map((one) => (one.kind === "text" ? one.text : " ")).join("").trim() });
  }
  if (!tables.size) return [];
  const own = [...tables.values()].map(({ page, text }) => ({ number: print[page + match.offset]?.number, name: layout.pages[page]!.name, text }));
  return [{
    level: "yellow", code: "tables-as-text", message: `有 ${own.length} 個表格，格內文字已逐行輸出，沒有表格線，請核對次序`,
    detail: own.map(({ number, name, text }) => `${number ? `PDF 第 ${number} 頁` : `INDD 第 ${name} 頁`}：${text.slice(0, 30)}`).join("\n"),
    pages: own.flatMap(({ number }) => number ?? []),
  }];
}
