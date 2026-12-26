import { escapeHtml } from "../text/html.js";
import type { Chapter } from "../types.js";
import { chapterFile, styleLink, xhtmlOpening } from "./chapter.js";
import { NAV_SHEET } from "./css.js";

export interface TocEntry {
  /** The page's file name, with a #fragment for a sub-heading. */
  href: string;
  title: string;
  /** The depth in the table of contents, from 1. */
  depth: number;
}

/**
 * Levels normalised so each entry is at most one deeper than the one before,
 * tracked by a stack of the open source levels, so siblings stay level when a level is skipped.
 */
function clampDepths(entries: { href: string; title: string; level: number }[]): TocEntry[] {
  const open: number[] = [];
  return entries.map(({ href, title, level }) => {
    while (open.length && open.at(-1)! > level) open.pop();
    if (!open.length || open.at(-1)! < level) open.push(level);
    return { href, title, depth: open.length };
  });
}

/** The entries of the table of contents: the chapters on it, and every listed sub-heading. */
export function tocEntries(chapters: Chapter[]): TocEntry[] {
  return clampDepths(
    chapters.flatMap((chapter, index) => {
      const href = chapterFile(index);
      const own = chapter.nav ? [{ href, title: chapter.title, level: chapter.level }] : [];
      return [...own, ...chapter.subnav.map(({ id, title, level }) => ({ href: `${href}#${id}`, title, level }))];
    }),
  );
}

/** The nav document, which is also the visible 目錄 page. */
export function navXhtml(entries: TocEntry[], lang: string, name = "目錄"): string {
  let list = "";
  let depth = 0;
  const indent = (): string => "  ".repeat(depth);
  const closeTo = (target: number): void => {
    while (depth > target) {
      depth -= 1;
      list += `${indent()}</ol>\n`;
      if (depth) list += `${indent()}</li>\n`;
    }
  };
  for (const entry of entries) {
    if (entry.depth > depth) {
      list += `${indent()}<ol>\n`;
      depth = entry.depth;
    } else {
      list += "</li>\n";
      closeTo(entry.depth);
    }
    list += `${indent()}<li><a href="${escapeHtml(entry.href)}">${escapeHtml(entry.title)}</a>`;
  }
  if (depth) list += "</li>\n";
  closeTo(0);

  const title = escapeHtml(lang.toLowerCase().startsWith("zh") ? name : "Table of Contents");
  return `${xhtmlOpening(lang)}
<head>
<meta charset="UTF-8"/>
<title>${title}</title>
${styleLink(NAV_SHEET)}
</head>
<body epub:type="frontmatter">
<nav id="toc" epub:type="toc" role="doc-toc">
  <h1>${title}</h1>
  ${list}
</nav>
</body>
</html>`;
}
