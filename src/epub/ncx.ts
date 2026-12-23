import { escapeHtml } from "../text/html.js";
import type { TocEntry } from "./nav.js";

/** The EPUB 2 table of contents, mirroring the nav. */
export function tocNcx(title: string, entries: TocEntry[], identifier: string): string {
  let points = "";
  let open = 0;
  const closeTo = (target: number): void => {
    for (; open > target; open -= 1) points += "</navPoint>\n";
  };
  entries.forEach((entry, i) => {
    closeTo(entry.depth - 1);
    points +=
      `<navPoint id="navPoint-${i + 1}" playOrder="${i + 1}">\n` +
      `<navLabel><text>${escapeHtml(entry.title)}</text></navLabel>\n` +
      `<content src="../Text/${escapeHtml(entry.href)}"/>\n`;
    open += 1;
  });
  closeTo(0);

  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeHtml(identifier)}"/>
    <meta name="dtb:depth" content="${Math.max(1, ...entries.map((entry) => entry.depth))}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>${escapeHtml(title)}</text>
  </docTitle>
  <navMap>
${points}  </navMap>
</ncx>`;
}
