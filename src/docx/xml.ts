import { DOMParser, onErrorStopParsing } from "@xmldom/xmldom";
import type { Document, Element } from "@xmldom/xmldom";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export function parseXml(source: string): Document {
  // A byte order mark before the XML declaration is a fatal error to xmldom.
  return new DOMParser({ onError: onErrorStopParsing }).parseFromString(
    source.replace(/^\uFEFF/, ""),
    "application/xml",
  );
}

/** Tracked changes whose content is no longer part of the document. */
export const REMOVED_REVISIONS: ReadonlySet<string> = new Set(["del", "moveFrom"]);

/** The first direct child element named `name` in the w namespace. */
export function wChild(parent: Element | null, name: string): Element | null {
  const child = Array.from(parent?.childNodes ?? []).find(
    (node) => node.nodeType === 1 && (node as Element).namespaceURI === W && (node as Element).localName === name,
  );
  return (child as Element | undefined) ?? null;
}

export function wAttr(element: Element | null, name: string): string | null {
  return element?.getAttributeNodeNS(W, name)?.value ?? null;
}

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

const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";

/**
 * The descendant elements of a paragraph's own content, in document order.
 * Leaves out the fallback of alternate content, which repeats its choice,
 * and text boxes, which are not supported.
 */
export function* contentElements(root: Element): Generator<Element> {
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.namespaceURI === MC && element.localName === "Fallback") continue;
    if (element.namespaceURI === W && element.localName === "txbxContent") continue;
    yield element;
    yield* contentElements(element);
  }
}
