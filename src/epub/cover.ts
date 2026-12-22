import { escapeHtml } from "../build/runs.js";
import type { CoverImage } from "../types.js";
import { xhtmlOpening } from "./chapter.js";

export const coverHref = (cover: CoverImage): string =>
  `Images/cover.${cover.mediaType === "image/png" ? "png" : "jpg"}`;

/**
 * The cover page, scaled by the SVG viewBox.
 * It has no viewport meta, which EPUB 3.3 tells reading systems to ignore in reflowable documents.
 */
export function coverXhtml(title: string, lang: string, cover: CoverImage): string {
  const { width, height } = cover;
  return `${xhtmlOpening(lang, " class=\"hltr\"")}
<head>
<meta charset="UTF-8"/>
<style type="text/css">
  html, body { margin: 0; padding: 0; width: 100%; height: 100%;}
</style>
<title>${escapeHtml(title)}</title>
</head>
<body epub:type="cover" class="p-cover">
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="0 0 ${width} ${height}">
  <image width="${width}" height="${height}" xlink:href="../${coverHref(cover)}"/>
</svg>
</body>
</html>`;
}
