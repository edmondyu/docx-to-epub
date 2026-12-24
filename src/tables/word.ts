import type { Element } from "@xmldom/xmldom";
import { bodyParagraphs, outerTables, prepareParts } from "../docx/body.js";
import { openDocx } from "../docx/package.js";
import { paraNumbering } from "../docx/numbering.js";
import { StyleResolver } from "../docx/styles.js";
import { REMOVED_REVISIONS, W, childElements, contentElements, isOn, isUnreadBranch, isW, paraStyleId, symChar, wAttr, wChild, wChildren } from "../docx/xml.js";

/** Stands in a cell's text where Word shows a note's number, which the PDF has as text. */
export const NOTE = "\u0001";
/** Stands before a paragraph Word numbers by itself, whose number the PDF has as text. */
export const NUMBER = "\u0002";

// Radicals that look the same as a character, which PDFs made by macOS hold in its place. NFKC folds the
// other block of them; these are from Unicode's EquivalentUnifiedIdeograph.
const RADICALS = "⺝⺟⺠⺩⺫⻁⻄⻅⻆⻉⻋⻑⻓⻔⻘⻙⻚⻛⻜⻝⻢⻣⻤⻥⻦⻧⻨⻩⻬⻮⻰⻲⻳";
const CHARACTERS = "月母民王目虎西见角贝车長长门青韦页风飞食马骨鬼鱼鸟卤麦黄齐齿龙亀龟";

/** Characters with the marks that go on them, which become one where Unicode has one for both. */
export const clusters = (text: string): string[] => text.match(/.[\p{M}\uff9e\uff9f\u1160-\u11ff]*/gsu) ?? [];

/** Fractions, and what stands in a circle, a square or brackets: NFKC would make them the plain text they do not look like. */
const OWN_FORM = /[\u00bc-\u00be\u2120\u2122\u2150-\u215f\u2189\u2460-\u24ff\u3200-\u33ff\u{1f100}-\u{1f2ff}]/u;

const cleanCluster = (cluster: string): string =>
  (OWN_FORM.test(cluster) ? cluster : cluster.normalize("NFKC"))
    .replace(/[\u2e80-\u2eff]/gu, (radical) => CHARACTERS[RADICALS.indexOf(radical)] ?? radical)
    .replace(/[\s\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/gu, "")
    .replace(/[\u2010\u2011]/gu, "-");

/**
 * A text as both sides are compared: no spaces or invisible characters, width variants, radicals and hyphens folded.
 * Taken by the cluster, so that any split of a text between clusters gives the same.
 */
export const clean = (text: string): string => clusters(text).map(cleanCluster).join("");

const PLAIN = "0123456789+=()";
const RAISED = { up: "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁼⁽⁾", down: "₀₁₂₃₄₅₆₇₈₉₊₌₍₎" };
export type Raise = keyof typeof RAISED;

/** A digit or sign as a character that stands above or below the line; any other stays as it is. */
export const raise = (c: string, to: Raise): string => RAISED[to][PLAIN.indexOf(c)] ?? c;
/** Which way a character stands off the line by itself. */
export const raisedBy = (c: string): Raise | null => (c && RAISED.up.includes(c) ? "up" : c && RAISED.down.includes(c) ? "down" : null);
/** Whether a character has a form off the line, so that the two can be told apart. */
export const isRaisable = (c: string): boolean => c !== "" && PLAIN.includes(c);

/** A number or bullet such as Word puts before a paragraph. */
export const LABEL = /^(?:[(（〔[]?(?:\d+|[ivxlcdm]{1,9}(?![a-zA-Z])|[IVXLCDM]{1,9}(?![a-zA-Z])|[a-zA-Z]{1,4}|[一二三四五六七八九十百]+|[甲乙丙丁戊己庚辛壬癸]|[\u2460-\u24ff\u3220-\u3229\u3251-\u325f\u3280-\u3289\u32b1-\u32bf])(?:\.\d+)*[)）〕\].、:：]?|[•·●○■□◆◇▪▫‧\uf000-\uf0ff-])/u;
/** The longest of them looked for. */
export const LABEL_MAX = 12;
export const isLabel = (text: string): boolean => LABEL.exec(text)?.[0] === text;

/** Said in an alt text for a cell that holds pictures alone. */
export const PICTURE_CELL = "（圖）";

export interface WordCell {
  row: number;
  /** The first grid column the cell covers. */
  col: number;
  /** The text as Word has it, a space between paragraphs, with NOTE and NUMBER where they stand. */
  raw: string;
  /** How many rows the cell covers, and how many grid columns. */
  rows: number;
  cols: number;
  /** Whether it holds pictures and no text. */
  isPicture: boolean;
}

export interface WordTable {
  /** Counts from 1 in the manuscript, frames of a single cell left out. */
  number: number;
  /** The `ParaInfo.index` of all its paragraphs. */
  paragraphs: number[];
  cells: WordCell[];
  /** Whether it holds pictures or shapes, how many, how many of them are picture files, and whether its first or last row has nothing else. */
  pictures: { isAny: boolean; count: number; files: number; isFirstRow: boolean; isLastRow: boolean };
  /** How many rows at the top Word repeats on each page, at least one. */
  headerRows: number;
}

export interface WordTables {
  tables: WordTable[];
  /** The paragraphs outside tables, for telling whether the PDF is of the same text. */
  body: string[];
  /** The footnotes, which the PDF has at the foot of its pages. */
  notes: string[];
}

/** A shift of this many half-points shows, and counts as Word's superscript or subscript does. */
const SHIFT_MIN = 4;

function raiseOf(rPr: Element | null, pStyle: string, styles: StyleResolver): Raise | null {
  const align = styles.runValue(rPr, pStyle, "vertAlign");
  if (align === "superscript") return "up";
  if (align === "subscript") return "down";
  const shift = Number(styles.runValue(rPr, pStyle, "position") ?? 0);
  return Math.abs(shift) < SHIFT_MIN ? null : shift > 0 ? "up" : "down";
}

function rawText(element: Element, pStyle: string, styles: StyleResolver): string {
  let text = "";
  for (const child of childElements(element)) {
    if (child.namespaceURI === W && REMOVED_REVISIONS.has(child.localName!)) continue;
    if (isUnreadBranch(child) || isW(child, "tbl") || isW(child, "pPr") || isW(child, "rPr") || isW(child, "rt") || isW(child, "instrText")) continue;
    if (isW(child, "t")) text += child.textContent ?? "";
    else if (isW(child, "sym")) text += symChar(child) ?? "";
    else if (isW(child, "noBreakHyphen")) text += "-";
    else if (isW(child, "tab") || isW(child, "br") || isW(child, "cr")) text += " ";
    else if (isW(child, "footnoteReference") || isW(child, "endnoteReference")) text += NOTE;
    else if (isW(child, "r")) {
      const to = raiseOf(wChild(child, "rPr"), pStyle, styles);
      const own = rawText(child, pStyle, styles);
      text += to ? Array.from(own, (c) => raise(c, to)).join("") : own;
    } else text += rawText(child, pStyle, styles);
  }
  return text;
}

const paragraphRaw = (p: Element, styles: StyleResolver): string => (paraNumbering(p, styles) ? NUMBER : "") + rawText(p, paraStyleId(p), styles);

function readCells(table: Element, styles: StyleResolver): WordCell[] {
  const cells: WordCell[] = [];
  /** The cell each column's vertical merge began with. */
  const merged = new Map<number, WordCell>();
  wChildren(table, "tr").forEach((tr, row) => {
    let col = Number(wAttr(wChild(wChild(tr, "trPr"), "gridBefore"), "val") ?? 0);
    for (const tc of wChildren(tr, "tc")) {
      const tcPr = wChild(tc, "tcPr");
      const merge = wChild(tcPr, "vMerge");
      const cols = Number(wAttr(wChild(tcPr, "gridSpan"), "val") ?? 1);
      const above = merge && wAttr(merge, "val") !== "restart" ? merged.get(col) : undefined;
      if (above) above.rows = row - above.row + 1;
      else {
        const raw = wChildren(tc, "p").map((p) => paragraphRaw(p, styles)).filter((text) => text.trim()).join(" ");
        const cell = { row, col, raw, rows: 1, cols, isPicture: hasPicture(tc) && !clean(raw) };
        cells.push(cell);
        if (merge) merged.set(col, cell);
        else merged.delete(col);
      }
      col += cols;
    }
  });
  return cells;
}

export const countPictureCells = (table: Element, styles: StyleResolver): number => readCells(table, styles).filter(({ isPicture }) => isPicture).length;

function countHeaderRows(table: Element): number {
  const rows = wChildren(table, "tr");
  const at = rows.findIndex((tr) => {
    const header = wChild(wChild(tr, "trPr"), "tblHeader");
    return !header || !isOn(header);
  });
  return Math.max(at < 0 ? rows.length : at, 1);
}

const PICTURES = new Set(["drawing", "pict", "object"]);
const picturesOf = (element: Element): Element[] => [...contentElements(element)].filter((one) => one.namespaceURI === W && PICTURES.has(one.localName!));
const hasPicture = (element: Element): boolean => picturesOf(element).length > 0;
/** Whether it shows a file, unlike a line or a shape. */
const hasFile = (picture: Element): boolean => [...contentElements(picture)].some(({ localName }) => localName === "blip" || localName === "imagedata");

function picturesIn(table: Element, cells: WordCell[]): WordTable["pictures"] {
  const rows = wChildren(table, "tr");
  const isOnlyPictures = (at: number): boolean => hasPicture(rows[at]!) && !cells.some(({ row, raw }) => row === at && clean(raw));
  return { isAny: hasPicture(table), count: picturesOf(table).length, files: picturesOf(table).filter(hasFile).length, isFirstRow: isOnlyPictures(0), isLastRow: isOnlyPictures(rows.length - 1) };
}

const holds = (table: Element, p: Element): boolean => {
  for (let node = p.parentNode; node; node = node.parentNode) if (node === table) return true;
  return false;
};

/** The tables of a docx that hold more than one cell, and the text around them. */
export async function readTables(docx: Uint8Array | ArrayBuffer): Promise<WordTables> {
  const pkg = await openDocx(docx, { media: false });
  const styles = new StyleResolver(pkg.styles);
  const { body, noteRoot } = prepareParts(pkg, styles);
  const paragraphs = bodyParagraphs(body);
  const tables = outerTables(body);
  const owner = paragraphs.map((p) => tables.find((table) => holds(table, p)));
  return {
    tables: tables.map((table, i) => {
      const cells = readCells(table, styles);
      return {
        number: i + 1,
        paragraphs: owner.flatMap((one, index) => (one === table ? [index] : [])),
        cells,
        pictures: picturesIn(table, cells),
        headerRows: countHeaderRows(table),
      };
    }),
    body: paragraphs.filter((_, i) => !owner[i]).map((p) => paragraphRaw(p, styles)),
    notes: noteRoot ? childElements(noteRoot).map((note) => Array.from(note.getElementsByTagNameNS(W, "p")).map((p) => paragraphRaw(p, styles)).join("")) : [],
  };
}
