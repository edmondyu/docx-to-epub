import type { Element } from "@xmldom/xmldom";
import { dissolve } from "./sdt.js";
import type { StyleResolver } from "./styles.js";
import { W, ancestor, childElements, isW, wAttr, wChild } from "./xml.js";

/** Set on each paragraph out of a frame: the frame's own number, then its fill. */
const FRAME = "data-frame";

export interface Frame {
  /** Tells one frame from the next. */
  id: string;
  fill: string;
}

export const frameOf = (p: Element): Frame | null => {
  const [id, fill = ""] = p.getAttribute(FRAME)?.split(":") ?? [];
  return id ? { id, fill } : null;
};

const live = (parent: Element, name: string): Element[] => childElements(parent).filter((child) => isW(child, name));

/** The only cell of a table that has one, null for any other table. */
function onlyCell(table: Element): Element | null {
  const rows = live(table, "tr");
  const cells = rows.length === 1 ? live(rows[0]!, "tc") : [];
  return cells.length === 1 ? cells[0]! : null;
}

/** Whether any side of the cell is drawn, by the cell, the table or its style in that order. */
function isDrawn(table: Element, cell: Element, styles: StyleResolver): boolean {
  const tblPr = wChild(table, "tblPr");
  const layers = [wChild(wChild(cell, "tcPr"), "tcBorders"), wChild(tblPr, "tblBorders")];
  const styleId = wAttr(wChild(tblPr, "tblStyle"), "val") ?? "";
  return [["top"], ["bottom"], ["left", "start"], ["right", "end"]].some((names) => {
    const side =
      layers.flatMap((layer) => names.map((name) => wChild(layer, name))).find(Boolean) ??
      styles.tableBorder(styleId, names);
    return !["nil", "none"].includes(wAttr(side, "val") ?? "nil");
  });
}

/**
 * Dissolves every table of a single cell under `body` into its paragraphs, in place:
 * authors draw one as a frame around text, or to lay a page out, never to tabulate.
 * Those of a visible frame are marked for `frameOf`. A table inside such a cell is a table still.
 */
export function unwrapFrames(body: Element, styles: StyleResolver): void {
  const found = Array.from(body.getElementsByTagNameNS(W, "tbl")).flatMap((table, i) => {
    const cell = ancestor(table, "p") ? null : onlyCell(table);
    if (!cell) return [];
    const shd = wChild(wChild(cell, "tcPr"), "shd") ?? wChild(wChild(table, "tblPr"), "shd");
    const shade = wAttr(shd, "fill") ?? "";
    const fill = /^(?!f{6}$)[0-9a-f]{6}$/i.test(shade) ? shade : "";
    return [{ table, cell, mark: fill || isDrawn(table, cell, styles) ? `${i}:${fill}` : null }];
  });
  // Outermost last, so that a frame within a frame reads as one.
  for (const { cell, mark } of [...found].reverse()) {
    if (mark === null) continue;
    for (const p of Array.from(cell.getElementsByTagNameNS(W, "p"))) p.setAttribute(FRAME, mark);
  }
  for (const { cell } of found) {
    const tcPr = wChild(cell, "tcPr");
    if (tcPr) cell.removeChild(tcPr);
  }
  dissolve(found.map(({ table, cell }) => ({ control: table, content: cell })));
}
