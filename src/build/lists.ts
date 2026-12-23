import type { Element } from "@xmldom/xmldom";
import { levelKey, paraNumbering, type ListLevel } from "../docx/numbering.js";
import type { StyleResolver } from "../docx/styles.js";

/** Numbered, bulleted, or a level whose format is none, which shows no marker. */
export type ListKind = "ol" | "ul" | "none";

export interface ListItemInfo {
  kind: ListKind;
  level: number;
  numId: string;
}

export function paraListInfo(p: Element, formats: Map<string, ListLevel>, styles: StyleResolver): ListItemInfo | null {
  const numbering = paraNumbering(p, styles);
  if (!numbering) return null;
  const def = formats.get(levelKey(numbering.numId, numbering.ilvl));
  const kind = def?.format === "none" ? "none" : def?.ordered ? "ol" : "ul";
  return { kind, level: Number(numbering.ilvl), numId: numbering.numId };
}

const OPENING: Record<ListKind, string> = { ol: "<ol>", ul: "<ul>", none: "<ul class=\"unmarked\">" };

/**
 * Builds nested lists item by item, returning the markup each step adds.
 * An item stays open so that a deeper one nests inside it.
 */
export class ListBuilder {
  /** The open lists, outermost first, each with the Word level and list it was opened for. */
  private readonly open: ListItemInfo[] = [];

  get isEmpty(): boolean {
    return this.open.length === 0;
  }

  /** The item's markup, `opened` when it starts a new outermost list. */
  push(item: ListItemInfo, liHtml: string): { html: string; opened: boolean } {
    const parts: string[] = [];
    // Lists are matched by Word level, so items of a level that skips another stay siblings,
    // nested one deeper only, as a list directly in a list is not valid.
    while ((this.open.at(-1)?.level ?? -1) > item.level) parts.push(this.pop());
    const top = this.open.at(-1);
    let opened = false;
    if (top?.level === item.level && top.kind === item.kind && top.numId === item.numId) parts.push("</li>");
    else {
      if (top?.level === item.level) parts.push(this.pop());
      parts.push(OPENING[item.kind]);
      this.open.push(item);
      opened = this.open.length === 1;
    }
    parts.push(`<li>${liHtml}`);
    return { html: parts.join("\n"), opened };
  }

  /** Ends every open list. */
  close(): string {
    const parts: string[] = [];
    while (this.open.length) parts.push(this.pop());
    return parts.join("\n");
  }

  private pop(): string {
    return `</li></${this.open.pop()!.kind === "ol" ? "ol" : "ul"}>`;
  }
}
