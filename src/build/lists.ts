import type { Element } from "@xmldom/xmldom";
import { levelKey, numberText, paraNumbering, type ListLevel } from "../docx/numbering.js";
import type { StyleResolver } from "../docx/styles.js";

/** Numbered, bulleted, or a level whose format is none, which shows no marker. */
export type ListKind = "ol" | "ul" | "none";

export interface ListItemInfo {
  kind: ListKind;
  level: number;
  numId: string;
  /** How its list counts, null when numbering.xml does not define it. */
  def: Pick<ListLevel, "start" | "abstractId" | "isOwn" | "restartedBy"> | null;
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
  // Word counts lists of one w:abstractNum on from each other unless a w:startOverride restarts one.
  /** The last number given at each level of each definition or list that counts apart, and when, as Word counts. */
  private readonly counters = new Map<string, { n: number; at: number }>();
  private items = 0;
  private readonly started = new Set<string>();

  get isEmpty(): boolean {
    return this.open.length === 0;
  }

  /** The number Word is at in a level of a list, the start where it has given none. */
  numberAt(numId: string, level: number, def: ListLevel): number {
    return this.counters.get(`${def.isOwn ? `num ${numId}` : `abstract ${def.abstractId}`}:${level}`)?.n ?? def.start;
  }

  /** The number Word shows for the item, which counts on across other paragraphs and lists. */
  count({ def, level, numId }: ListItemInfo): { n: number; isFirst: boolean } {
    const own = `num ${numId}`;
    const shared = def && !def.isOwn ? `abstract ${def.abstractId}` : own;
    const list = `${own}:${level}`;
    const isFirst = !this.started.has(list);
    this.started.add(list);
    const last = this.counters.get(`${shared}:${level}`);
    // An item of a level above, since the last one here, starts the level over.
    const isRestarted = Array.from({ length: def?.restartedBy ?? level }, (_, above) =>
      this.counters.get(`${shared}:${above}`)?.at ?? 0,
    ).some((at) => last !== undefined && at > last.at);
    const n = last && !isRestarted ? last.n + 1 : (def?.start ?? 1);
    this.items += 1;
    // Under the list's own name too, for its levels that count apart below a shared one.
    for (const key of new Set([shared, own])) this.counters.set(`${key}:${level}`, { n, at: this.items });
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
      (item.kind === "ol" ? n === top.n + 1 && (top.numId === item.numId || isFirst) : top.numId === item.numId);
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

/** The number or bullet Word shows before each numbered paragraph, null where its format is not one we know. */
export function itemLabels(elements: Element[], formats: Map<string, ListLevel>, styles: StyleResolver): Map<Element, string | null> {
  const lists = new ListBuilder();
  const labels = new Map<Element, string | null>();
  for (const p of elements) {
    const item = paraListInfo(p, formats, styles);
    if (!item) continue;
    // One with a bullet or no marker counts too, as it starts the levels below over.
    lists.count(item);
    if (item.kind !== "ol") {
      labels.set(p, item.kind === "ul" ? "•" : "");
      continue;
    }
    let isKnown = true;
    const text = formats.get(levelKey(item.numId, String(item.level)))!.text.replace(/%(\d)/g, (_, digit: string) => {
      const above = formats.get(levelKey(item.numId, String(Number(digit) - 1)));
      const shown = above ? numberText(lists.numberAt(item.numId, Number(digit) - 1, above), above.format) : null;
      if (shown === null) isKnown = false;
      return shown ?? "";
    });
    labels.set(p, isKnown ? text.trim() : null);
  }
  return labels;
}
