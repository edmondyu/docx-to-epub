import type { ReportItem } from "./types.js";

export function pushItem(list: ReportItem[], item: ReportItem): void {
  list.push(item);
}

/** A red item means the book must not be downloaded. */
export function hasRed(list: ReportItem[]): boolean {
  return list.some((item) => item.level === "red");
}
