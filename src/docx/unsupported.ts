import type { Element } from "@xmldom/xmldom";
import { pushItem } from "../report.js";
import type { ReportItem } from "../types.js";
import { W, contentElements, wAttr } from "./xml.js";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const VML = "urn:schemas-microsoft-com:vml";
const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const DRAWINGML = "http://schemas.openxmlformats.org/drawingml/2006/";
const PICTURE_URI = `${DRAWINGML}picture`;
const NOTE_SEPARATORS = new Set(["separator", "continuationSeparator", "continuationNotice"]);

/** The report's name for a DrawingML object, never text of the book. */
const OBJECT_KINDS: Record<string, string> = {
  [`${DRAWINGML}chart`]: "chart",
  [`${DRAWINGML}diagram`]: "SmartArt",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingShape": "shape",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup": "group",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas": "canvas",
};

const is = (element: Element, ns: string, name: string): boolean =>
  element.namespaceURI === ns && element.localName === name;

const descendants = (element: Element, ns: string, name: string): Element[] =>
  Array.from(element.getElementsByTagNameNS(ns, name));

/** Turns a body element into the `ParaInfo.index` of its paragraph. */
export type Locate = (element: Element) => number | undefined;

/** The objects of a drawing or VML picture that the build drops: anything but an embedded picture. */
function droppedObjects(element: Element): string[] {
  const kinds: string[] = [];
  if (is(element, W, "drawing") || is(element, W, "pict")) {
    // A text box is reported as textbox-present.
    if (!descendants(element, W, "txbxContent").length) {
      for (const data of descendants(element, A, "graphicData")) {
        const uri = data.getAttribute("uri") ?? "";
        if (uri !== PICTURE_URI) kinds.push(OBJECT_KINDS[uri] ?? (uri.split("/").pop() || "object"));
      }
    }
  }
  if (is(element, A, "blip") && !element.getAttributeNS(R, "embed")) kinds.push("linked-picture");
  if (is(element, VML, "imagedata") && !element.getAttributeNS(R, "id")) kinds.push("linked-picture");
  if (is(element, W, "altChunk")) kinds.push("altChunk");
  return kinds;
}

const symbolName = (sym: Element): string => `${wAttr(sym, "font") ?? ""} ${wAttr(sym, "char") ?? ""}`.trim();

/** Red items for content the build cannot carry over, yellow for symbol-font characters. */
export function unsupportedContent(
  body: Element,
  notes: { footnotes: Element | null; endnotes: Element | null },
  locate: Locate,
): ReportItem[] {
  const report: ReportItem[] = [];
  const red = (code: string, message: string, paragraph: number | undefined, detail?: string): void =>
    pushItem(report, { level: "red", code, message, paragraph, detail });
  const symbols = new Map<number | undefined, Set<string>>();
  const math = new Set<number | undefined>();
  const scan = (element: Element, at: number | undefined): void => {
    if (is(element, W, "sym")) {
      const set = symbols.get(at) ?? new Set();
      symbols.set(at, set.add(symbolName(element)));
    }
    if (is(element, M, "oMath")) math.add(at);
  };

  for (const element of contentElements(body)) {
    const at = locate(element);
    for (const kind of droppedObjects(element)) {
      red("object-unsupported", "Word 內有無法轉換的物件（圖表、SmartArt、連結圖片等），請改成圖片或文字", at, kind);
    }
    scan(element, at);
  }

  const referenceAt = (name: string): Map<string, number | undefined> => {
    const refs = new Map<string, number | undefined>();
    for (const ref of descendants(body, W, name)) {
      const id = wAttr(ref, "id") ?? "";
      if (!refs.has(id)) refs.set(id, locate(ref));
    }
    return refs;
  };

  const footnoteRefs = referenceAt("footnoteReference");
  const referenced = (root: Element | null, name: string, refs: Map<string, number | undefined>): Element[] =>
    (root ? descendants(root, W, name) : []).filter(
      (note) => !NOTE_SEPARATORS.has(wAttr(note, "type") ?? "") && refs.has(wAttr(note, "id") ?? ""),
    );

  for (const note of referenced(notes.footnotes, "footnote", footnoteRefs)) {
    const at = footnoteRefs.get(wAttr(note, "id") ?? "");
    if (descendants(note, W, "tbl").length) red("object-unsupported", "腳註內有表格，請改成文字", at, "footnote-table");
    const pictures = ["drawing", "pict", "object"].some((name) => descendants(note, W, name).length);
    if (pictures) red("object-unsupported", "腳註內有圖片，請移到正文", at, "footnote-picture");
    for (const element of contentElements(note)) scan(element, at);
  }

  const endnoteRefs = referenceAt("endnoteReference");
  const endnotes = referenced(notes.endnotes, "endnote", endnoteRefs);
  if (endnotes.length) {
    const first = Math.min(...endnotes.map((note) => endnoteRefs.get(wAttr(note, "id") ?? "") ?? Infinity));
    red("endnotes-present", "Word 內有尾註，第一版不支援，請改成腳註", Number.isFinite(first) ? first : undefined, `${endnotes.length} 個尾註`);
  }

  for (const at of math) red("equation-present", "Word 內有方程式，第一版不支援，請改成圖片", at);
  for (const [at, names] of symbols) {
    pushItem(report, {
      level: "yellow",
      code: "symbol-font-char",
      message: "Word 內有符號字型字元，請確認 EPUB 顯示正確",
      paragraph: at,
      detail: [...names].join(", "),
    });
  }
  return report;
}
