import type { Element } from "@xmldom/xmldom";
import { bodyParagraphs, outerTables, prepareParts } from "../docx/body.js";
import { openDocx } from "../docx/package.js";
import { paraNumbering } from "../docx/numbering.js";
import { StyleResolver } from "../docx/styles.js";
import { REMOVED_REVISIONS, W, childElements, isOn, isUnreadBranch, isW, symChar, wAttr, wChild, wChildren } from "../docx/xml.js";

/** Stands in a cell's text where Word shows a note's number, which the PDF has as text. */
export const NOTE = "\u0001";
/** Stands before a paragraph Word numbers by itself, whose number the PDF has as text. */
export const NUMBER = "\u0002";

// Radicals that look the same as a character, which PDFs made by macOS hold in its place. NFKC folds the
// other block of them; these are from Unicode's EquivalentUnifiedIdeograph.
const RADICALS = "⺝⺟⺠⺩⺫⻁⻄⻅⻆⻉⻋⻑⻓⻔⻘⻙⻚⻛⻜⻝⻢⻣⻤⻥⻦⻧⻨⻩⻬⻮⻰⻲⻳";
const CHARACTERS = "月母民王目虎西见角贝车長长门青韦页风飞食马骨鬼鱼鸟卤麦黄齐齿龙亀龟";

/** A text as both sides are compared: no spaces or invisible characters, width variants, radicals and hyphens folded. */
export const clean = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/[\u2e80-\u2eff]/gu, (radical) => CHARACTERS[RADICALS.indexOf(radical)] ?? radical)
    .replace(/[\s\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/gu, "")
    .replace(/[\u2010\u2011]/gu, "-");

export interface WordCell {
  row: number;
  /** The first grid column the cell covers. */
  col: number;
  /** The text as Word has it, a space between paragraphs, with NOTE and NUMBER where they stand. */
  raw: string;
  /** How many rows the cell covers. */
  rows: number;
}

export interface WordTable {
  /** Counts from 1 in the manuscript, frames of a single cell left out. */
  number: number;
  /** The `ParaInfo.index` of all its paragraphs. */
  paragraphs: number[];
  cells: WordCell[];
  /** How many rows at the top Word repeats on each page, at least one. */
  headerRows: number;
}

export interface WordTables {
  tables: WordTable[];
  /** The paragraphs outside tables, for telling whether the PDF is of the same text. */
  body: string[];
}

function rawText(element: Element): string {
  let text = "";
  for (const child of childElements(element)) {
    if (child.namespaceURI === W && REMOVED_REVISIONS.has(child.localName!)) continue;
    if (isUnreadBranch(child) || isW(child, "tbl") || isW(child, "pPr") || isW(child, "rPr") || isW(child, "instrText")) continue;
    if (isW(child, "t")) text += child.textContent ?? "";
    else if (isW(child, "sym")) text += symChar(child) ?? "";
    else if (isW(child, "noBreakHyphen")) text += "-";
    else if (isW(child, "tab") || isW(child, "br") || isW(child, "cr")) text += " ";
    else if (isW(child, "footnoteReference") || isW(child, "endnoteReference")) text += NOTE;
    else text += rawText(child);
  }
  return text;
}

const paragraphRaw = (p: Element, styles: StyleResolver): string => (paraNumbering(p, styles) ? NUMBER : "") + rawText(p);

function readCells(table: Element, styles: StyleResolver): WordCell[] {
  const cells: WordCell[] = [];
  /** The cell each column's vertical merge began with. */
  const merged = new Map<number, WordCell>();
  wChildren(table, "tr").forEach((tr, row) => {
    let col = Number(wAttr(wChild(wChild(tr, "trPr"), "gridBefore"), "val") ?? 0);
    for (const tc of wChildren(tr, "tc")) {
      const tcPr = wChild(tc, "tcPr");
      const merge = wChild(tcPr, "vMerge");
      const above = merge && wAttr(merge, "val") !== "restart" ? merged.get(col) : undefined;
      if (above) above.rows = row - above.row + 1;
      else {
        const raw = wChildren(tc, "p").map((p) => paragraphRaw(p, styles)).filter((text) => text.trim()).join(" ");
        const cell = { row, col, raw, rows: 1 };
        cells.push(cell);
        if (merge) merged.set(col, cell);
        else merged.delete(col);
      }
      col += Number(wAttr(wChild(tcPr, "gridSpan"), "val") ?? 1);
    }
  });
  return cells;
}

function countHeaderRows(table: Element): number {
  const rows = wChildren(table, "tr");
  const at = rows.findIndex((tr) => {
    const header = wChild(wChild(tr, "trPr"), "tblHeader");
    return !header || !isOn(header);
  });
  return Math.max(at < 0 ? rows.length : at, 1);
}

const holds = (table: Element, p: Element): boolean => {
  for (let node = p.parentNode; node; node = node.parentNode) if (node === table) return true;
  return false;
};

/** The tables of a docx that hold more than one cell, and the text around them. */
export async function readTables(docx: Uint8Array | ArrayBuffer): Promise<WordTables> {
  const pkg = await openDocx(docx, { media: false });
  const styles = new StyleResolver(pkg.styles);
  const { body } = prepareParts(pkg, styles);
  const paragraphs = bodyParagraphs(body);
  const tables = outerTables(body);
  const owner = paragraphs.map((p) => tables.find((table) => holds(table, p)));
  return {
    tables: tables.map((table, i) => ({
      number: i + 1,
      paragraphs: owner.flatMap((one, index) => (one === table ? [index] : [])),
      cells: readCells(table, styles),
      headerRows: countHeaderRows(table),
    })),
    body: paragraphs.filter((_, i) => !owner[i]).map((p) => paragraphRaw(p, styles)),
  };
}
