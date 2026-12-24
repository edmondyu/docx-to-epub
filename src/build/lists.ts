import type { Element } from "@xmldom/xmldom";
import { levelKey, paraNumbering, type ListLevel } from "../docx/numbering.js";
import type { StyleResolver } from "../docx/styles.js";

/** Numbered, bulleted, or a level whose format is none, which shows no marker. */
export type ListKind = "ol" | "ul" | "none";

export interface ListItemInfo {
  kind: ListKind;
  level: number;
  numId: string;
  /** How its list counts, null when numbering.xml does not define it. */
  def: Pick<ListLevel, "start" | "abstractId" | "restarts"> | null;
}

export function paraListInfo(p: Element, formats: Map<string, ListLevel>, styles: StyleResolver): ListItemInfo | null {
  const numbering = paraNumbering(p, styles);
  if (!numbering) return null;
  const def = formats.get(levelKey(numbering.numId, numbering.ilvl));
  const kind = def?.format === "none" ? "none" : def?.ordered ? "ol" : "ul";
  return { kind, level: Number(numbering.ilvl), numId: numbering.numId, def: def ?? null };
}

const opening = (kind: ListKind, n: number): string => {
  if (kind === "ol") return n === 1 ? "<ol>" : `<ol start="${n}">`;
  return kind === "ul" ? "<ul>" : "<ul class=\"unmarked\">";
};

/**
 * Builds nested lists item by item, returning the markup each step adds.
 * An item stays open so that a deeper one nests inside it.
 */
export class ListBuilder {
  /** The open lists, outermost first, each with the Word level and list it was opened for. */
  private readonly open: (ListItemInfo & { n: number })[] = [];
  /** The last number given at each level of each definition, over the whole document as Word counts. */
  private readonly counters = new Map<string, number[]>();
  private readonly started = new Set<string>();

  get isEmpty(): boolean {
    return this.open.length === 0;
  }

  /** The number Word shows for the item, which counts on across other paragraphs and lists. */
  private count({ def, level, numId }: ListItemInfo): { n: number; isFirst: boolean } {
    const key = def?.abstractId ?? `num ${numId}`;
    const counters = this.counters.get(key) ?? [];
    this.counters.set(key, counters);
    const list = `${numId}:${level}`;
    const isFirst = !this.started.has(list);
    const isFresh = counters[level] === undefined || (def?.restarts === true && isFirst);
    this.started.add(list);
    const n = isFresh ? (def?.start ?? 1) : counters[level]! + 1;
    counters[level] = n;
    // Deeper levels start over under a new item.
    counters.length = level + 1;
    return { n, isFirst };
  }

  /** The item's markup. */
  push(item: ListItemInfo, liHtml: string): string {
    const { n, isFirst } = this.count(item);
    const parts: string[] = [];
    // Lists are matched by Word level, so items of a level that skips another stay siblings,
    // nested one deeper only, as a list directly in a list is not valid.
    while ((this.open.at(-1)?.level ?? -1) > item.level) parts.push(this.pop());
    const top = this.open.at(-1);
    // Google Docs gives every item a list of its own, each starting one higher than the last.
    const follows =
      top?.level === item.level &&
      top.kind === item.kind &&
      (top.numId === item.numId || (item.kind === "ol" && isFirst && n === top.n + 1));
    if (follows) {
      parts.push("</li>");
      top.n = n;
    } else {
      if (top?.level === item.level) parts.push(this.pop());
      parts.push(opening(item.kind, n));
      this.open.push({ ...item, n });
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
    return `</li></${this.open.pop()!.kind === "ol" ? "ol" : "ul"}>`;
  }
}
