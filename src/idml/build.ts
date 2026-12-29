import { tocEntries } from "../epub/nav.js";
import { PANGU, fixMeta, outlineOf, packageBook } from "../finish.js";
import { mergeReport } from "../report.js";
import type { PdfSource } from "../tables/pdf.js";
import { cutAdverts } from "./adverts.js";
import type { BlankLines, BookMeta, BuildInput, ImageProcessor, OutlineEntry, ReportItem } from "../types.js";
import { capturePictures, flawItems, lyingItems, piecesOf, type Captured } from "./capture.js";
import { buildIdmlChapters, type IdmlOptions } from "./chapters.js";
import { checkIdml } from "./check.js";
import { levelsOf, type IdmlLabel } from "./headings.js";
import { pagesToJudge } from "./candidates.js";
import { skippedItems, strayItems } from "./pictures.js";
import { cutOpeners, cutTitlePages } from "./openers.js";
import { cutDiagrams } from "./diagrams.js";
import { flowCaptions, labelsOver } from "./flow-captions.js";
import { cutPlates, type JudgedPage } from "./plates.js";
import { marginItems, sideItems, type IdmlBook } from "./read.js";
import { onSpread, scatteredItems } from "./scattered.js";
import { textOf } from "./stories.js";
import { bookTitlesIn } from "./title-page.js";
import { cutTableItems, cutTables } from "./tables.js";
import type { LeftOut } from "./types.js";
import { imprintOf } from "./imprint.js";
import { pagesOf } from "./lists.js";
import { unplacedItems, unplacedWords } from "./unplaced.js";
import { isWithin, printedAt, untoldItems, type Mark } from "./untold.js";
import { areaOf, boxOn, overlap } from "./layout.js";
import { uprightPdf } from "./upright.js";

export interface IdmlBuildInput {
  /** What `readIdml` made of the files. */
  book: IdmlBook;
  pdf: PdfSource;
  cover?: BuildInput["cover"];
  meta: BookMeta;
  /** AI or editor calls on paragraphs, by `IdmlBook.infos`, overriding the levels suggested. */
  structure?: IdmlLabel[];
  /** Pages of `pageToJudge` with what a model replied; the pictures of pages not here are left out and listed. */
  judged?: JudgedPage[];
  options?: Omit<IdmlOptions, "pangu" | "language" | "plates" | "designs"> & {
    /** Whether pages designed as a whole around their titles have the titles as text, their pictures beside, and not a picture of the page. */
    hasTextOpeners?: boolean;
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
  /** The pictures put in, those among them that are pages which open chapters, the pictures left out, and the notes. */
  counts: { pictures: number; openers: number; skipped: number; notes: number };
}

/** But for text past its frame, which is told of story by story when the book is read. */
const REASONS: Record<Exclude<LeftOut["reason"], "unpainted" | "overset" | "no-glyph">, string> = {
  master: "主版頁（書眉、頁碼）",
  hidden: "隱藏或不列印",
  pasteboard: "版面以外",
  "no-frame": "沒有放在任何一頁",
  "not-in-pdf": "PDF 沒有的頁（例如書衣）",
  "running-head": "書眉和頁碼",
  "endnote-story": "尾註框內、註釋以外的文字",
  contents: "印刷目次",
  "note-number": "手打的註釋號碼",
  "in-picture": "圖內文字，留在圖中",
  "title-ornament": "標題各部份之間的裝飾符號",
};
/** Those someone may want in the book after all. */
const ASKED = new Set<LeftOut["reason"]>(["hidden", "pasteboard", "no-frame", "not-in-pdf", "endnote-story"]);
const LINE = 60;
/** A picture in place of a letter is smaller than this, in points. */
const LETTER_MAX = 24;

/** The pictures that went in with the names on them. */
function labelItems({ print, match, paragraphs, diagrams: known }: IdmlBook, diagrams: { page: number }[]): ReportItem[] {
  if (!diagrams.length) return [];
  const pages = pagesOf(diagrams.map(({ page }) => print[page + match.offset]!.number));
  const wordsOn = (number: number): string => known.filter(({ page, isTable }) => !isTable && print[page + match.offset]!.number === number).flatMap(({ words }) => words.flatMap((index) => paragraphs[index]!.cells ?? [paragraphs[index]!])).map((para) => textOf(para).trim().replace(/\s+/g, " ")).filter(Boolean).join("｜");
  return [{ level: "green", code: "labels-pictured", message: `有 ${diagrams.length} 幅圖，圖上的標籤是另外的文字，已連標籤從 PDF 擷取成一張圖片`, detail: pages.map((number) => `PDF 第 ${number} 頁：${wordsOn(number)}`).join("\n"), pages }];
}

function leftOutItems(all: LeftOut[], whole: ReadonlySet<string>): ReportItem[] {
  // An ornament of a page kept whole is seen in its picture.
  const leftOut = all.filter(({ reason, page }) => reason !== "title-ornament" || page === null || !whole.has(page));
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
  // What the page of its title says is not a chapter, whatever else was said of it.
  const labelled = input.structure ?? [];
  const ownTitles = bookTitlesIn(book, levelsOf(book, labelled), book.named, meta.title);
  // Those of a table are still text if it cannot be cut out.
  const onDiagrams = book.diagrams.filter(({ isTable }) => !isTable).flatMap(({ words, caption }) => [...words, ...caption]);
  const structure = [...labelled, ...[...ownTitles, ...onDiagrams].map((index) => ({ index, role: "body" as const }))];
  const roles = new Map(structure.map(({ index, role }) => [index, role]));
  const titles = new Set(book.infos.filter(({ index, headingLevel }) => (roles.has(index) ? roles.get(index) !== "body" : headingLevel > 0)).map(({ index }) => index));
  let count = pictures.images.size;
  const diagrams = await cutDiagrams(book, pdf, processor, count);
  count += diagrams.length;
  // Those on a picture of the text are cut out with it, and go where it does.
  const onPictures = book.diagrams.filter(({ picture }) => picture && pictures.images.has(picture) && read.pictures.has(picture)).flatMap(({ words }) => words);
  const tabled = await cutTables(book, pdf, processor, new Set([...titles, ...onPictures, ...diagrams.flatMap(({ words }) => words)]), count);
  count += tabled.plates.length;
  const pictured = new Set([...onPictures, ...[...diagrams, ...tabled.plates].flatMap(({ words }) => words)]);
  // The number of a section is one of the words on the page that its chapter opens with.
  const openingLevels = levelsOf(book, structure).map((level, index) => (level > 1 && book.sections.has(index) && !book.joined.has(index) ? 0 : level));
  const design = options.hasTextOpeners ? { openers: [], report: [] } : await cutOpeners(book, pdf, processor, openingLevels, meta.title, count);
  count += design.openers.length;
  const front = await cutTitlePages(book, pdf, processor, titles, meta, count);
  count += front.plates.length;
  const isWhole = new Set([...design.openers.flatMap(({ pages }) => pages), ...front.plates.map(({ page }) => page)]);
  const adverts = await cutAdverts(book, pdf, processor, titles, isWhole, count);
  count += adverts.plates.length;
  const designed = new Set([...isWhole, ...adverts.plates.map(({ page }) => page)]);
  // One on a page that goes in as a picture is seen there.
  const isApart = ({ page }: { page: number }): boolean => !designed.has(page);
  const tables = tabled.plates.filter(isApart);
  // The pictures on a page that goes in as one are seen there, but for one that goes on over another.
  const shown = { ...read, pictures: new Map([...read.pictures].filter(([, { page: main, box, pages, bled = [] }]) => !pages.every((page) => designed.has(page) || bled.includes(page)) && !diagrams.some((one) => pages.includes(one.page) && overlap(one.box, boxOn(book.layout, { box, page: main }, one.page)) > 0.5 * areaOf(box)))) };
  const images = new Map([...pictures.images].filter(([id]) => shown.pictures.has(id)));
  const whole = [...designed].map((page) => {
    const { width, height } = book.layout.pages[page]!;
    return printedAt(book, { page, box: { x0: 0, y0: 0, x1: width, y1: height } });
  });
  const settled = new Set([...front.alone, ...adverts.alone, ...design.openers.flatMap(({ number, isAlone }) => (isAlone ? [number] : []))]);
  const judged = (input.judged ?? []).filter(({ page }) => !settled.has(page.number));
  const framed = [...shown.pictures].flatMap(([id, one]) => (images.has(id) ? [one] : []));
  const chosen = await cutPlates(book, pdf, processor, judged, titles, count, { tables: [...diagrams, ...tables], whole, framed });
  // A label of a map may be as large as a title, and is none.
  for (const index of chosen.plates.flatMap(({ words }) => words)) {
    if (!titles.delete(index)) continue;
    structure.push({ index, role: "body" });
  }
  // Those before the first title have nothing but their pages to tell their order by.
  const plates = [...diagrams.filter(isApart), ...tables, ...[...front.plates, ...adverts.plates, ...chosen.plates].sort((one, other) => one.page - other.page)];
  const imprint = imprintOf(book);
  const labels = labelsOver(book, (id) => images.has(id));
  const bound = flowCaptions(book, new Map([...shown.pictures].filter(([id]) => images.has(id))), plates, (index) => titles.has(index) || book.contents.has(index) || imprint.has(index));
  // What a model settled is told of in its own words.
  const isOpen = ({ number }: { number: number | null }): boolean => number === null || !(chosen.settled.has(number) || settled.has(number));
  // One that could not be cut out with its labels is left out after all.
  const uncut = book.diagrams.flatMap(({ files, picture, words }) => (files && !(picture ? pictures.images.has(picture) : diagrams.some((one) => one.words === words)) ? files : []));
  const skipped = [...book.skipped, ...uncut].filter(isOpen);
  // Where some pages were asked about, the rest may be more than may be sent.
  const unanswered = input.judged?.length ? new Set(input.judged.flatMap(({ page, reply, isRefused }) => (reply === null && !isRefused ? [page.number] : []))) : new Set(pagesToJudge(book));
  const isAskable = skipped.some(({ number }) => number !== null && unanswered.has(number));
  const inBook = [
    ...whole, ...plates.filter(({ isImageOnly }) => !isImageOnly).map((one) => printedAt(book, one)),
    ...[...shown.pictures].flatMap(([id, one]) => (images.has(id) && !one.isUnderCaption ? piecesOf(book, one) : [])),
  ];
  const inPlates = new Set([...onPictures, ...plates.flatMap(({ caption, words }) => [...caption, ...words]), ...[...bound.of.values()].flat()]);
  const unplaced = await unplacedWords(book, pdf, pagesOf([...book.stray.filter(isOpen), ...skipped].flatMap(({ number }) => number ?? []).concat(chosen.left)), inBook, titles, inPlates);
  const built = buildIdmlChapters(book, meta.title, structure, images, { ...options, plates, onPictures, designs: design.openers, unplaced, captions: bound.of, labels, pangu: options.pangu === false ? undefined : PANGU, language: meta.lang });
  // The addresses have their links by now, but for those that may be broken.
  const { epub, report: finished } = await packageBook({
    meta, chapters: built.chapters, images: built.images, cover: input.cover, dominantFont: built.dominantFont, css: built.css, autolink: false, nav: built.nav, processor,
  });
  const check = await checkIdml(book.data, epub, built.leftOut, book.typedNotes, book.paragraphs.flatMap((para) => [para, ...(para.cells ?? [])]).filter(({ isLine }) => isLine).map(textOf), book.banners.added);
  /** What is in a picture is seen there. */
  const isUntold = (one: Mark): boolean => !isWithin(one, inBook);
  // One among the words is told of with them.
  const amongWords = new Set(built.report.flatMap(({ code, pages }) => (code === "picture-in-text" ? (pages ?? []) : [])));
  const isAmongWords = ({ number, box }: Mark): boolean => amongWords.has(number) && Math.max(box.x1 - box.x0, box.y1 - box.y0) < LETTER_MAX;
  const inPictures = new Set([...onPictures, ...plates.flatMap(({ words }) => words)]);
  /** Whether all the text of a page is in pictures, so that it has no order to tell of. */
  const isInPictures = (number: number): boolean => book.paragraphs.every((para, index) => inPictures.has(index) || para.isPicture || !textOf(para).trim() || book.print[para.page + book.match.offset]?.number !== number);
  const told = new Set(chosen.report.flatMap(({ code, pages }) => (code === "small-decoration" ? (pages ?? []) : [])));
  // Those of a picture that is not in the book are told of with it.
  const ofOthers = new Set([...inPlates, ...titles, ...book.contents, ...imprint.keys(), ...design.openers.flatMap(({ words }) => words), ...unplaced.flatMap(({ labels: own, caption }) => [...own, ...caption])]);
  const shownIn = [...inBook, ...plates.flatMap((one) => onSpread(book, one))];
  const scattered = scatteredItems(book, book.layout.graphics, shownIn, ofOthers, isAskable, new Set([...chosen.settled].filter((number) => !chosen.left.includes(number))));
  // What went into a picture is in no margin of the book.
  const inMargin = (page: number): number | null => book.print[page + book.match.offset]?.number ?? null;
  const margins = marginItems(book, book.contents, inMargin, new Set([...inPlates, ...titles, ...scattered.labels, ...design.openers.flatMap(({ words }) => words)]));
  const report = mergeReport(check.report, strayItems(book.stray.filter(isOpen)), book.report.filter(({ code }) => code !== "margin-notes").flatMap((item) => (item.code === "columns-unsure" ? sideItems(item.pages!.filter((number) => !isInPictures(number)), (number) => number) : [item])), tableItems(book, new Set([...pictured, ...[...labels.rows].flatMap((row) => [row, row + 1])])), cutTableItems(tabled.told.filter(isApart)), labelItems(book, [...diagrams, ...book.diagrams.filter(({ picture, words }) => picture && onPictures.includes(words[0]!))]), front.report, adverts.report, design.report, bound.report, built.report, flawItems(pictures.flaws, shown.pictures), lyingItems(book), skippedItems(skipped, isAskable), chosen.report, unplacedItems(book, unplaced), scattered.report, margins, untoldItems(book.lettering.filter(isUntold), book.ornaments.filter((one) => isUntold(one) && !told.has(one.number) && !isAmongWords(one))), orderItems(shown, images), leftOutItems(built.leftOut, new Set(design.openers.flatMap(({ pages }) => pages.map((page) => book.layout.pages[page]!.label)))), finished);
  // That a chapter may be missing comes before all else to look at.
  report.sort((a, b) => Number(b.code === "contents-unmatched") - Number(a.code === "contents-unmatched"));
  return {
    epub, report, outline: outlineOf(built.chapters), contents: tocEntries(built.chapters).map(({ href, title, depth }) => ({ file: href, level: depth, title })), blankLines: built.blankLines, leftOut: built.leftOut,
    counts: { pictures: images.size + plates.length + design.openers.length, openers: design.openers.length, skipped: skipped.length + chosen.unsure + shown.pictures.size - images.size, notes: check.notes },
  };
}

const captured = new WeakMap<IdmlBook, Promise<Captured>>();

/** The pictures of a book, cut out once however often it is built, as that takes longest and no choice changes them. */
function picturesOf(book: IdmlBook, capture: () => Promise<Captured>): Promise<Captured> {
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
  for (const [id, { page, isInText }] of pictures) if (images.has(id) && !isInText) counts.set(page, (counts.get(page) ?? 0) + 1);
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
  const own = [...tables.values()].map(({ page, text }) => ({ number: print[page + match.offset]?.number, name: layout.pages[page]!.label, text }));
  return [{
    level: "yellow", code: "tables-as-text", message: `有 ${own.length} 個表格，格內文字已逐行輸出，沒有表格線，請核對次序`,
    detail: own.map(({ number, name, text }) => `${number ? `PDF 第 ${number} 頁` : `INDD 第 ${name} 頁`}：${text.slice(0, 30)}`).join("\n"),
    pages: own.flatMap(({ number }) => number ?? []),
  }];
}
