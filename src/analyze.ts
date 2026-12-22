import type { Element, Node } from "@xmldom/xmldom";
import { stripHidden } from "./docx/hidden.js";
import { openDocx } from "./docx/package.js";
import { unwrapSdt } from "./docx/sdt.js";
import { StyleResolver } from "./docx/styles.js";
import { droppedNumbering, unsupportedContent } from "./docx/unsupported.js";
import { REMOVED_REVISIONS, W, isOn, symChar, wAttr, wChild } from "./docx/xml.js";
import { pushItem } from "./report.js";
import type {
  AnalyzeResult,
  HiddenRemoval,
  HiddenResult,
  ParaInfo,
  ReportItem,
} from "./types.js";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const VML = "urn:schemas-microsoft-com:vml";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const TITLE_MAX_CHARS = 40;

const paragraphsOf = (root: Element): Element[] => Array.from(root.getElementsByTagNameNS(W, "p"));

export function ancestor(node: Node, name: string): Element | null {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    const element = parent as Element;
    if (element.namespaceURI === W && element.localName === name) return element;
  }
  return null;
}

/**
 * The body's paragraphs in document order, tables included and text boxes left out.
 * Positions here are `ParaInfo.index`,
 * given a body already through unwrapSdt and stripHidden.
 */
export const bodyParagraphs = (body: Element): Element[] =>
  paragraphsOf(body).filter((p) => !ancestor(p, "p"));

const isRemoved = (run: Element): boolean =>
  [...REMOVED_REVISIONS].some((name) => ancestor(run, name) !== null);

/**
 * The runs of the paragraph itself, not those of a text box anchored in it,
 * nor those a tracked change removed, nor a ruby annotation.
 */
const ownRuns = (p: Element): Element[] =>
  Array.from(p.getElementsByTagNameNS(W, "r")).filter(
    (run) => ancestor(run, "p") === p && !isRemoved(run) && !ancestor(run, "rt"),
  );

const isPageBreak = (element: Element): boolean =>
  element.localName === "br" && wAttr(element, "type") === "page";

function runText(run: Element): string {
  let text = "";
  for (const node of Array.from(run.childNodes)) {
    const child = node as Element;
    if (child.namespaceURI !== W) continue;
    if (child.localName === "t") text += child.textContent ?? "";
    else if (child.localName === "tab") text += "\t";
    else if (child.localName === "noBreakHyphen") text += "\u2011";
    else if (child.localName === "sym") text += symChar(child) ?? "";
    else if (child.localName === "cr") text += "\n";
    // Page and column breaks are layout, not text.
    else if (child.localName === "br" && (wAttr(child, "type") ?? "textWrapping") === "textWrapping") {
      text += "\n";
    }
  }
  return text;
}

function paraInfo(p: Element, index: number, styles: StyleResolver): ParaInfo {
  const pPr = wChild(p, "pPr");
  const styleId = wAttr(wChild(pPr, "pStyle"), "val") ?? "";
  const runs = ownRuns(p).map((element) => ({ element, text: runText(element) }));
  const visible = runs.filter((run) => run.text.trim()).map((run) => wChild(run.element, "rPr"));
  const size = visible.length ? styles.runValue(visible[0]!, styleId, "sz") : null;
  const jc = styles.paragraphProperty(pPr, styleId, "jc");
  const breakBefore = styles.paragraphProperty(pPr, styleId, "pageBreakBefore");

  return {
    index,
    text: runs.map((run) => run.text).join(""),
    styleId,
    styleName: styles.nameOf(styleId),
    headingLevel: styles.headingLevel(styleId),
    fontSizePt: size === null ? null : Number(size) / 2,
    bold: visible.length > 0 && visible.every((rPr) => styles.toggle(rPr, styleId, "b")),
    centered: wAttr(jc, "val") === "center",
    pageBreakBefore:
      (breakBefore !== null && isOn(breakBefore)) ||
      runs.some((run) => Array.from(run.element.childNodes).some((node) => isPageBreak(node as Element))),
    inTable: ancestor(p, "tbl") !== null,
    hasImage: runs.some(
      ({ element }) =>
        element.getElementsByTagNameNS(A, "blip").length > 0 ||
        element.getElementsByTagNameNS(VML, "imagedata").length > 0,
    ),
  };
}

/** Whether the node sits in an mc:Fallback, the copy Word keeps for older readers. */
function inFallback(node: Node): boolean {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    const element = parent as Element;
    if (element.namespaceURI === MC && element.localName === "Fallback") return true;
  }
  return false;
}

/** The body's text boxes, each counted once: not its fallback copy, nor a box inside another. */
const textBoxes = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "txbxContent")).filter(
    (box) => !inFallback(box) && !ancestor(box, "txbxContent"),
  );

/** Bold centred short lines that open a page, likely titles missing a heading style. */
function unstyledTitles(paragraphs: ParaInfo[]): ParaInfo[] {
  return paragraphs.filter((para, i) => {
    const previous = paragraphs[i - 1];
    const chars = Array.from(para.text.trim()).length;
    return (
      para.headingLevel === 0 &&
      para.bold &&
      para.centered &&
      chars > 0 &&
      chars <= TITLE_MAX_CHARS &&
      // The break may sit in an otherwise empty paragraph just above.
      (para.pageBreakBefore || (previous?.pageBreakBefore === true && !previous.text.trim()))
    );
  });
}

/**
 * Reports what stripHidden did, against `ParaInfo.index`.
 * `locate` turns its paragraph position into that index.
 * Web-hidden text is left to `reportWebHidden`.
 */
function reportHidden(
  report: ReportItem[],
  { removals, keptHiddenMarks }: HiddenResult,
  locate: (position: number) => number | undefined,
  source = "",
): void {
  for (const { kind, paragraph, chars, preview } of removals) {
    if (kind !== "vanish") continue;
    pushItem(report, {
      level: "yellow",
      code: "hidden-text-removed",
      message: "已移除 Word 內的隱藏文字，請確認",
      paragraph: locate(paragraph),
      detail: `${source}${chars} 字：${preview}`,
    });
  }
  for (const position of keptHiddenMarks) {
    pushItem(report, {
      level: "yellow",
      code: "hidden-paragraph-mark-kept",
      message: "段落標記設為隱藏，但段內有可見內容，已保留",
      paragraph: locate(position),
    });
  }
}

/** A Word table of contents web-hides every page number, too many to list one by one. */
function reportWebHidden(report: ReportItem[], removals: HiddenRemoval[]): void {
  const webHidden = removals.filter((removal) => removal.kind === "webHidden");
  if (!webHidden.length) return;
  const chars = webHidden.reduce((sum, removal) => sum + removal.chars, 0);
  pushItem(report, {
    level: "yellow",
    code: "hidden-toc-page-numbers-removed",
    message: "已移除目錄頁碼等網頁隱藏文字",
    detail: `${webHidden.length} 處，共 ${chars} 字`,
  });
}

export async function analyze(docx: Uint8Array | ArrayBuffer): Promise<AnalyzeResult> {
  const pkg = await openDocx(docx);
  const styles = new StyleResolver(pkg.styles);
  const body = wChild(pkg.document.documentElement, "body");
  if (!body) throw new Error("Not a Word document: the body is missing");

  unwrapSdt(body);
  const original = paragraphsOf(body);
  const hidden = stripHidden(body, styles);
  const elements = bodyParagraphs(body);
  const paragraphs = elements.map((p, index) => paraInfo(p, index, styles));
  const indexOf = new Map(elements.map((p, index) => [p, index]));

  // A removed paragraph maps to the next surviving one, else to the last.
  const locate = (position: number): number | undefined => {
    for (const p of original.slice(position)) {
      const index = indexOf.get(p);
      if (index !== undefined) return index;
    }
    return paragraphs.at(-1)?.index;
  };

  const report: ReportItem[] = [];
  reportHidden(report, hidden, locate);
  const removals = [...hidden.removals];

  const footnotes = pkg.footnotes?.documentElement;
  if (footnotes) {
    unwrapSdt(footnotes);
    const notes = paragraphsOf(footnotes).map((p) => wAttr(ancestor(p, "footnote"), "id"));
    const references = new Map(
      Array.from(body.getElementsByTagNameNS(W, "footnoteReference"), (reference) => [
        wAttr(reference, "id"),
        ancestor(reference, "p"),
      ]),
    );
    const locateNote = (position: number): number | undefined => {
      const p = references.get(notes[position] ?? null);
      return p ? indexOf.get(p) : undefined;
    };
    const noteHidden = stripHidden(footnotes, styles);
    reportHidden(report, noteHidden, locateNote, "腳註 ");
    removals.push(...noteHidden.removals);
  }
  reportWebHidden(report, removals);

  for (const table of Array.from(body.getElementsByTagNameNS(W, "tbl"))) {
    if (ancestor(table, "tbl") || ancestor(table, "p")) continue;
    const first = paragraphsOf(table).find((p) => indexOf.has(p));
    pushItem(report, {
      level: "red",
      code: "table-present",
      message: "Word 內有表格，第一版不支援，請改用代製服務",
      paragraph: first && indexOf.get(first),
    });
  }

  for (const box of textBoxes(body)) {
    const anchor = ancestor(box, "p");
    pushItem(report, {
      level: "red",
      code: "textbox-present",
      message: "Word 內有文字方塊，第一版不支援，請改用代製服務",
      paragraph: anchor ? indexOf.get(anchor) : undefined,
    });
  }

  // An element outside any paragraph, such as an altChunk, is placed at the next paragraph.
  const locateElement = (element: Element): number | undefined => {
    for (let node: Node | null = element; node; node = node.parentNode) {
      const index = indexOf.get(node as Element);
      if (index !== undefined) return index;
    }
    for (let next = element.nextSibling; next; next = next.nextSibling) {
      if (next.nodeType !== 1) continue;
      const first = [next as Element, ...paragraphsOf(next as Element)].find((p) => indexOf.has(p));
      if (first) return indexOf.get(first);
    }
    return paragraphs.at(-1)?.index;
  };
  const notes = { footnotes: footnotes ?? null, endnotes: pkg.endnotes?.documentElement ?? null };
  report.push(...unsupportedContent(body, notes, locateElement));
  report.push(...droppedNumbering(elements, paragraphs, styles, pkg.numbering));

  const outline = paragraphs.flatMap(({ index, headingLevel, text }) =>
    headingLevel && text.trim() ? [{ index, level: headingLevel, text }] : [],
  );
  const suspects = unstyledTitles(paragraphs);
  const headingsConsistent = outline.some((entry) => entry.level === 1) && suspects.length === 0;
  if (!headingsConsistent) {
    pushItem(report, {
      level: "yellow",
      code: "headings-inconsistent",
      message: "章節標題樣式不齊全，請確認目錄",
      paragraph: suspects[0]?.index,
    });
  }

  return { paragraphs, outline, headingsConsistent, report };
}
