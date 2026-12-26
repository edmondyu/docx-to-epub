import { cropTable, drawGroup, groupParts, phoneSize, scaleWithin, type PagePictures, type TablePart } from "./crop.js";
import { locateTables, missingParagraphs, type Box, type Difference, type TableHit } from "./locate.js";
import { readPdf, type PdfRead, type PdfSource, type Raster } from "./pdf.js";
import { encodePng } from "./png.js";
import { clean, clusters, NOTE, NUMBER, PICTURE_CELL, readTables, type WordCell } from "./word.js";

export interface TablePicture {
  data: Uint8Array;
  mediaType: "image/png";
  width: number;
  height: number;
  /** All the text of the table the picture shows, a line for each row, with the numbers Word gave. */
  alt: string;
  /** How many of the first lines repeat the header, which a picture before this one has too. */
  repeatedLines: number;
}

export type TableProblem =
  /** The table has no text to find it by. */
  | "no-text"
  | "not-found"
  /** The PDF has the same text another number of times, on `pages`. */
  | "several"
  /** The PDF has the table with other text, as `differences` lists. */
  | "differs"
  /** The table cannot be cut from what is around it. */
  | "not-clean"
  /** The PDF has none of its pictures. */
  | "no-picture"
  /** The text would come out too small to read on a phone. */
  | "too-small";

export interface CapturedTable {
  /** Counts from 1 in the manuscript. */
  number: number;
  /** The `ParaInfo.index` of all its paragraphs. */
  paragraphs: number[];
  /** The start of its text, to know it by. */
  opening: string;
  /** In order, none where there is a problem. */
  pictures: TablePicture[];
  problem: TableProblem | null;
  /** The PDF's pages it is on, or looked for on. */
  pages: number[];
  differences: Difference[];
  /** How tall the smallest text comes out on a phone, in CSS pixels, null where it was not found. */
  phoneSize: number | null;
  /** Whether that is small enough to say so. */
  isSmall: boolean;
  /** Whether a merged cell goes on to the next page, where the PDF draws a line through it. */
  isCellSplit: boolean;
  /** How many pictures it has in the manuscript, and how many the PDF has there, null where that is not known. */
  picturesInWord: number;
  picturesFound: number | null;
}

export interface TableCapture {
  tables: CapturedTable[];
  /** Paragraphs around the tables that the PDF does not have, as it may be of another version. */
  missingParagraphs: string[];
  /** Whether the PDF has any text, unlike a scan. */
  hasText: boolean;
}

const SMALL = 8;
const TOO_SMALL = 4;
const OPENING_CHARS = 20;
/** For finding a table's edges; its pictures are drawn at their own size. */
const INK_SCALE = 2.7;

const plain = (raw: string): string => raw.replaceAll(NUMBER, "").replaceAll(NOTE, "").replace(/\s+/g, " ").trim();

/** The text the pages of a picture show, so that each of two pictures has its own, and the first `headerRows` rows, which it repeats. */
function altOf(pdf: PdfRead, hit: TableHit, cells: WordCell[], pages: Set<number>, headerRows: number): Pick<TablePicture, "alt" | "repeatedLines"> {
  const rows = new Map<number, string[]>();
  const spanOf = new Map(hit.spans.map((span) => [span.cell, span]));
  // A cell of pictures alone has nothing to be found by, so it goes with the text of its row, or else of the end of the row before.
  const placed = hit.spans.flatMap(({ cell, at }) => at.filter((i) => i >= 0).map((i) => ({ row: cell.row, page: pdf.chars[i]!.page })));
  const pageOf = (row: number): number | undefined => {
    const before = placed.filter((one) => one.row < row);
    return (placed.find((one) => one.row === row) ?? before.filter((one) => one.row === before.at(-1)!.row).sort((a, b) => a.page - b.page).at(-1) ?? placed[0])?.page;
  };
  for (const cell of cells) {
    const span = spanOf.get(cell);
    if (!span) {
      if (cell.isPicture && (cell.row < headerRows || pages.has(pageOf(cell.row)!))) rows.set(cell.row, [...(rows.get(cell.row) ?? []), PICTURE_CELL]);
      continue;
    }
    const { at, labels } = span;
    const isRepeated = cell.row < headerRows;
    let unit = 0;
    let text = "";
    // What takes no unit of its own, such as a space, goes with the text before it, and a number with that after.
    let isShown = false;
    let label = "";
    const flush = (): void => {
      text += label;
      label = "";
    };
    for (const c of clusters(cell.raw)) {
      const length = c === NOTE || c === NUMBER ? 1 : Array.from(clean(c)).length;
      if (c === NUMBER) {
        flush();
        const found = labels.get(unit);
        if (found && (isRepeated || pages.has(found.page))) label = `${found.text} `;
      } else if (c !== NOTE) {
        if (length) {
          flush();
          isShown = isRepeated || pages.has(pdf.chars[at[unit]!]!.page);
        }
        if (isShown) text += c;
      }
      unit += length;
    }
    flush();
    const shown = text.replace(/\s+/g, " ").trim();
    if (shown) rows.set(cell.row, [...(rows.get(cell.row) ?? []), shown]);
  }
  return {
    alt: [...rows.values()].map((cells) => cells.join("｜")).join("\n"),
    repeatedLines: [...rows.keys()].filter((row) => row < headerRows).length,
  };
}

/** Whether the rows of a merged cell stand on more than one page. */
function isCellSplit(pdf: PdfRead, hit: TableHit): boolean {
  const pagesOf = new Map<number, Set<number>>();
  for (const { cell, at } of hit.spans) {
    if (cell.rows > 1) continue;
    const pages = pagesOf.get(cell.row) ?? new Set();
    for (const i of at) if (i >= 0) pages.add(pdf.chars[i]!.page);
    pagesOf.set(cell.row, pages);
  }
  return hit.spans.some(({ cell }) => {
    const pages = Array.from({ length: cell.rows }, (_, i) => [...(pagesOf.get(cell.row + i) ?? [])]).flat();
    return cell.rows > 1 && new Set(pages).size > 1;
  });
}

/**
 * Cuts a picture of each table out of a PDF the author saved from the same manuscript.
 * Nothing is drawn anew: a table whose text is not all there, in order and in place, gets no picture.
 */
export async function captureTables(docx: Uint8Array | ArrayBuffer, source: PdfSource): Promise<TableCapture> {
  const word = await readTables(docx);
  const pdf = await readPdf(source);
  // Tables come in page order, so the last page drawn is often the next one asked for.
  let last: { page: number; ink: Raster & { scale: number } } | undefined;
  const ink = async (page: number): Promise<Raster & { scale: number }> => {
    if (last?.page !== page) {
      // Named one by one, as a browser's ImageData has none of its own to spread.
      const size = pdf.pages[page - 1]!;
      const scale = scaleWithin(INK_SCALE, size.width * size.height);
      const { data, width, height } = await source.render(page, scale);
      last = { page, ink: { data, width, height, scale } };
    }
    return last.ink;
  };
  const picturesOn = async (page: number): Promise<PagePictures> => {
    if (!source.pictures) return null;
    const { images, wholes = images, drawings } = await source.pictures(page);
    const { place } = pdf.pages[page - 1]!;
    const boxesOf = (boxes: number[][]): Box[] =>
      boxes.map(([x0, y0, x1, y1]) => {
        const [p, q] = [place([x0!, y0!]), place([x1!, y1!])];
        return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      });
    return { images: boxesOf(wholes), drawings: boxesOf(drawings) };
  };
  const tables: CapturedTable[] = [];
  for (const location of locateTables(pdf, word)) {
    const { table } = location;
    const found: CapturedTable = {
      number: table.number,
      paragraphs: table.paragraphs,
      opening: Array.from(plain(table.cells.map(({ raw }) => raw).join(" "))).slice(0, OPENING_CHARS).join("").trim(),
      pictures: [],
      problem: null,
      pages: [],
      differences: [],
      phoneSize: null,
      isSmall: false,
      isCellSplit: false,
      picturesInWord: table.pictures.count,
      picturesFound: null,
    };
    tables.push(found);
    if ("problem" in location) {
      found.problem = location.problem;
      if (location.problem === "several") found.pages = location.pages;
      if (location.problem === "differs") {
        found.pages = [location.page];
        found.differences = location.differences;
      }
      continue;
    }
    const { hit } = location;
    const parts = await cropTable(pdf, hit, table, ink, picturesOn);
    const groups = groupParts(parts);
    found.pages = parts.map(({ page }) => page);
    found.phoneSize = Math.min(...groups.map(phoneSize));
    found.isSmall = found.phoneSize < SMALL;
    found.isCellSplit = isCellSplit(pdf, hit);
    const { count, files } = table.pictures;
    const seen = parts.flatMap(({ pictures }) => pictures ?? []);
    const isKnown = seen.length === parts.length;
    const inPdf = seen.reduce((sum, one) => sum + one.found, 0);
    if (isKnown) found.picturesFound = inPdf;
    // More of them say that one is not the table's only where they were taken in by guess.
    const mayHaveOthers = isKnown && count > 0 && ((inPdf > count && parts.some(({ guessed }) => guessed.isAny)) || (inPdf >= count && parts.some(({ guessed }) => guessed.hasDrawing)));
    const hasNone = isKnown && files > 0 && !inPdf && !seen.some(({ mayHaveMore }) => mayHaveMore);
    if (hasNone) found.problem = "no-picture";
    else if (mayHaveOthers || parts.some(({ faults }) => faults.length)) found.problem = "not-clean";
    else if (found.phoneSize < TOO_SMALL) found.problem = "too-small";
    else {
      // The pages of a header left out for its repeat go with the picture after it.
      let from = 0;
      const repeatedRows = ({ page }: TablePart, own: Set<number>): number => {
        const header = hit.extras.find((extra) => extra.kind === "header" && pdf.chars[extra.from]!.page === page);
        const isOwn = hit.spans.some(({ cell, at }) => cell.row === 0 && at.some((i) => i >= 0 && own.has(pdf.chars[i]!.page)));
        return header && !isOwn ? header.rows! : 0;
      };
      for (const group of groups) {
        const to = group.at(-1)!.page;
        const pages = new Set(parts.map(({ page }) => page).filter((page) => page > from && page <= to));
        from = to;
        found.pictures.push(await picture(group, source, altOf(pdf, hit, table.cells, pages, repeatedRows(group[0]!, pages))));
      }
    }
  }
  return { tables, missingParagraphs: missingParagraphs(pdf, word.body).map(plain), hasText: pdf.chars.length > 0 };
}

async function picture(group: TablePart[], source: PdfSource, text: Pick<TablePicture, "alt" | "repeatedLines">): Promise<TablePicture> {
  const raster = await drawGroup(group, (page, scale) => source.render(page, scale));
  return { data: await encodePng(raster), mediaType: "image/png", width: raster.width, height: raster.height, ...text };
}
