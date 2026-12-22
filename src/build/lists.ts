import type { Element } from "@xmldom/xmldom";
import { levelKey, paraNumbering, type ListLevel } from "../docx/numbering.js";
import type { StyleResolver } from "../docx/styles.js";

export interface ListItemInfo {
  ordered: boolean;
  level: number;
  numId: string;
}

export function paraListInfo(p: Element, formats: Map<string, ListLevel>, styles: StyleResolver): ListItemInfo | null {
  const numbering = paraNumbering(p, styles);
  if (!numbering) return null;
  const def = formats.get(levelKey(numbering.numId, numbering.ilvl));
  return { ordered: def?.ordered ?? false, level: Number(numbering.ilvl), numId: numbering.numId };
}

/**
 * Builds nested lists item by item, returning the markup each step adds.
 * An item stays open so that a deeper one nests inside it.
 */
export class ListBuilder {
  private readonly open: ("ol" | "ul")[] = [];

  get isEmpty(): boolean {
    return this.open.length === 0;
  }

  push(level: number, ordered: boolean, liHtml: string): string {
    const parts: string[] = [];
    const tag = ordered ? "ol" : "ul";
    // Going more than one level deeper would put a list directly in a list.
    const depth = Math.min(level, this.open.length);
    while (this.open.length > depth + 1) parts.push(this.pop());
    if (this.open.length === depth + 1) {
      if (this.open[depth] === tag) parts.push("</li>");
      else parts.push(this.pop());
    }
    if (this.open.length === depth) {
      parts.push(`<${tag}>`);
      this.open.push(tag);
    }
    parts.push(`<li>${liHtml}`);
    return parts.join("\n");
  }

  /** Ends every open list. */
  close(): string {
    const parts: string[] = [];
    while (this.open.length) parts.push(this.pop());
    return parts.join("\n");
  }

  private pop(): string {
    return `</li></${this.open.pop()}>`;
  }
}
