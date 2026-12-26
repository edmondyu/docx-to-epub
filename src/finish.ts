import { processCover, processImages } from "./build/assets.js";
import { chapterFile } from "./epub/chapter.js";
import { houseAppendix, measureColophonColumn } from "./epub/css.js";
import { writeEpub } from "./epub/zip.js";
import { autolink } from "./text/autolink.js";
import { applyHouseTypo, fixEllipsis } from "./text/typo.js";
import type { BookMeta, BuildInput, Chapter, FontClass, ImageProcessor, ImageRef, NavPlace, OutlineEntry, PanguOptions, ReportItem } from "./types.js";
import { validateEpub } from "./validate.js";

export const PANGU: PanguOptions = { dash: "tight", ellipsis: "tight" };

/** The ellipsis rule on every metadata string, as the Python runs it over the OPF. */
export const fixMeta = (meta: BookMeta): BookMeta => ({
  ...meta,
  title: fixEllipsis(meta.title),
  author: fixEllipsis(meta.author),
  publisher: meta.publisher && fixEllipsis(meta.publisher),
  description: meta.description && fixEllipsis(meta.description),
  tags: meta.tags?.map(fixEllipsis),
});

/** The table of contents, as the page shows it. */
export const outlineOf = (chapters: Chapter[]): OutlineEntry[] =>
  chapters.flatMap((chapter, i) => (chapter.nav ? [{ file: chapterFile(i), level: chapter.level, title: chapter.title }] : []));

/**
 * The Python's chapter_xhtml passes, in its order:
 * autolink and house typography on the body, and the ellipsis rule on the titles the head and nav show.
 * 盤古之白 was applied per w:t when the runs were converted.
 */
function textPasses(chapters: Chapter[], links: boolean): ReportItem[] {
  const review: ReportItem[] = [];
  for (const chapter of chapters) {
    const typo = applyHouseTypo(links ? autolink(chapter.html).html : chapter.html);
    chapter.html = typo.xhtml;
    chapter.title = fixEllipsis(chapter.title);
    for (const entry of chapter.subnav) entry.title = fixEllipsis(entry.title);
    for (const snippet of typo.review) {
      review.push({
        level: "yellow",
        code: "check-opening-quote",
        message: "待確認（字首的 ‘ 是撇號還是開引號）",
        chapter: chapter.title,
        detail: snippet,
      });
    }
  }
  return review;
}

/** Turns chapters into an EPUB, whatever they were read from: images, text passes, packaging, then epubcheck. */
export async function packageBook(book: {
  /** As `fixMeta` returns it. */
  meta: BookMeta;
  chapters: Chapter[];
  images: ImageRef[];
  cover: BuildInput["cover"];
  dominantFont: FontClass;
  /** More CSS of the book's own. */
  css?: string;
  autolink: boolean;
  nav?: NavPlace;
  processor: ImageProcessor;
}): Promise<{ epub: Uint8Array; report: ReportItem[] }> {
  const { meta, chapters, processor } = book;
  const images = await processImages(chapters, book.images, processor);
  const cover = await processCover(book.cover, processor);
  // Measured before the text passes, as in the Python, since they could change a label's width.
  const colophonEm = measureColophonColumn(chapters);
  const typo = textPasses(chapters, book.autolink);
  const epub = await writeEpub({
    meta,
    chapters,
    images: images.images,
    cover: cover.cover,
    nav: book.nav,
    houseAppendix: houseAppendix({ dominantFont: book.dominantFont, colophonEm }) + (book.css ?? ""),
  });
  return { epub, report: [...images.report, ...cover.report, ...typo, ...(await validateEpub(epub))] };
}
