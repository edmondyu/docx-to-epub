import type { ReportItem } from "./types.js";

export function pushItem(list: ReportItem[], item: ReportItem): void {
  list.push(item);
}

/** A red item means the book must not be downloaded. */
export function hasRed(list: ReportItem[]): boolean {
  return list.some((item) => item.level === "red");
}

/**
 * The lists in order, an item dropped when an earlier one has its code at the same paragraph.
 * Items without a paragraph are dropped only when wholly the same, so distinct chapters stay listed.
 */
export function mergeReport(...lists: ReportItem[][]): ReportItem[] {
  const seen = new Set<string>();
  return lists.flat().filter((item) => {
    const key =
      item.paragraph === undefined
        ? JSON.stringify([item.code, item.message, item.chapter, item.detail])
        : JSON.stringify([item.code, item.paragraph]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
