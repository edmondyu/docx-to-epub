import type { Element, Node } from "@xmldom/xmldom";
import { W, isLineBreak, isW, leafText, wAttr, wChild } from "../docx/xml.js";
import type { Link, TypedMark } from "../types.js";

import { inlineContent, paragraphText } from "./runs.js";

interface Letter {
  /** The w:t it is in, null for any other element. */
  node: Element | null;
  /** Where it stands in that w:t. */
  at: number;
  isRaised: boolean;
}

/** A paragraph's text as `paragraphText` gives it, with where each of its characters comes from. */
export function letters(p: Element): { text: string; letters: Letter[] } {
  let text = "";
  const from: Letter[] = [];
  for (const { node, rPr } of inlineContent(p)) {
    const own = leafText(node) ?? (node.localName === "ruby" ? paragraphText(wChild(node, "rubyBase") ?? node) : isLineBreak(node) ? "\n" : "");
    const isText = isW(node, "t");
    const isRaised = isText && wAttr(wChild(rPr, "vertAlign"), "val") === "superscript";
    for (let at = 0; at < own.length; at += 1) from.push({ node: isText ? node : null, at, isRaised });
    text += own;
  }
  return { text, letters: from };
}

/** Takes the first `length` characters out of a paragraph. */
export function dropStart(p: Element, length: number): void {
  const nodes = new Map<Element, number>();
  for (const { node } of letters(p).letters.slice(0, length)) if (node) nodes.set(node, (nodes.get(node) ?? 0) + 1);
  for (const [node, count] of nodes) node.textContent = (node.textContent ?? "").slice(count);
}

/** Puts a w:footnoteReference in place of each mark of a paragraph, its id from `idOf`; the text around keeps its link. */
export function placeReferences(p: Element, marks: TypedMark[], idOf: (n: number) => string, links: Map<Element, Link>): void {
  const from = letters(p).letters;
  // From the last, so that the ones before it keep their places.
  for (const { n, at, mark } of [...marks].sort((a, b) => b.at - a.at)) {
    const first = from[at]!;
    const last = from[at + mark.length - 1]!;
    const node = first.node!;
    const end = last.node!;
    const rest = (end.textContent ?? "").slice(last.at + 1);
    for (const { node: middle } of from.slice(at, at + mark.length)) if (middle && middle !== node && middle !== end) middle.textContent = "";
    const reference = p.ownerDocument!.createElementNS(W, "w:footnoteReference");
    reference.setAttributeNS(W, "w:id", idOf(n));
    const parent = node.parentNode as Node;
    parent.insertBefore(reference, node.nextSibling);
    if (end === node) {
      const after = node.cloneNode(false) as Element;
      after.textContent = rest;
      parent.insertBefore(after, reference.nextSibling);
      const link = links.get(node);
      if (link) links.set(after, link);
    } else end.textContent = rest;
    node.textContent = (node.textContent ?? "").slice(0, first.at);
  }
}

/** Whether every character of a mark is plain text, so that it can be taken out. */
export const isPlain = (from: Letter[], { at, mark }: Pick<TypedMark, "at" | "mark">): boolean =>
  from.slice(at, at + mark.length).every(({ node }) => node !== null);
