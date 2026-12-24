import type { Element, Node } from "@xmldom/xmldom";
import { W, wChild } from "./xml.js";

/** The sibling links xmldom keeps on every node, which its types mark read-only. */
interface Links {
  parentNode: Node | null;
  firstChild: Node | null;
  lastChild: Node | null;
  previousSibling: Node | null;
  nextSibling: Node | null;
}

const links = (node: Node): Links => node as unknown as Links;

/** Puts the children of `content` where `control` stands, by its links alone, leaving `parent.childNodes` stale. */
function splice(parent: Node, control: Element, content: Element | null): void {
  const at = links(control);
  const first = content?.firstChild ?? null;
  const last = content?.lastChild ?? null;
  for (let node = first; node; node = node.nextSibling) links(node).parentNode = parent;
  if (first && last) {
    links(first).previousSibling = at.previousSibling;
    links(last).nextSibling = at.nextSibling;
  }
  if (at.previousSibling) links(at.previousSibling).nextSibling = first ?? at.nextSibling;
  else links(parent).firstChild = first ?? at.nextSibling;
  if (at.nextSibling) links(at.nextSibling).previousSibling = last ?? at.previousSibling;
  else links(parent).lastChild = last ?? at.previousSibling;
  if (content) links(content).firstChild = links(content).lastChild = null;
  at.parentNode = at.previousSibling = at.nextSibling = null;
}

/** Replaces each control, given in document order, with the children of its content. */
export function dissolve(items: { control: Element; content: Element | null }[]): void {
  // xmldom reindexes a parent's childNodes on every insert or removal,
  // so the links are rewired first and each parent reindexed once.
  const parents = new Set<Node>();
  // Document order lists a control before those inside it, so go backwards.
  for (const { control, content } of [...items].reverse()) {
    const parent = control.parentNode!;
    splice(parent, control, content);
    parents.add(parent);
  }
  // Appending is cheap, while a removal reindexes the whole list and refreshes live lists.
  for (const parent of parents) {
    const marker = parent.ownerDocument!.createTextNode("");
    parent.appendChild(marker);
    parent.removeChild(marker);
  }
}

/**
 * Dissolves every content control under `root` into its own content, in place,
 * and returns how many there were.
 * Google Docs exports park whole paragraphs, tables and runs in them,
 * which a walk over direct children would silently skip.
 */
export function unwrapSdt(root: Element): number {
  const controls = Array.from(root.getElementsByTagNameNS(W, "sdt"));
  dissolve(controls.map((control) => ({ control, content: wChild(control, "sdtContent") })));
  return controls.length;
}
