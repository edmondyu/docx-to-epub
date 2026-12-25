import type { ReportItem } from "./types.js";

/** A red item means the book must not be downloaded. */
export function hasRed(list: ReportItem[]): boolean {
  return list.some((item) => item.level === "red");
}

/** The lines of a detail, those past `max` only counted. */
export const listLines = (lines: string[], max: number, unit = "處"): string =>
  [...lines.slice(0, max), ...(lines.length > max ? [`另有 ${lines.length - max} ${unit}`] : [])].join("\n");

/** A chapter's name before what stands in it, which needs no 〈〉 around its own. */
export const chapterMark = (title: string): string => (!title || /[〈〉]/.test(title) ? title : `〈${title}〉`);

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
