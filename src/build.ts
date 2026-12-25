import { analyzePackage } from "./analyze.js";
import { processCover, processImages } from "./build/assets.js";
import { buildChapters } from "./build/chapters.js";
import { checkConservation } from "./conservation/index.js";
import { openDocx } from "./docx/package.js";
import { chapterFile } from "./epub/chapter.js";
import { houseAppendix, measureColophonColumn } from "./epub/css.js";
import { writeEpub } from "./epub/zip.js";
import { mergeReport } from "./report.js";
import { autolink } from "./text/autolink.js";
import { applyHouseTypo, fixEllipsis } from "./text/typo.js";
import type {
  BookMeta,
  BuildInput,
  BuildResult,
  Chapter,
  ConservationResult,
  ImageProcessor,
  OutlineEntry,
  PanguOptions,
  ReportItem,
} from "./types.js";
import { validateEpub } from "./validate.js";

const PANGU: PanguOptions = { dash: "tight", ellipsis: "tight" };
const CONSERVATION_DETAIL_MAX = 10;

/** The ellipsis rule on every metadata string, as the Python runs it over the OPF. */
const fixMeta = (meta: BookMeta): BookMeta => ({
  ...meta,
  title: fixEllipsis(meta.title),
  author: fixEllipsis(meta.author),
  publisher: meta.publisher && fixEllipsis(meta.publisher),
  description: meta.description && fixEllipsis(meta.description),
  tags: meta.tags?.map(fixEllipsis),
});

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

/** Where the text differs, never the paragraphs themselves. */
function conservationItems(result: ConservationResult): ReportItem[] {
  // Each table left out has an item of its own.
  const { ok, ledger, findings } = result.besidesTables ?? result;
  if (ok) return [];
  const lost = findings.filter(({ kind }) => kind === "object-deleted");
  const items: ReportItem[] = lost.length
    ? [
        {
          level: "red",
          code: "content-dropped",
          message: "按選擇刪去的段落內有圖片、物件、公式或註腳，會一併刪去；請改選保留，或在 Word 把它們移到另一段",
          detail: lost.map(({ where }) => where).join("\n"),
        },
      ]
    : [];
  const texts = findings.filter(({ kind }) => kind !== "text-moved" && kind !== "object-deleted");
  if (!ledger.deleted && !ledger.added && !texts.length) return items;
  const listed = texts
    .slice(0, CONSERVATION_DETAIL_MAX)
    .map((finding) => `${finding.kind} ${finding.where}`);
  return [
    ...items,
    {
      level: "red",
      code: "conservation-failed",
      message: "EPUB 與 Word 的文字不一致，請檢查",
      detail: [`刪 ${ledger.deleted} 字，增 ${ledger.added} 字`, ...listed].join("\n"),
    },
  ];
}

const outlineOf = (chapters: Chapter[]): OutlineEntry[] =>
  chapters.flatMap((chapter, i) =>
    chapter.nav ? [{ file: chapterFile(i), level: chapter.level, title: chapter.title }] : [],
  );

/** analyze, chapters, images, text passes, packaging, then epubcheck and conservation on the result. */
export async function buildWith(input: BuildInput, processor: ImageProcessor): Promise<BuildResult> {
  const docx = input.docx instanceof Uint8Array ? input.docx : new Uint8Array(input.docx);
  const options = input.options ?? {};
  const splitLevel = options.splitLevel ?? 1;
  const meta = fixMeta(input.meta);

  // One parse for both: analyze leaves the package through unwrapSdt and stripHidden, which the builder repeats harmlessly.
  const pkg = await openDocx(docx);
  const analysis = analyzePackage(pkg, input.structure);
  const built = buildChapters(pkg, {
    bookTitle: meta.title,
    splitLevel,
    navLevel: Math.max(options.navLevel ?? splitLevel, splitLevel) as 1 | 2 | 3 | 4,
    structure: input.structure,
    altCaptions: options.altCaptions,
    sceneBreaks: options.sceneBreaks,
    captions: options.captions,
    stripTitleMarks: options.stripTitleMarks,
    dropContentsPages: options.dropContentsPages,
    dropTabName: options.dropTabName,
    typedNotes: options.typedNotes,
    tables: input.tables,
    tablesAsRows: options.tablesAsRows,
    pageBreaks: options.pageBreaks,
    notCaptions: options.notCaptions,
    pangu: options.pangu === false ? undefined : { ...PANGU, ...(options.pangu === true ? {} : options.pangu) },
  });
  const { chapters } = built;
  const images = await processImages(chapters, built.images, processor);
  const cover = await processCover(input.cover, processor);
  // Measured before the text passes, as in the Python, since they could change a label's width.
  const colophonEm = measureColophonColumn(chapters);
  const typo = textPasses(chapters, options.autolink !== false);

  const epub = await writeEpub({
    meta,
    chapters,
    images: images.images,
    cover: cover.cover,
    houseAppendix: houseAppendix({ dominantFont: built.dominantFont, colophonEm }),
  });
  const conservation = await checkConservation(docx, epub, {
    strippedTitles: options.stripTitleMarks ? built.markedTitles : [],
    droppedPages: [
      ...(options.dropTabName && built.tabName !== null ? [{ lines: [built.tabName] }] : []),
      ...(options.dropContentsPages ? built.contentsPages : []),
    ],
    movedNotes: built.typedNotes.filter(({ paragraph, problems }) => !problems.length && options.typedNotes?.includes(paragraph)),
    tables: built.shownTables,
    missingTables: built.missingTables,
  });
  const report = mergeReport(
    // The builder says of each table what became of it.
    analysis.report.filter(({ code }) => code !== "table-present"),
    built.review,
    images.report,
    cover.report,
    typo,
    await validateEpub(epub),
    conservationItems(conservation),
  );
  const { blankLines, possibleCaptions, contentsPages, tabName, pageBreaks, typedNotes, tables, markedTitles } = built;
  return { epub, report, conservation, outline: outlineOf(chapters), blankLines, possibleCaptions, contentsPages, tabName, pageBreaks, typedNotes, tables, markedTitles };
}
