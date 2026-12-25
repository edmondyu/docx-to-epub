import { DOMParser, onErrorStopParsing } from "@xmldom/xmldom";
import type { Document, Element, Node } from "@xmldom/xmldom";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
export const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
export const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
export const VML = "urn:schemas-microsoft-com:vml";

export function parseXml(source: string): Document {
  // A byte order mark before the XML declaration is a fatal error to xmldom.
  return new DOMParser({ onError: onErrorStopParsing }).parseFromString(
    source.replace(/^\uFEFF/, ""),
    "application/xml",
  );
}

/** Tracked changes whose content is no longer part of the document. */
export const REMOVED_REVISIONS: ReadonlySet<string> = new Set(["del", "moveFrom"]);

/** Whether the node is the element `name` in namespace `ns`. */
export const isNs = (node: Node | null | undefined, ns: string, name: string): boolean =>
  (node as Element | null | undefined)?.namespaceURI === ns && (node as Element).localName === name;

/** Whether the node is the element `name` in the w namespace. */
export const isW = (node: Node | null | undefined, name: string): boolean => isNs(node, W, name);

/** The direct child elements of a node. */
export function childElements(parent: Node): Element[] {
  const elements: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1) elements.push(node as Element);
  }
  return elements;
}

/** The first direct child element named `name` in the w namespace. */
export function wChild(parent: Element | null, name: string): Element | null {
  for (let node = parent?.firstChild ?? null; node; node = node.nextSibling) {
    if (isW(node, name)) return node as Element;
  }
  return null;
}

export function wAttr(element: Element | null, name: string): string | null {
  return element?.getAttributeNodeNS(W, name)?.value ?? null;
}

/** The nearest ancestor of a node that is the w element `name`. */
export function ancestor(node: Node, name: string): Element | null {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (isW(parent, name)) return parent as Element;
  }
  return null;
}

/** The w elements `name` right under an element. */
export const wChildren = (parent: Element, name: string): Element[] => childElements(parent).filter((child) => isW(child, name));

/** A paragraph's w:pStyle, "" when it sets none. */
export const paraStyleId = (p: Element): string => wAttr(wChild(wChild(p, "pPr"), "pStyle"), "val") ?? "";

/** Whether an on/off element such as w:vanish is switched on. */
export function isOn(element: Element): boolean {
  const value = (wAttr(element, "val") || "true").toLowerCase();
  return !["0", "false", "off"].includes(value);
}

/** An on/off property such as w:vanish: null when `rPr` does not set it. */
export function wToggle(rPr: Element | null, name: string): boolean | null {
  const element = wChild(rPr, name);
  return element ? isOn(element) : null;
}

/** The joined w:t text of an element's descendants. */
export function wText(element: Element): string {
  return Array.from(element.getElementsByTagNameNS(W, "t"), (t) => t.textContent ?? "").join("");
}

/**
 * The character a w:sym stands for, by its code point;
 * null for a symbol font's private-use glyph, which has no Unicode meaning.
 */
export function symChar(sym: Element): string | null {
  const code = parseInt(wAttr(sym, "char") ?? "", 16);
  if (!(code >= 0x20) || (code >= 0xe000 && code <= 0xf8ff) || code > 0x10ffff) return null;
  return String.fromCodePoint(code);
}

/** The text of a run leaf such as w:t or w:tab, null for a break or any other node. */
export function leafText(node: Node): string | null {
  if ((node as Element).namespaceURI !== W) return null;
  const element = node as Element;
  switch (element.localName) {
    case "t":
      return element.textContent ?? "";
    case "tab":
      return "\t";
    case "noBreakHyphen":
      return "\u2011";
    case "sym":
      return symChar(element) ?? "";
    default:
      return null;
  }
}

export const isPageBreak = (node: Node): boolean => isW(node, "br") && wAttr(node as Element, "type") === "page";

// Unlike the Python, a page or column break is a split signal, not a line break.
export const isLineBreak = (node: Node): boolean =>
  isW(node, "cr") || (isW(node, "br") && !["page", "column"].includes(wAttr(node as Element, "type") ?? ""));

/** The descendant elements of `root` in document order, leaving out each that `skip` accepts with all inside it. */
export function* descendantElements(root: Element, skip?: (element: Element) => boolean): Generator<Element> {
  let node = root.firstChild;
  while (node) {
    const element = node.nodeType === 1 && !skip?.(node as Element) ? (node as Element) : null;
    if (element) yield element;
    // Into the element's children, else on to the next sibling of it or of an ancestor below root.
    let next = element?.firstChild ?? null;
    for (let up: Node | null = node; !next && up && up !== root; up = up.parentNode) next = up.nextSibling;
    node = next;
  }
}

/**
 * Whether an element is a branch of alternate content that is not read.
 * Every branch renders the same content, so the first mc:Choice is read, and mc:Fallback only when there is none.
 */
export function isUnreadBranch(element: Element): boolean {
  if (element.namespaceURI !== MC || (element.localName !== "Choice" && element.localName !== "Fallback")) return false;
  for (let sibling = element.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (isNs(sibling, MC, "Choice")) return true;
  }
  return false;
}

/**
 * Whether an element is outside a paragraph's own content, with all inside it:
 * an unread branch of alternate content, a text box, which is not supported,
 * or a tracked deletion or move away.
 */
export const isOutsideContent = (element: Element): boolean =>
  isUnreadBranch(element) ||
  (element.namespaceURI === W && (element.localName === "txbxContent" || REMOVED_REVISIONS.has(element.localName!)));

/** Whether the node lies inside an element that `isOutsideContent` accepts. */
export function inOutsideContent(node: Node): boolean {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (parent.nodeType === 1 && isOutsideContent(parent as Element)) return true;
  }
  return false;
}

/** The descendant elements of a paragraph's own content, in document order. */
export const contentElements = (root: Element): Generator<Element> => descendantElements(root, isOutsideContent);

export function isInside(element: Element, holder: Element): boolean {
  for (let node = element.parentNode; node; node = node.parentNode) if (node === holder) return true;
  return false;
}
