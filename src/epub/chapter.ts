import { escapeHtml } from "../build/runs.js";
import type { Chapter } from "../types.js";
import { CHAPTER_SHEETS } from "./css.js";

export const chapterFile = (index: number): string => `chapter_${String(index + 1).padStart(3, "0")}.xhtml`;

export const styleLink = (name: string): string =>
  `<link rel="stylesheet" type="text/css" href="../Styles/${name}"/>`;

/** The XML declaration, doctype and root start tag every XHTML page opens with. */
export const xhtmlOpening = (lang: string, attributes = ""): string =>
  "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n" +
  "<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" " +
  `xml:lang="${escapeHtml(lang)}" lang="${escapeHtml(lang)}"${attributes}>`;

/** A page's <title>, the book's when it has none of its own or only the "Introduction" placeholder. */
export const pageTitle = (title: string, bookTitle: string): string =>
  !title || title === "Introduction" ? bookTitle : title;

export function chapterXhtml(chapter: Chapter, lang: string, bookTitle: string): string {
  return `${xhtmlOpening(lang, " class=\"hltr\"")}
<head>
<meta charset="UTF-8"/>
<title>${escapeHtml(pageTitle(chapter.title, bookTitle))}</title>
${CHAPTER_SHEETS.map(styleLink).join("\n")}
</head>
<body class="p-text">
<div class="${chapter.pageClass}">
${chapter.html}
</div>
</body>
</html>`;
}
