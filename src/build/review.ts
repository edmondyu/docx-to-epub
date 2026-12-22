import type { Element } from "@xmldom/xmldom";
import { W, wChild } from "../docx/xml.js";
import type { ReportItem } from "../types.js";
import { runToggle } from "./runs.js";

/**
 * 待確認: editorial calls the build reports but never makes, so the output is unchanged.
 * Kinds as in the reference SKILL.md.
 */
export const REVIEW = {
  listContinued: { code: "list-numbering-continued", label: "列表續號" },
  missedHeading: { code: "possible-missed-heading", label: "疑似漏升小標題" },
  underlinedHeading: { code: "underlined-chapter-heading", label: "章標題帶底線" },
} as const;

export function reviewItem(
  kind: keyof typeof REVIEW,
  text: string,
  where: { chapter?: string; paragraph?: number; detail: string },
): ReportItem {
  const { code, label } = REVIEW[kind];
  // The book's text goes in the detail, as the message is shown wherever the report is.
  return { level: "yellow", code, message: `待確認（${label}）`, ...where, detail: `${text.trim()}｜${where.detail}` };
}

/**
 * Whether every non-blank text run is bold and underlined.
 * Runs in another colour count too, as a red tag splits the line into several runs.
 */
export function wholeParagraphBoldUnderlined(p: Element): boolean {
  const runs = Array.from(p.getElementsByTagNameNS(W, "t"))
    .filter((t) => (t.textContent ?? "").trim())
    .map((t) => wChild(t.parentNode as Element, "rPr"));
  return runs.length > 0 && runs.every((rPr) => runToggle(rPr, "b") && runToggle(rPr, "u"));
}

const stripTags = (html: string): string => html.replace(/<[^>]+>/g, "");

/** The h1 and h2 headings of a chapter whose content carries an underline. */
export function underlinedHeadings(html: string): { tag: string; text: string }[] {
  return Array.from(html.matchAll(/<(h[12])\b[^>]*>(.*?)<\/\1>/gs))
    .filter((m) => m[2]!.includes("<u>"))
    .map((m) => ({ tag: m[1]!, text: stripTags(m[2]!) }));
}
