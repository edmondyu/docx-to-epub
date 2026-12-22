import type { Document, Element } from "@xmldom/xmldom";
import { labelDropped, listFormats, paraNumbering } from "../build/lists.js";
import { pushItem } from "../report.js";
import type { ParaInfo, ReportItem } from "../types.js";
import type { StyleResolver } from "./styles.js";
import { REMOVED_REVISIONS, W, contentElements, wAttr } from "./xml.js";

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

/** `contentElements`, leaving out tracked deletions and moves away too, as they are not output. */
function* liveElements(root: Element): Generator<Element> {
  for (const element of contentElements(root)) {
    let removed = false;
    for (let node: Element | null = element; node && node !== root; node = node.parentNode as Element | null) {
      if (node.namespaceURI === W && REMOVED_REVISIONS.has(node.localName!)) removed = true;
    }
    if (!removed) yield element;
  }
}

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
      // Legacy WordArt keeps its text in an attribute, out of the ledger's sight; a horizontal rule has none.
      if (descendants(element, VML, "textpath").length) kinds.push("WordArt");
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

  for (const element of liveElements(body)) {
    const at = locate(element);
    for (const kind of droppedObjects(element)) {
      red("object-unsupported", "Word 內有無法轉換的物件（圖表、SmartArt、連結圖片等），請改成圖片或文字", at, kind);
    }
    scan(element, at);
  }

  const referenceAt = (name: string): Map<string, number | undefined> => {
    const refs = new Map<string, number | undefined>();
    for (const ref of liveElements(body)) {
      if (!is(ref, W, name)) continue;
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
    const live = [...liveElements(note)];
    if (live.some((e) => is(e, W, "tbl"))) red("object-unsupported", "腳註內有表格，請改成文字", at, "footnote-table");
    const pictures = live.some((e) => ["drawing", "pict", "object"].some((name) => is(e, W, name)));
    if (pictures) red("object-unsupported", "腳註內有圖片，請移到正文", at, "footnote-picture");
    for (const element of live) scan(element, at);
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

// A level's template may hold words, as 第%1章 does, and the report names only its shape.
const safeTemplate = (text: string): string => (/^[\x20-\x7e]*$/.test(text) ? text : "自訂文字");

/**
 * Yellow for Word's automatic numbers the EPUB does not show:
 * on a heading, which is not a list item, or in a list level an <ol> cannot render.
 */
export function droppedNumbering(
  elements: Element[],
  paragraphs: ParaInfo[],
  styles: StyleResolver,
  numbering: Document | null,
): ReportItem[] {
  const formats = listFormats(numbering);
  const found = new Map<string, { paragraph: number; heading: boolean; count: number }>();
  elements.forEach((p, i) => {
    const para = paragraphs[i]!;
    const level = paraNumbering(p, styles);
    if (!level || para.inTable) return;
    const heading = para.headingLevel > 0 || ["Title", "Heading 4"].includes(para.styleName);
    const def = formats.get(`${level.numId}:${level.ilvl}`);
    if (!heading && !(def && labelDropped(def))) return;
    const key = `${heading}:${level.numId}:${level.ilvl}`;
    const entry = found.get(key) ?? { paragraph: para.index, heading, count: 0 };
    found.set(key, { ...entry, count: entry.count + 1 });
  });

  return [...found].map(([key, { paragraph, heading, count }]) => {
    const def = formats.get(key.slice(key.indexOf(":") + 1));
    const shape = def ? `numFmt ${def.format}, lvlText ${safeTemplate(def.text)}` : "numbering.xml 沒有此層";
    return {
      level: "yellow",
      code: "numbering-label-dropped",
      message: heading ? "標題用了 Word 自動編號，EPUB 不會顯示編號，請把編號打成文字" : "列表編號格式 EPUB 無法顯示，會變成 1. 2. 3.，請確認",
      paragraph,
      detail: `${shape}，共 ${count} 段`,
    };
  });
}
