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
