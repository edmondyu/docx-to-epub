import type { Element } from "@xmldom/xmldom";
import type { StyleResolver } from "../docx/styles.js";
import { REMOVED_REVISIONS, W, childElements, contentElements, isOn, isUnreadBranch, isW, leafText, paraStyleId, wAttr, wChild, wChildren } from "../docx/xml.js";
import { inlineContent, paragraphText } from "../build/runs.js";
import { escapeHtml } from "../text/html.js";
import type { RowsProblem } from "../types.js";

/** A paragraph of a cell, with the number Word gives it. */
interface Line {
  p: Element;
  label: string;
}

/** A table as lines of text: a line or more for each of its rows. */
export interface RowsPlan {
  /** The names of the columns, null where the first row is none. */
  names: string[] | null;
  header: Line[][];
  rows: Line[][][];
  columns: number;
}

const hasNote = (p: Element): boolean => [...contentElements(p)].some((element) => isW(element, "footnoteReference"));
const has = (element: Element, names: string[]): boolean => names.some((name) => element.getElementsByTagNameNS(W, name).length > 0);
const cellsOf = (tr: Element): Element[] => wChildren(tr, "tc");
export const rowCount = (table: Element): number => wChildren(table, "tr").length;
export const columnCount = (table: Element): number => Math.max(0, ...wChildren(table, "tr").map((tr) => cellsOf(tr).length));

/** Whether a cell below the first row is shaded, which may mean something. */
export const isShaded = (table: Element): boolean =>
  wChildren(table, "tr").slice(1).some((tr) =>
    cellsOf(tr).some((tc) => /^(?!f{6}$)[0-9a-f]{6}$/i.test(wAttr(wChild(wChild(tc, "tcPr"), "shd"), "fill") ?? "")),
  );

/** Whether all the text of a row is bold, and none of its cells is empty. */
const isBold = (row: Line[][], styles: StyleResolver): boolean =>
  row.every((cell) => cell.some(({ p }) => paragraphText(p).trim())) &&
  row.flat().every(({ p }) =>
    [...inlineContent(p)].every(({ node, rPr }) => !leafText(node)?.trim() || styles.toggle(rPr, paraStyleId(p), "b")),
  );

/** A picture or an object anywhere in an element, tracked removals and unread branches aside. */
const holdsObject = (element: Element): boolean =>
  childElements(element).some((child) => {
    if (isUnreadBranch(child) || (child.namespaceURI === W && REMOVED_REVISIONS.has(child.localName!))) return false;
    return ["drawing", "pict", "object", "oMath"].includes(child.localName!) || holdsObject(child);
  });

/**
 * Reads a table for setting it as lines, or says why it cannot be:
 * more than three columns or merged cells lose their sense without the grid.
 */
export function planRows(table: Element, styles: StyleResolver, labels: Map<Element, string | null>): RowsPlan | RowsProblem {
  const trs = wChildren(table, "tr");
  const columns = columnCount(table);
  if (has(table, ["gridSpan", "vMerge", "hMerge", "gridBefore", "gridAfter"])) return "merged-cells";
  if (has(table, ["tbl"])) return "nested-table";
  if (holdsObject(table)) return "picture";
  if (trs.length < 2 || columns < 2 || columns > 3 || trs.some((tr) => cellsOf(tr).length !== columns)) return "columns";
  let isLabelUnknown = false;
  const all = trs.map((tr) =>
    cellsOf(tr).map((tc) =>
      wChildren(tc, "p").flatMap((p): Line[] => {
        const label = labels.has(p) ? labels.get(p)! : "";
        if (label === null) isLabelUnknown = true;
        return label || paragraphText(p).trim() || hasNote(p) ? [{ p, label: label ?? "" }] : [];
      }),
    ),
  );
  if (isLabelUnknown) return "numbering";
  const isMarked = wChildren(wChild(trs[0]!, "trPr") ?? trs[0]!, "tblHeader").some(isOn);
  const hasNames = isMarked || (isBold(all[0]!, styles) && !all.slice(1).some((row) => isBold(row, styles)));
  const header = hasNames ? all[0]! : [];
  const rows = all.slice(hasNames ? 1 : 0).filter((row) => row.some((cell) => cell.length));
  if (!rows.length) return "columns";
  if (rows.some(([first]) => !first!.length)) return "empty-first-cell";
  const names = hasNames ? header.map((cell) => cell.map(({ p, label }) => label + paragraphText(p).replace(/\s+/g, " ").trim()).join(" ")) : null;
  // The names of three columns are shown row by row, so that one never shown, or with a note, would lose something.
  const isNoteLost = header.flat().some(({ p }) => hasNote(p));
  // They are said again as plain text, which has no raised or lowered characters.
  const isRaised = header.flat().some(({ p }) => [...inlineContent(p)].some(({ node, rPr }) => leafText(node)?.trim() && /^su/.test(styles.runValue(rPr, paraStyleId(p), "vertAlign") ?? "")));
  if (columns === 3 && (isNoteLost || isRaised || names?.some((name, col) => name && rows.every((row) => !row[col]!.length)))) return "header";
  return { names, header, rows, columns };
}

/** Text that is not the paragraph's own: a number Word shows, or a column's name said again. */
const added = (kind: "number" | "name", text: string): string => `<span data-source="${kind}">${escapeHtml(text)}</span>`;
const line = (cls: string, html: string): string => `<p class="${cls}">${html}</p>`;
const GAP = "\u3000";

/** Sets a table as lines, `inner` giving a paragraph's markup. Each cell's paragraphs are asked for once, in order. */
export function rowsHtml({ names, header, rows, columns }: RowsPlan, number: number, inner: (p: Element) => string): string {
  const set = ({ p, label }: Line): string => {
    const html = inner(p).replaceAll("<br/>", " ");
    return `${label ? added("number", html ? `${label} ` : label) : ""}${html}`;
  };
  const join = (cell: Line[]): string => cell.map(set).join(" ");
  const nameOf = (col: number): string => (names?.[col] ? added("name", `${names[col]}：`) : "");
  const out: string[] = [];
  const items = (cell: Line[], name = ""): void => {
    cell.forEach((one, i) => out.push(line("row-item", (i ? "" : name) + set(one))));
  };
  if (names && columns === 2) out.push(line("row-head", `<b>${header.filter((cell) => cell.length).map(join).join(GAP)}</b>`));
  for (const [first, second, third] of rows as [Line[], Line[], Line[]?][]) {
    const isNumber = /^[\d.()（）、]+$/.test(first.map(({ p, label }) => label + paragraphText(p).trim()).join(""));
    if (columns === 2) {
      out.push(line("row-pair", `<b>${join(first)}</b>${second.length ? GAP + set(second[0]!) : ""}`));
      items(second.slice(1));
    } else if (isNumber && second.length) {
      out.push(line("row-line", `<b>${nameOf(0)}${join(first)}${GAP}${nameOf(1)}${set(second[0]!)}</b>`));
      items(second.slice(1));
      items(third!, nameOf(2));
    } else {
      out.push(line("row-line", `<b>${nameOf(0)}${join(first)}</b>`));
      items(second, nameOf(1));
      items(third!, nameOf(2));
    }
  }
  return `<div class="table-rows" data-table="${number}">\n${out.join("\n")}\n</div>`;
}
