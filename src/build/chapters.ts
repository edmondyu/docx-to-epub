import type { Element } from "@xmldom/xmldom";
import { bodyParagraphs, outerTables, prepareParts, startsFile } from "../docx/body.js";
import { hasBreak, hasInnerBreak, picturesBeforeBreak, sectionEnds, type BreakPlace } from "../docx/breaks.js";
import { isLeftTitle } from "../docx/contents.js";
import { frameOf, type Frame } from "../docx/frames.js";
import { isTabName } from "../docx/tab-names.js";
import { levelKey, listFormats, type ListLevel } from "../docx/numbering.js";
import { StyleResolver, styleHeadingKind, type HeadingKind } from "../docx/styles.js";
import { titleChapters } from "../docx/title-chapters.js";
import { A, VML, W, ancestor, contentElements, isLineBreak, isNs, isPageBreak, isW, paraStyleId, wAttr } from "../docx/xml.js";
import { chapterFile } from "../epub/chapter.js";
import { panguSpace } from "../text/pangu.js";
import { numberedLineBreaks } from "../text/numbered-lines.js";
import { SCENE_BREAK, isOrnament, isSceneBreak } from "../text/separators.js";
import { chapterMark, listLines } from "../report.js";
import { contentsItems, findContentsPages } from "./contents-page.js";
import { frontPageItems, isPageBreakMark, pageBreakAt, pageBreakItems, placePageBreaks, trimPageBreaks } from "./page-breaks.js";
import { dropStart, isPlain, letters, placeReferences } from "./note-text.js";
import { findTypedNotes, typedNotesItems } from "./typed-notes.js";
import { markedTitles, stripTitleMarks, withoutTitleMarks } from "../text/title-marks.js";
import { escapeHtml } from "../text/html.js";
import type {
  ChaptersResult,
  DocxPackage,
  LinkIssue,
  Marker,
  PanguOptions,
  ReportItem,
  RunContext,
  PageBreak,
  PageBreakMode,
  StructureLabel,
  TypedNotes,
  TableInfo,
  PossibleCaption,
} from "../types.js";
import { BlockWrapper, boxOf, paraAlign, paragraphHtml, shadingBox } from "./blocks.js";
import { captionAlts, hasCaptionStyle, writtenAlt } from "./alt-captions.js";
import { droppedBlankLines, unusualBlankLines, type Spacing } from "./blank-lines.js";
import { isAltCaption, altCaptionHtml, groupFigures, isPicture, isTitleAbove, maybeCaption } from "./figures.js";
import { Footnotes, noteParagraphs, loadFootnotes, type NoteUse } from "./footnotes.js";
import { ImageStore, imageHtml, withId, paragraphImages, pictureRelId, tableHtml, type ParagraphImage } from "./images.js";
import { collectLinks, pictureLinks } from "./links.js";
import { Bookmarks } from "./bookmarks.js";
import { ListBuilder, itemLabels, paraListInfo, type ListItemInfo } from "./lists.js";
import { BLOCK_CLASS, guideClasses, parseMarker } from "./markers.js";
import { CAPTION, classifyPages, hideDividerHeadings, hideLastHeading, type Page } from "./pages.js";
import { cutAtBreaks, pictureText, type PicturePlace } from "./picture-text.js";
import { reviewItem, underlinedHeadings, wholeParagraphBoldUnderlined } from "./review.js";
import { dominantFontClass, paragraphText, runsHtml } from "./runs.js";
import { structureLabels } from "./structure.js";
import type { CapturedTable, TableCapture } from "../tables/capture.js";
import { tableItems, type TableUse } from "../tables/report.js";
import { countPictureCells } from "../tables/word.js";
import { columnCount, isShaded, planRows, rowCount, rowsHtml, type RowsPlan } from "../tables/rows.js";

export interface ChaptersOptions {
  bookTitle: string;
  splitLevel: 1 | 2;
  navLevel: 1 | 2 | 3 | 4;
  structure?: StructureLabel[];
  /** 盤古之白 in the text and titles; none when not given. */
  pangu?: PanguOptions;
  /** Whether pictures' alt texts show as captions; reported when not given. */
  altCaptions?: boolean;
  /** The paragraphs whose blank lines before them become a scene break; reported when not given. */
  sceneBreaks?: number[];
  /** The lines right after a picture that are its caption; reported when not given. */
  captions?: number[];
  /** Whether chapter titles lose the 《》 or 〈〉 around them; reported when not given. */
  stripTitleMarks?: boolean;
  /** Whether the manuscript's own list of contents is left out. */
  dropContentsPages?: boolean;
  /** Whether the name of a Google Docs tab above the text is left out; reported when not given. */
  dropTabName?: boolean;
  pageBreaks?: PageBreakMode;
  /** The captions taken from picture paragraphs that are plain text after all. */
  notCaptions?: number[];
  /** The typed notes made footnotes; reported when not given. */
  typedNotes?: number[];
  tables?: TableCapture;
  tablesAsRows?: number[];
}

/** A scene break in place of blank lines, marked so the conservation check knows it is not from the text. */
const ADDED_BREAK = `<p class="star" data-source="break">${SCENE_BREAK}</p>`;

const REVIEW_TEXT_MAX_CHARS = 40;

// A heading broken with a soft line break must not reach the table of contents as a stray space.
const titleText = (text: string): string => text.replace(/\s*\n\s*/g, "");

export function hasPageBreak(p: Element): boolean {
  for (const element of contentElements(p)) {
    if (isPageBreak(element)) return true;
  }
  return false;
}

/** The start of a paragraph, to find it by. */
const excerpt = (text: string): string => {
  const chars = Array.from(text);
  return chars.length > REVIEW_TEXT_MAX_CHARS ? `${chars.slice(0, REVIEW_TEXT_MAX_CHARS).join("")}⋯⋯` : text;
};

const headingHtml = (tag: string, inner: string, cls: string | null, id?: string): string =>
  `<${tag}${id ? ` id="${id}"` : ""}${cls ? ` class="${cls}"` : ""}>${inner}</${tag}>`;

interface Place {
  place: "標題" | "正文" | "註腳";
  /** Where it is, as an author would look it up; none for a footnote. */
  at?: string;
}

interface ColourUse extends Place {
  colour: string;
}

const LINKS_MAX = 20;

/** One yellow item for the links left out, and one for those whose words are another address. */
function linkItems(issues: (LinkIssue & Place)[]): ReportItem[] {
  const messages = {
    dropped: ["link-dropped", "這些連結不會輸出，只保留文字；需要的話，請在 Word 寫出網址"],
    differs: ["link-target-differs", "連結顯示的網址和實際網址不同，現按實際網址輸出，請確認"],
  } as const;
  return (["dropped", "differs"] as const).flatMap((kind) => {
    const found = issues.filter((issue) => issue.kind === kind);
    if (!found.length) return [];
    const lines = found.map(({ place, shown, target }) => `${place}：${shown} → ${target || "沒有網址"}`);
    const [code, message] = messages[kind];
    return [{ level: "yellow" as const, code, message, detail: listLines(lines, LINKS_MAX) }];
  });
}

const ALT_EXAMPLES = 3;
const COLOUR_PLACES_MAX = 3;
/** How much of a paragraph tells the author which one it is. */
const PLACE_CHARS = 15;

/** One line per colour, naming the first few headings and body paragraphs that use it. */
function colourDetail(uses: ColourUse[]): string {
  return [...new Set(uses.map((use) => use.colour))]
    .map((colour) => {
      const places = (["標題", "正文", "註腳"] as const).flatMap((place) => {
        const found = uses.filter((use) => use.colour === colour && use.place === place);
        if (!found.length) return [];
        const named = found.flatMap(({ at }) => (at ? [at] : [])).slice(0, COLOUR_PLACES_MAX);
        if (!named.length) return [place];
        const more = found.length > named.length ? `等 ${found.length} 處` : "";
        return [`${place}：${named.join("、")}${more}`];
      });
      return `${colour}（${places.join("；")}）`;
    })
    .join("\n");
}

/** Splits the body into chapters at its headings, with footnotes, images and the review list. */
export function buildChapters(pkg: DocxPackage, opts: ChaptersOptions): ChaptersResult {
  const styles = new StyleResolver(pkg.styles);
  const { body, noteRoot } = prepareParts(pkg, styles);

  const elements = bodyParagraphs(body);
  const inTable = elements.map((p) => ancestor(p, "tbl") !== null);
  const review: ReportItem[] = [];
  const ctx: RunContext = {
    styles,
    dominantFont: dominantFontClass(elements.filter((_, i) => !inTable[i])),
    footnotes: { ref: () => "" },
    colours: new Set(),
    links: new Map(),
    linkIssues: [],
    droppedClasses: new Set(),
    pangu: opts.pangu,
  };
  for (const p of elements) collectLinks(p, pkg.rels, ctx.links);
  for (const p of noteRoot ? Array.from(noteRoot.getElementsByTagNameNS(W, "p")) : []) collectLinks(p, pkg.footnoteRels, ctx.links);
  const bookmarks = new Bookmarks(body, elements, noteRoot, ctx.links.values());
  ctx.bookmarks = bookmarks;
  const footnotes = new Footnotes(loadFootnotes(noteRoot, ctx));
  ctx.footnotes = footnotes;
  const alts = captionAlts(elements, inTable, pkg, styles);
  const builder = new ChapterBuilder(pkg, opts, ctx, footnotes, review, new Set(opts.altCaptions ? alts : []));
  const labels = structureLabels(opts.structure ?? [], elements, inTable, pkg, review);
  for (const index of titleChapters(elements, styles, paragraphText).chapters) if (!labels.has(index)) labels.set(index, "h1");

  const colourUses: ColourUse[] = [...ctx.colours].map((colour) => ({ colour, place: "註腳" }));
  const linkIssues = ctx.linkIssues.splice(0).map((issue): LinkIssue & Place => ({ ...issue, place: "註腳" }));
  const spacings: Spacing[] = [];
  const sceneBreaks = new Set(opts.sceneBreaks);
  let chapter = 0;
  let blanks: number | null = null;
  builder.endsSection = sectionEnds(body);
  const tables = readTableUses(body, elements, inTable, styles, builder.labelsOf(elements), opts);
  const tableAt = new Map(tables.map((table) => [table.info.paragraph, table]));
  const flows = elements.map((p, index) => (inTable[index] ? "other" : builder.flowOf(p, labels.get(index))));
  const missedContents: number[] = [];
  const typedContents = findContentsPages(
    elements.map((p, i) => {
      const text = paragraphText(p).trim();
      return {
        text,
        isHeading: !inTable[i] && text !== "" && builder.isHeading(p, labels.get(i)),
        isOther: inTable[i]! || paragraphImages(p, pkg).length > 0 || hasNoteReference(p) || parseMarker(text).marker !== null,
        isLinked: (): boolean => Array.from(contentElements(p)).some((element) => bookmarks.has(ctx.links.get(element))),
      };
    }),
    missedContents,
  );
  const leftTitles = elements.flatMap((p, i) => (isLeftTitle(p) && !builder.isHeading(p, labels.get(i)) ? [i] : []));
  const contentsPages = [
    ...typedContents,
    ...leftTitles.map((i) => ({ paragraphs: [i], lines: [paragraphText(elements[i]!).trim()], strays: [], isPartial: false, isTitleOnly: true, hasLinks: false })),
  ].sort((a, b) => a.paragraphs[0]! - b.paragraphs[0]!);
  const dropped = new Set(opts.dropContentsPages ? contentsPages.flatMap(({ paragraphs }) => paragraphs) : []);
  const opening = elements.findIndex((p) => paragraphText(p).trim());
  // The names above files that mergeDocx joined were asked about there.
  const hasTabName = opening >= 0 && !elements.slice(0, opening + 1).some(startsFile) && isTabName(elements[opening]!, styles);
  const tabName = hasTabName ? paragraphText(elements[opening]!).trim() : null;
  if (hasTabName && opts.dropTabName) dropped.add(opening);
  if (tabName !== null && opts.dropTabName !== false) review.push(tabNameItem(tabName, opening, opts.dropTabName));
  review.push(...contentsItems(contentsPages, opts.dropContentsPages, missedContents));
  for (const index of dropped) flows[index] = "other";
  builder.leftTitles = new Set(leftTitles);
  builder.isBeforeChapters = flows.includes("chapter");
  const typedNotes = builder.typedNotes(elements, inTable, flows, labels, dropped);
  const moved = typedNotes.filter(({ paragraph, problems }) => !problems.length && opts.typedNotes?.includes(paragraph));
  for (const one of moved) {
    const ids = builder.makeFootnotes(one, elements);
    for (const index of ids) {
      dropped.add(index);
      flows[index] = "other";
    }
  }
  review.push(...typedNotesItems(typedNotes, opts.typedNotes));
  const marked = markedTitles(elements.flatMap((p, i) => (flows[i] === "chapter" ? [titleText(paragraphText(p).trim())] : [])));
  builder.stripsMarks = opts.stripTitleMarks === true && marked.length > 0;
  // A frame that holds a chapter's title lays the page out, so it is no box.
  const layouts = new Set(elements.flatMap((p, i) => (flows[i] === "chapter" ? [frameOf(p)?.id] : [])));
  const frames = elements.map(frameOf).map((frame) => (frame && !layouts.has(frame.id) ? frame : null));
  const long = longFrames(elements, frames);
  review.push(...wholeChapterFrames(elements, flows, frames));
  elements.forEach((p, index) => {
    ctx.colours.clear();
    const flow = flows[index]!;
    // The space around a frame is no break within the text.
    if (frames[index]?.id !== frames[index - 1]?.id) blanks = null;
    if (flow === "blank") blanks = blanks === null ? null : blanks + 1;
    if (flow === "chapter") chapter += 1;
    if (inTable[index]) {
      const table = tableAt.get(index);
      if (table) builder.table(table, frames[index]!, long);
    }
    else if (dropped.has(index)) builder.leaveOut(p, index);
    else {
      builder.breakNext = flow === "body" && !!blanks && sceneBreaks.has(index);
      builder.paragraph(p, index, labels.get(index), frames[index]!, long);
      if (flow === "body" && blanks !== null) {
        const { at = "" } = builder.placeOf(p, index, labels.get(index));
        spacings.push({ paragraph: index, blanks, at, chapter });
      }
    }
    if (!dropped.has(index)) {
      for (const { bookmark, target } of inTable[index] ? [] : pictureLinks(p, ctx.links)) {
        if (bookmark !== undefined) bookmarks.leaveOut("圖片", builder.chapterName() ?? "");
        else ctx.linkIssues.push({ kind: "dropped", shown: "圖片", target });
      }
      for (const issue of ctx.linkIssues.splice(0)) {
        linkIssues.push({ ...issue, place: builder.placeOf(p, index, labels.get(index)).place });
      }
      for (const colour of ctx.colours) {
        colourUses.push({ colour, ...builder.placeOf(p, index, labels.get(index)) });
      }
    }
    bookmarks.pass(p);
    if (flow !== "blank") blanks = flow === "body" ? 0 : null;
  });
  const pages = builder.finish();

  let hasSections = false;
  if (!pages.some((page) => page.nav)) {
    Object.assign(pages[0]!, { title: opts.bookTitle, untitled: false, nav: true, isFrontMatter: false });
    hasSections = pages.some((page) => page.parts.some((part) => /^<h2\b/.test(part)));
    review.push(
      hasSections
        ? {
            level: "yellow",
            code: "only-second-level-headings",
            message: "Word 內只有「標題 2」，沒有「標題 1」，所以全書只有一章；可選「H1＋H2」分章",
          }
        : {
            level: "yellow",
            code: "no-headings",
            message: "Word 內沒有章節標題，全書只有一章，可用 AI 判斷章節",
          },
    );
  }
  if (!builder.explicitHide) hideDividerHeadings(pages);
  classifyPages(pages, opts.bookTitle);
  groupFigures(pages);
  const pageBreaks = [...pages.flatMap((page) => placePageBreaks(page, opts.pageBreaks ?? "keep", ADDED_BREAK)), ...builder.innerBreaks]
    .sort((a, b) => a.paragraph - b.paragraph);
  bookmarks.resolve(pages);
  // Where only sections have titles, the front matter ends where the first of them starts a page.
  const firstSection = hasSections ? pages.findIndex(({ parts }) => parts.some((part) => /^<h2\b/.test(part))) : pages.length;
  const isOpening = /^<h2\b/.test(pages[firstSection]?.parts[0] ?? "");
  review.push(...frontPageItems(pages.slice(0, isOpening ? firstSection : firstSection + 1)), ...pageBreakItems(pageBreaks, opts.pageBreaks));

  for (const page of pages) {
    for (const { tag, text } of underlinedHeadings(page.parts.join("\n"))) {
      review.push(reviewItem("underlinedHeading", text, { chapter: page.title, detail: `<${tag}> 內有 <u>` }));
    }
  }
  if (builder.missingAlts) {
    review.push({
      level: "yellow",
      code: "alt-text-missing",
      message: `有 ${builder.missingAlts} 張圖片沒有替代文字，視障讀者會不知道圖片內容；可在 Word 的圖片「替代文字」補寫`,
    });
  }
  if (alts.length && opts.altCaptions === undefined) {
    review.push({
      level: "yellow",
      code: "alt-text-not-shown",
      message: `有 ${alts.length} 張圖片的替代文字沒有顯示；如果是圖說，可選擇顯示`,
      detail: alts.slice(0, ALT_EXAMPLES).join("\n"),
    });
  }
  const listed: [string, string, { paragraph: number; text: string }[]][] = [
    ["possible-caption", "緊接圖片的短段可能是圖說；如是，請選擇設為圖說，或在 Word 套用「圖說」樣式", opts.captions ? [] : builder.possibleCaptions.filter(({ isTaken }) => !isTaken)],
    ["caption-in-picture-paragraph", "與圖片同段的文字已當作圖說；如是正文，請取消，或在 Word 另起一段", opts.notCaptions ? [] : builder.possibleCaptions.filter(({ isTaken }) => isTaken)],
    ["picture-among-text", "圖片與文字同段，請核對圖片的位置；圖片最好在 Word 獨立成段", builder.unsurePictures],
    ["possible-scene-break", "單獨成段的數字、破折號或底線，可能是小節編號、場景分隔或填寫的空位，已照原樣輸出，請確認", builder.possibleBreaks],
    ["numbered-lines-split", "以換行分開的編號，已逐行分段，號碼照原樣保留；如想要編號清單，請在 Word 套用編號", builder.numberedLines],
    ["picture-before-title", "章名之前的圖片已放在該章開頭；如屬於上一章，請在 Word 於圖片之後加分頁", builder.movedPictures],
    ["small-picture-moved", "句中的小圖已移到段落之後，句子可能缺字，請在 Word 改用文字或符號", builder.movedSigns],
  ];
  for (const [code, message, found] of listed) {
    if (!found.length) continue;
    review.push({ level: "yellow", code, message, paragraph: found[0]!.paragraph, detail: found.map(({ text }) => text).join("\n") });
  }
  if (marked.length && opts.stripTitleMarks === undefined) {
    review.push({
      level: "yellow",
      code: "titles-in-marks",
      message: `有 ${marked.length} 個章名整個放在書名號內；如不是作品名稱，可選擇除去書名號`,
      detail: marked.join("\n"),
    });
  }
  review.push(...tableItems(tables, opts.tables));
  const blankLines = unusualBlankLines(chapter ? spacings.filter((spacing) => spacing.chapter) : spacings);
  if (!opts.sceneBreaks) review.push(...droppedBlankLines(blankLines));
  review.push(...linkItems(linkIssues), ...bookmarks.report);
  if (colourUses.length) {
    review.push({
      level: "yellow",
      code: "inline-colour-dropped",
      message: "Word 內的文字顏色不會輸出，請確認",
      detail: colourDetail(colourUses),
    });
  }
  if (ctx.droppedClasses.size) {
    review.push({
      level: "yellow",
      code: "guide-class-dropped",
      message: "[u:] 或 [gap:] 標記內有製作指引沒有的 class，已略去",
      detail: [...ctx.droppedClasses].join(", "),
    });
  }

  return {
    chapters: pages.map(({ untitled: _untitled, parts, ...page }) => ({ ...page, html: parts.join("\n") })),
    footnoteCount: footnotes.count,
    images: builder.images.images,
    review,
    dominantFont: ctx.dominantFont,
    blankLines,
    possibleCaptions: builder.possibleCaptions,
    contentsPages,
    tabName,
    pageBreaks,
    typedNotes,
    tables: tables.map(({ info }) => info),
    shownTables: tables.flatMap(({ info, paragraphs, names, captured, pictureCells }) => (info.shownAs ? [{ number: info.number, paragraphs, shownAs: info.shownAs, names, repeatedLines: captured?.pictures.map((picture) => picture.repeatedLines) ?? [], pictureCells }] : [])),
    missingTables: tables.flatMap(({ info, paragraphs }) => (info.shownAs ? [] : [paragraphs])),
    markedTitles: marked,
  };
}

/** A table, with what it takes to set it. */
interface Table extends TableUse {
  /** Its paragraphs, and the `ParaInfo.index` of each. */
  elements: Element[];
  paragraphs: number[];
  plan: RowsPlan | null;
  names: number[][];
  pictureCells: number;
}

const OPENING_CHARS = 20;

function readTableUses(
  body: Element,
  elements: Element[],
  inTable: boolean[],
  styles: StyleResolver,
  labels: () => Map<Element, string | null>,
  opts: ChaptersOptions,
): Table[] {
  return outerTables(body).flatMap((table, i) => {
    const own = new Set(Array.from(table.getElementsByTagNameNS(W, "p")));
    const paragraphs = elements.flatMap((p, index) => (inTable[index] && own.has(p) ? [index] : []));
    if (!paragraphs.length) return [];
    const plan = planRows(table, styles, labels());
    const rows = typeof plan === "string" ? null : plan;
    const sameTable = ({ paragraphs: found }: CapturedTable): boolean => found.length === paragraphs.length && found[0] === paragraphs[0];
    const captured = opts.tables?.tables.find(sameTable);
    const info: TableInfo = {
      number: i + 1,
      paragraph: paragraphs[0]!,
      opening: Array.from(paragraphs.map((index) => paragraphText(elements[index]!)).join(" ").replace(/\s+/g, " ").trim()).slice(0, OPENING_CHARS).join(""),
      rows: rowCount(table),
      columns: columnCount(table),
      rowsProblem: typeof plan === "string" ? plan : null,
      isShaded: isShaded(table),
      shownAs: rows && opts.tablesAsRows?.includes(paragraphs[0]!) ? "rows" : captured?.pictures.length ? "pictures" : null,
    };
    const header = rows?.columns === 3 && info.shownAs === "rows" ? rows.header : [];
    const all = paragraphs.map((index) => elements[index]!);
    return [{ info, captured, hasNotes: all.some(hasNoteReference), elements: all, paragraphs, plan: rows, names: header.map((cell) => cell.map(({ p }) => elements.indexOf(p))), pictureCells: countPictureCells(table, styles) }];
  });
}

const tabNameItem = (name: string, paragraph: number, isDropped: boolean | undefined): ReportItem =>
  isDropped
    ? { level: "green", code: "tab-name-dropped", message: "已按選擇刪去全文第一行的 Google 文件分頁名稱", detail: name }
    : { level: "yellow", code: "tab-name-kept", message: "全文第一行似是 Google 文件的分頁名稱，現時當作標題；可選擇刪去", paragraph, detail: name };

const hasNoteReference = (p: Element): boolean =>
  [...contentElements(p)].some((element) => isW(element, "footnoteReference"));

/** A phone shows about this many characters on a line of a box, and a box of more lines than this fills half a page. */
const BOX_LINE_CHARS = 18;
const SHORT_BOX_LINES = 11;

/**
 * The frames that may run over a page: those of more than about 200 characters, or as many short lines, or with a picture.
 * Kept whole, such a box would leave most of the page before it empty.
 */
function longFrames(elements: Element[], frames: (Frame | null)[]): Set<string> {
  const lines = new Map<string, number>();
  elements.forEach((p, index) => {
    const frame = frames[index];
    if (!frame) return;
    const hasPicture = [...contentElements(p)].some((element) => isNs(element, A, "blip") || isNs(element, VML, "imagedata"));
    const breaks = [...contentElements(p)].filter(isLineBreak).length;
    const own = hasPicture ? Infinity : Math.max(breaks + 1, Math.ceil(paragraphText(p).trim().length / BOX_LINE_CHARS) + breaks / 2);
    lines.set(frame.id, (lines.get(frame.id) ?? 0) + own);
  });
  return new Set([...lines].filter(([, count]) => count > SHORT_BOX_LINES).map(([id]) => id));
}

/** Reports frames that hold most of a chapter, which may only lay the page out. */
function wholeChapterFrames(elements: Element[], flows: string[], frames: (Frame | null)[]): ReportItem[] {
  const items: ReportItem[] = [];
  let chars = 0;
  let framed = new Map<string, { chars: number; first: number }>();
  const endChapter = (): void => {
    for (const { chars: own, first } of framed.values()) {
      if (own * 2 <= chars) continue;
      items.push({
        level: "yellow",
        code: "frame-holds-chapter",
        message: "單格表格會輸出成引文框，但這個框佔全章大部分；如只作版面用途，請在 Word 取消表格",
        paragraph: first,
      });
    }
    chars = 0;
    framed = new Map();
  };
  elements.forEach((p, index) => {
    if (flows[index] === "chapter") {
      endChapter();
      return;
    }
    const length = paragraphText(p).trim().length;
    chars += length;
    const frame = frames[index];
    if (!frame) return;
    const own = framed.get(frame.id) ?? { chars: 0, first: index };
    own.chars += length;
    framed.set(frame.id, own);
  });
  endChapter();
  return items;
}

/** Markup waiting to see whether a chapter heading comes next. */
interface Pending {
  html: string;
  /** The notes it refers to, listed in whichever chapter receives it. */
  notes: NoteUse[];
  /** A picture among text, with that text, which stays in its own chapter. */
  stays: boolean;
}

class ChapterBuilder {
  readonly images = new ImageStore();
  explicitHide = false;
  private readonly pages: Page[] = [];
  private cur: Page | null = null;
  private readonly lists = new ListBuilder();
  private readonly wrapper = new BlockWrapper(this.lists);
  /** Pictures and kicker lines that ride onto the page of a chapter heading coming next. */
  private pending: Pending[] = [];
  /** [keepimg] pictures, which stay on the current page. */
  private pendingKeep: string[] = [];
  private keepNext = false;
  /** The frame whose box is open. */
  private frame: string | null = null;
  private kickNext = false;
  /** Whether the first Heading 1 is still to come. */
  private frontMatter = true;
  /** Whether the first chapter, at whatever level the book is split, is still to come. */
  isBeforeChapters = false;
  /** The titles of contents that are gone, which no longer open a page. */
  leftTitles = new Set<number>();
  /** The paragraphs with a new page after them, as their section ends there. */
  endsSection = new Set<Element>();
  private nextAnchor = 1;
  private readonly missed = new Map<string, { item: ReportItem; count: number }>();
  /** Plain short lines right after a picture, which only the author can tell from body text. */
  readonly possibleCaptions: PossibleCaption[] = [];
  /** Other text sharing a picture's paragraph, where Word may show the picture elsewhere. */
  readonly unsurePictures: { paragraph: number; text: string }[] = [];
  /** How many pictures are output without an alt text. */
  missingAlts = 0;
  /** Sentences that a small picture was moved out of. */
  readonly movedSigns: { paragraph: number; text: string }[] = [];
  /** The page breaks in the middle of a paragraph. */
  readonly innerBreaks: PageBreak[] = [];
  /** Chapters that took the pictures right above their titles. */
  readonly movedPictures: { paragraph: number; text: string }[] = [];
  /** Paragraphs whose numbered lines were set as paragraphs. */
  readonly numberedLines: { paragraph: number; text: string }[] = [];
  /** Lines of only a number, a 破折號 or an underline. */
  readonly possibleBreaks: { paragraph: number; text: string }[] = [];
  /** Whether blank lines before the next paragraph become a scene break. */
  breakNext = false;
  /** Whether chapter titles lose the 《》 or 〈〉 around them. */
  stripsMarks = false;
  private readonly formats: Map<string, ListLevel>;

  constructor(
    private readonly pkg: DocxPackage,
    private readonly opts: ChaptersOptions,
    private readonly ctx: RunContext,
    private readonly footnotes: Footnotes,
    private readonly review: ReportItem[],
    /** Alt texts to show under their pictures. */
    private readonly shownAlts: Set<string>,
  ) {
    this.formats = listFormats(pkg.numbering);
  }

  /** Reads the numbers of the paragraphs, once for all tables and only when there is one. */
  labelsOf(elements: Element[]): () => Map<Element, string | null> {
    let labels: Map<Element, string | null> | undefined;
    return () => (labels ??= itemLabels(elements, this.formats, this.ctx.styles));
  }

  /** Sets a table in its place, as pictures or as lines of text; one that is neither is reported red. */
  table({ info, captured, elements, plan }: Table, frame: Frame | null, longFrames: Set<string>): void {
    this.closeLists();
    // Word counts the table's own items too, so a list goes on after it from where it is.
    for (const p of elements) {
      const item = paraListInfo(p, this.formats, this.ctx.styles);
      if (item) this.lists.count(item);
    }
    if (!info.shownAs) return;
    this.enterFrame(frame, frame, longFrames);
    this.flushPending();
    if (this.frame === null) this.push(this.wrapper.enter("", null));
    if (info.shownAs === "rows") {
      this.push(rowsHtml(plan!, info.number, (p) => runsHtml(p, this.ctx)));
      return;
    }
    const pictures = captured!.pictures.map(({ data, mediaType, alt }) => tableHtml(this.images.addTable(data, mediaType, alt, info.paragraph), info.number));
    for (const picture of withId(pictures, this.ctx.bookmarks!.idOf(...elements))) this.push(picture);
    // The numbers in the picture are no links, so the notes are listed after it.
    this.push(elements.map((p) => this.noteRefs(p)).filter(Boolean).join("").replaceAll("</p><p>", ""));
  }

  /** Sets a paragraph, with the new pages Word starts around it. */
  paragraph(p: Element, index: number, label: StructureLabel["role"] | undefined, frame: Frame | null, longFrames: Set<string>): void {
    const isFront = this.frontMatter;
    const before = this.ctx.styles.pageBreakBefore(p) || this.hasBreak(p, "before");
    const after = this.endsSection.has(p) || this.hasBreak(p, "after");
    if (this.leftTitles.has(index)) this.rejoin();
    else if (before) this.markBreak(index);
    this.setParagraph(p, index, label, frame, longFrames);
    if (isFront && this.frontMatter) {
      // A picture alone on its page goes on to the first chapter.
      if (after && (this.cur || !this.pending.length)) this.endPage();
    } else if (after) this.markBreak(index);
    if (paragraphText(p).trim() && hasInnerBreak(p, (element) => pictureRelId(element) !== null)) {
      this.innerBreaks.push({ paragraph: index, chapter: this.chapterName() ?? "", text: excerpt(paragraphText(p).trim().replace(/\s+/g, " ")), isPlaced: false });
    }
  }

  private setParagraph(p: Element, index: number, label: StructureLabel["role"] | undefined, frame: Frame | null, longFrames: Set<string>): void {
    // A picture at the end of one file belongs to it, not to the chapter the next file opens.
    if (startsFile(p)) this.flushPending();
    const styleId = paraStyleId(p);
    const kind = this.headingKind(styleId, label);
    const text = paragraphText(p).trim();
    const { marker, rest } = parseMarker(text);
    const found = paragraphImages(p, this.pkg);
    // Unlike the Python, which takes a heading's text for its picture's alt, the heading stays one, the picture after it.
    // A marker keeps the picture on the plain path, where the marker's own branch cannot drop it.
    const headingImages = kind !== null && text && !marker ? found : [];
    const images = headingImages.length ? [] : found;

    // A page break splits the front matter, which has no heading to split at; body text stays reflowable.
    const newPage = marker?.kind === "line" && marker.line === "newpage";
    if (newPage || (this.frontMatter && !this.leftTitles.has(index) && (this.ctx.styles.pageBreakBefore(p) || this.hasBreak(p, "before")))) {
      this.endPage();
      if (newPage && !images.length) return;
    }

    const isEmpty = !text && !found.length && !hasNoteReference(p);
    this.enterFrame(isEmpty ? null : frame, frame, longFrames);

    const opensPage = this.ctx.styles.pageBreakBefore(p) || this.hasBreak(p, "before");
    const startsChapter = kind === 1 || (kind === 2 && this.opts.splitLevel >= 2);
    // A page break parts a picture from the chapter after it, but for those that open the book.
    if ((!images.length && !startsChapter) || (opensPage && !this.isBeforeChapters)) this.flushPending();

    const isBlockMarker = marker?.kind === "open" || marker?.kind === "close";
    const isHideTitle = marker?.kind === "line" && marker.line === "hide-title";
    const plain = !images.length && text && !isBlockMarker && !isHideTitle && kind === null;
    const item = plain ? paraListInfo(p, this.formats, this.ctx.styles) : null;
    if (!item) this.closeLists();
    else {
      this.listItem(p, item);
      return;
    }

    const short = Array.from(text).length <= REVIEW_TEXT_MAX_CHARS;
    if (plain && !this.frontMatter && short && marker?.kind !== "line" && wholeParagraphBoldUnderlined(p)) {
      this.missedHeading(text, index);
    }

    if (images.length) {
      const closesPage = this.endsSection.has(p) || this.hasBreak(p, "after");
      // Inside a frame nothing waits for the next chapter.
      const flushes = this.frame !== null || (closesPage && !this.isBeforeChapters);
      // A line or block marker sharing the picture's paragraph acts as if on its own line before it.
      if (marker && marker.kind !== "prefix") {
        this.flushPending();
        if (this.directive(marker)) {
          this.addImages(p, images, index, "", null, "");
          if (flushes) this.flushPending();
          return;
        }
      }
      // Only the pictures after a page break may go on to the next chapter.
      const staying = text || hasNoteReference(p) || this.isBeforeChapters ? 0 : picturesBeforeBreak(p, (element) => pictureRelId(element) !== null);
      if (staying) {
        this.addImages(p, images.slice(0, staying), index, text, marker, rest);
        this.markBreak(index);
      }
      this.addImages(p, images.slice(staying), index, text, marker, rest);
      if (flushes) this.flushPending();
      return;
    }
    if (this.directive(marker)) {
      this.push(this.noteRefs(p));
      return;
    }
    if (!text) {
      this.noteOnly(p, index);
      return;
    }

    const align = paraAlign(p, this.ctx.styles);
    if (startsChapter) {
      const staying = this.pending.filter((item) => item.stays);
      this.pending = this.pending.filter((item) => !item.stays);
      if (!this.isBeforeChapters && this.pending.some(({ html }) => isPicture(html))) this.movedPictures.push({ paragraph: index, text: titleText(text) });
      this.release(staying);
      this.frontMatter = false;
      this.isBeforeChapters = false;
      this.closeBlock();
      if (this.cur) this.cur.parts.push(...this.pendingKeep.splice(0));
      this.endChapter();
      const bare = withoutTitleMarks(titleText(text).trim());
      const strips = this.stripsMarks && bare !== titleText(text).trim();
      const title = strips ? bare : text.trim();
      this.cur = this.newPage(title, kind, true);
      this.release(this.pending.splice(0));
      // Rendered only now, so its note references land in the chapter it opens.
      this.cur.parts.push(
        headingHtml(`h${kind}`, strips ? stripTitleMarks(this.headingInner(p, text)) : this.headingInner(p, text), align),
        ...this.headingPictures(p, headingImages, index),
      );
      return;
    }
    if (typeof kind === "number") {
      // A frame keeps the heading inside it.
      if (this.frame === null) this.closeBlock();
      const page = this.ensurePage();
      const inner = this.headingInner(p, text);
      let id: string | undefined;
      if (this.opts.splitLevel < kind && kind <= this.opts.navLevel) {
        id = `nav${this.nextAnchor++}`;
        page.subnav.push({ id, title: this.navTitle(text), level: kind });
      }
      page.parts.push(headingHtml(`h${kind}`, inner, align, id), ...this.headingPictures(p, headingImages, index));
      return;
    }
    if (kind === "title") {
      this.closeBlock();
      this.ensurePage().parts.push(
        headingHtml("h1", this.headingInner(p, text), "title"),
        ...this.headingPictures(p, headingImages, index),
      );
      return;
    }

    this.enterBlock(p);
    if (this.breakNext) this.push(ADDED_BREAK);
    if (!marker && this.wrapper.current !== "poem" && !hasNoteReference(p)) {
      if (isSceneBreak(text) || isOrnament(text)) {
        this.push(`<p class="star">${isOrnament(text) ? runsHtml(p, this.ctx) : SCENE_BREAK}</p>`);
        return;
      }
      if (/^(?:[\d０-９]{1,3}|[〇一二三四五六七八九十百]{1,4}|[—―─]{1,4}|[_＿\s]{3,})$/.test(text)) this.possibleBreaks.push({ paragraph: index, text });
    }
    const mark = this.footnotes.mark;
    let caption = !marker && hasCaptionStyle(p, this.ctx.styles);
    // Lines of a title page are no captions of its pictures, and those of a poem stay in it.
    const canCaption = !marker && !caption && !this.isBeforeChapters && this.wrapper.current !== "poem";
    if (canCaption && this.followsPicture() && maybeCaption(text)) {
      this.possibleCaptions.push({ paragraph: index, text, isTaken: false });
      caption = this.opts.captions?.includes(index) ?? false;
    }
    const whole = paragraphHtml(p, this.ctx, this.wrapper.current, { text, marker, caption });
    if (!whole) return;
    const breaks = marker || caption || this.wrapper.current === "poem" ? null : numberedLineBreaks(paragraphText(p));
    const lines = breaks && cutAtBreaks(whole, breaks, { start: true, end: true });
    if (lines) this.numberedLines.push({ paragraph: index, text: excerpt(text.replace(/\s+/g, " ")) });
    const html = lines?.join("\n") ?? whole;
    if (this.kickNext) {
      this.addPending(html, mark);
      if (this.frame !== null) this.flushPending();
      this.kickNext = false;
    } else this.ensurePage().parts.push(html);
  }

  /** Where a paragraph just added stands, for the report. */
  placeOf(p: Element, index: number, label: StructureLabel["role"] | undefined): Omit<ColourUse, "colour"> {
    if (this.headingKind(paraStyleId(p), label) !== null) {
      return { place: "標題", at: `「${titleText(paragraphText(p).trim())}」` };
    }
    const chapter = this.chapterName() ?? "";
    const text = Array.from(paragraphText(p).replace(/\s+/g, " ").trim());
    const start = text.length ? `「${text.slice(0, PLACE_CHARS).join("")}${text.length > PLACE_CHARS ? "⋯⋯" : ""}」` : "";
    return { place: "正文", at: `${chapterMark(chapter)}${start || `第 ${index + 1} 段`}` };
  }

  /** Reports a line that looks like a heading, once however often the same words recur. */
  private missedHeading(text: string, index: number): void {
    const detail = "整段粗體＋底線，現為內文段落";
    const seen = this.missed.get(text);
    if (seen) {
      seen.count += 1;
      seen.item.detail = `${text}｜${detail}，共 ${seen.count} 處`;
      return;
    }
    const item = reviewItem("missedHeading", text, { chapter: this.chapterName(), paragraph: index, detail });
    this.missed.set(text, { item, count: 1 });
    this.review.push(item);
  }

  /** Whether the last thing set is a picture, with or without its alt text shown under it. */
  private followsPicture(): boolean {
    const parts = this.cur?.parts ?? [];
    return isPicture(parts.at(isAltCaption(parts.at(-1)) ? -2 : -1));
  }

  private hasBreak(p: Element, place: BreakPlace): boolean {
    return hasBreak(p, place, (element) => pictureRelId(element) !== null);
  }

  /** Goes on with the page before a break just made. */
  private rejoin(): void {
    if (this.frontMatter) this.cur ??= this.pages.pop() ?? null;
    else while (this.cur?.parts.length && isPageBreakMark(this.cur.parts.at(-1)!)) this.cur.parts.pop();
  }

  /** Marks a page break in the running chapter; what is before it stays there. */
  private markBreak(index: number): void {
    if (!this.cur || this.frontMatter) return;
    this.flushPending();
    this.closeLists();
    this.cur.parts.push(pageBreakAt(index));
  }

  /** What a paragraph is to the lines around it; a page break or a note makes an empty one no plain blank. */
  flowOf(p: Element, label: StructureLabel["role"] | undefined): "chapter" | "body" | "blank" | "other" {
    const text = paragraphText(p).trim();
    const styleId = paraStyleId(p);
    const kind = this.headingKind(styleId, label);
    if (kind !== null && text) return kind === 1 || (kind === 2 && this.opts.splitLevel === 2) ? "chapter" : "other";
    if (paragraphImages(p, this.pkg).length || hasPageBreak(p) || this.ctx.styles.pageBreakBefore(p) || this.endsSection.has(p)) return "other";
    if (!text) return hasNoteReference(p) ? "other" : "blank";
    // A break the author typed needs no blank line.
    if (parseMarker(text).marker || !/[\p{L}\p{N}]/u.test(text)) return "other";
    return "body";
  }

  /** The number Word shows before each paragraph that is an item of a plain numbered list. */
  private itemNumbers(elements: Element[]): (number | null)[] {
    const lists = new ListBuilder();
    return elements.map((p) => {
      const item = paragraphText(p).trim() ? paraListInfo(p, this.formats, this.ctx.styles) : null;
      if (item?.kind !== "ol") return null;
      const { n } = lists.count(item);
      const format = this.formats.get(levelKey(item.numId, String(item.level)))?.format ?? "";
      return item.level === 0 && /^(?:decimal|chinese|taiwanese|ideographDigital|japaneseCounting)/.test(format) ? n : null;
    });
  }

  /** The notes typed at the ends of chapters, as `findTypedNotes` pairs them. */
  typedNotes(elements: Element[], inTable: boolean[], flows: string[], labels: Map<number, StructureLabel["role"]>, dropped: Set<number>): TypedNotes[] {
    const items = this.itemNumbers(elements);
    const found = findTypedNotes(
      elements.map((p, i) => {
        const { text, letters: from } = letters(p);
        return {
          text,
          isRaised: from.map(({ isRaised }) => isRaised),
          item: items[i]!,
          isChapter: flows[i] === "chapter",
          ...this.levelOf(p, inTable[i]! || !text.trim(), labels.get(i)),
          isOther: inTable[i]! || dropped.has(i) || paragraphImages(p, this.pkg).length > 0,
          hasFootnote: hasNoteReference(p),
        };
      }),
    );
    const isWhole = ({ marks, notes }: TypedNotes): boolean =>
      marks.every((mark) => isPlain(letters(elements[mark.paragraph]!).letters, mark)) &&
      notes.every(({ prefix, paragraphs: [first] }) => isPlain(letters(elements[first!]!).letters, { at: 0, mark: prefix.trimEnd() }));
    return found.map((one) => (isWhole(one) ? one : { ...one, problems: [...one.problems, "註號內有符號，不能轉換"] }));
  }

  /** Turns typed notes into footnotes, and returns the paragraphs that no longer stand in the text. */
  makeFootnotes({ paragraph, notes, marks }: TypedNotes, elements: Element[]): number[] {
    const idOf = (n: number): string => `typed-${paragraph}-${n}`;
    for (const index of new Set(marks.map((mark) => mark.paragraph))) {
      placeReferences(elements[index]!, marks.filter((mark) => mark.paragraph === index), idOf, this.ctx.links);
    }
    for (const { n, prefix, paragraphs } of notes) {
      dropStart(elements[paragraphs[0]!]!, prefix.length);
      this.footnotes.add(idOf(n), noteParagraphs(paragraphs.map((index) => elements[index]!), this.ctx));
    }
    return [paragraph, ...notes.flatMap(({ paragraphs }) => paragraphs)];
  }

  private levelOf(p: Element, isNone: boolean, label: StructureLabel["role"] | undefined): { isHeading: boolean; level: number | null } {
    const kind = isNone ? null : this.headingKind(paraStyleId(p), label);
    return { isHeading: kind !== null, level: typeof kind === "number" ? kind : null };
  }

  isHeading(p: Element, label: StructureLabel["role"] | undefined): boolean {
    return this.headingKind(paraStyleId(p), label) !== null;
  }

  /** Passes over a paragraph; in the front matter what follows it still opens a page, as it did in Word. */
  leaveOut(p: Element, index: number): void {
    this.closeLists();
    // A list may go on after it, from the number Word shows.
    const item = paragraphText(p).trim() ? paraListInfo(p, this.formats, this.ctx.styles) : null;
    if (item) this.lists.count(item);
    if (this.frontMatter) this.endPage();
    else if (hasPageBreak(p) || this.ctx.styles.pageBreakBefore(p) || this.endsSection.has(p)) this.markBreak(index);
  }

  /** Applies a line or block marker that outputs nothing itself, returning whether it was one. */
  private directive(marker: Marker | null): boolean {
    if (marker?.kind === "line") {
      // The page break of [newpage] is made before.
      if (marker.line === "newpage") return true;
      if (marker.line === "keepimg") this.keepNext = true;
      else if (marker.line === "kicker") this.kickNext = true;
      else if (marker.line === "hide-title") {
        this.explicitHide = true;
        if (this.cur) hideLastHeading(this.cur);
      } else return false;
    } else if (marker?.kind === "open") this.openBlock(BLOCK_CLASS[marker.block]);
    else if (marker?.kind === "close") {
      const open = this.wrapper.current;
      if (open === null) this.unbalanced(`[/${marker.block}] 之前沒有開始標記`);
      else if (open !== BLOCK_CLASS[marker.block]) this.unbalanced(`[/${marker.block}] 與開始標記 [${open}] 不符`);
      this.push(this.wrapper.close());
    } else return false;
    return true;
  }

  /** Ends the document, returning its pages. */
  finish(): Page[] {
    this.endPage();
    if (!this.pages.length) this.pages.push({ ...this.newPage("", 1, false), parts: ["<p></p>"] });
    return this.pages;
  }

  closeLists(): void {
    this.push(this.lists.close());
  }

  private headingKind(styleId: string, label: StructureLabel["role"] | undefined): HeadingKind {
    if (label) return label === "body" ? null : (Number(label[1]) as 1 | 2 | 3);
    return styleHeadingKind(this.ctx.styles, styleId);
  }

  /** A heading's inner markup, its plain text when the runs render to nothing. */
  private headingInner(p: Element, text: string): string {
    return runsHtml(p, { ...this.ctx, plainLinks: true }) || escapeHtml(text);
  }

  /** The pictures of a heading paragraph, after the heading. */
  private headingPictures(p: Element, images: ParagraphImage[], index: number): string[] {
    return this.imageParts(p, images, index, [], "");
  }

  /** The current chapter's title for the report, none for a page without a heading. */
  chapterName(): string | undefined {
    return this.cur && !this.cur.untitled ? this.cur.title : undefined;
  }

  private listItem(p: Element, item: ListItemInfo): void {
    const inner = runsHtml(p, this.ctx);
    if (!inner) return;
    if (this.breakNext) this.closeLists();
    this.enterBlock(p);
    if (this.breakNext) this.push(ADDED_BREAK);
    const page = this.ensurePage();
    page.parts.push(this.lists.push(item, inner));
  }

  private addImages(
    p: Element,
    images: ParagraphImage[],
    index: number,
    text: string,
    marker: Marker | null,
    rest: string,
  ): void {
    const utility = marker?.kind === "prefix" && marker.prefix === "u";
    const classes = guideClasses(utility ? (marker.classes ?? []) : [], this.ctx);
    const isKept = this.keepNext;
    this.keepNext = false;
    const isCaption =
      (!marker && hasCaptionStyle(p, this.ctx.styles)) || (marker?.kind === "prefix" && marker.prefix === "cap");
    // A picture among text belongs to that text, while one alone or with its caption may open the next chapter.
    // One under its table's title stays with that title, and so do more pictures of the same table.
    const isUnderTitle = this.pending.every((item) => item.stays) && isTitleAbove(this.cur?.parts.at(-1));
    const stays = (rest !== "" && !isCaption) || isUnderTitle;
    // Unlike the Python, body text never stands in for the alt text, which only the author can give; a caption may.
    const parts = (at: PicturePlace): string[] =>
      this.imageParts(p, images.filter((_, i) => (layout?.places[i] ?? "before") === at), index, classes, isCaption ? rest : "");
    const addPictures = (at: PicturePlace): void => {
      const pictures = parts(at);
      if (isKept) this.pendingKeep.push(...pictures);
      else this.pending.push(...pictures.map((html) => ({ html, notes: [], stays })));
    };
    // A marker or Word's Caption style says what the text is, and the pictures come first.
    const layout = text && !marker && !isCaption ? pictureText(p, text) : null;
    // A picture whose own alt text is shown has its caption.
    const isTaken = layout?.isCaption === true && !images.some(({ description }) => this.shownAlts.has(description));
    const takesCaption = isTaken && !this.opts.notCaptions?.includes(index);
    addPictures("before");
    // Unlike the Python, which keeps it only as the alt, the text also stays visible.
    const mark = this.footnotes.mark;
    // [u:] classes size the picture, not the text; with no text, its note references stay.
    const html =
      paragraphHtml(p, this.ctx, this.wrapper.current, { text, marker, bare: utility, caption: (isCaption && !marker) || takesCaption }) ||
      this.noteRefs(p);
    if (!html) return;
    const breaks = [...new Set(layout?.places.filter((at) => typeof at === "number"))].sort((a, b) => a - b);
    const pieces = layout ? cutAtBreaks(html, breaks, layout.beside) : null;
    (pieces ?? [html]).forEach((piece, i) => {
      if (isKept) this.pendingKeep.push(piece);
      else this.addPending(piece, mark, stays);
      if (pieces && i < breaks.length) addPictures(breaks[i]!);
    });
    if (!pieces) breaks.forEach(addPictures);
    addPictures("after");
    if (layout?.movesSign) this.movedSigns.push({ paragraph: index, text: excerpt(text) });
    if (isTaken && (!takesCaption || CAPTION.test(html))) this.possibleCaptions.push({ paragraph: index, text, isTaken });
    else if (layout?.isUnsure || (breaks.length && !pieces)) this.unsurePictures.push({ paragraph: index, text: excerpt(text) });
  }

  /** The pictures' markup, each missing file reported red; `caption` is the alt of one without its own. */
  private imageParts(p: Element, images: ParagraphImage[], index: number, classes: string[], caption: string): string[] {
    const parts: string[] = [];
    for (const { relId, path, data, description, shown } of images) {
      if (!data || path === undefined) {
        this.review.push({
          level: "red",
          code: "image-missing",
          message: "Word 內的圖片檔案不見了，請重新插入圖片",
          paragraph: index,
          detail: relId,
        });
        continue;
      }
      const text = writtenAlt(description) || caption;
      if (!text) this.missingAlts += 1;
      parts.push(imageHtml(this.images.add(data, path, text, { paragraph: index, relId }, shown), classes, text));
      if (this.shownAlts.has(description)) parts.push(altCaptionHtml(this.spaced(description)));
    }
    return parts.length ? withId(parts, this.ctx.bookmarks!.idOf(p)) : parts;
  }

  /** Moves into the box of a paragraph's frame, or out of the last one; `holding` is null for an empty paragraph. */
  private enterFrame(holding: Frame | null, frame: Frame | null, longFrames: Set<string>): void {
    if (this.frame !== null && this.frame !== frame?.id) {
      // A block opened by a marker inside the frame lasts until its closing marker.
      if (this.wrapper.openedByMarker) this.frame = null;
      else this.closeBlock();
    }
    // A block the author marked goes on through a frame.
    if (!holding || this.wrapper.current !== null && (this.frame !== null || this.wrapper.openedByMarker)) return;
    // A shaded box right before the frame is one of its own.
    this.closeBlock();
    this.flushPending();
    this.push(this.wrapper.open(`${boxOf(holding.fill)}${longFrames.has(holding.id) ? " long-box" : ""}`));
    this.frame = holding.id;
  }

  /** Opens or closes the block that the paragraph's own style or shading asks for, which a frame overrides. */
  private enterBlock(p: Element): void {
    if (this.frame !== null) return;
    this.push(this.wrapper.enter(this.ctx.styles.nameOf(paraStyleId(p)), shadingBox(p)));
  }

  /** Buffers markup for the next chapter, with the notes it referenced since `mark`. */
  private addPending(html: string, mark: number, stays = false): void {
    this.pending.push({ html, notes: this.footnotes.detach(mark), stays });
  }

  /** Puts buffered markup on the current page, with its notes. */
  private release(items: Pending[]): void {
    if (!items.length) return;
    this.ensurePage().parts.push(...items.map((item) => item.html));
    this.footnotes.attach(items.flatMap((item) => item.notes));
  }

  /**
   * Keeps a paragraph holding only note references, unlike the Python, which drops it with its notes.
   * Paragraphs holding only breaks stay skipped.
   */
  private noteOnly(p: Element, index: number): void {
    const html = this.noteRefs(p);
    if (!html) return;
    this.ensurePage().parts.push(html);
    this.review.push({
      level: "yellow",
      code: "footnote-only-paragraph",
      message: "段落只有註腳編號，沒有正文，請確認",
      paragraph: index,
    });
  }

  /** A paragraph of the paragraph's note references alone, "" when it has none. */
  private noteRefs(p: Element): string {
    const refs = [...contentElements(p)].flatMap((element) => {
      const id = isW(element, "footnoteReference") ? wAttr(element, "id") : null;
      return id === null ? [] : [this.ctx.footnotes.ref(id)];
    });
    return refs.length ? `<p>${this.ctx.bookmarks!.anchor(p)}${refs.join("")}</p>` : "";
  }

  private openBlock(cls: string): void {
    const open = this.wrapper.current;
    if (open !== null && open !== cls && this.wrapper.openedByMarker) {
      this.unbalanced(`[${open}] 未有結束標記，已在下一個標記前關閉`);
    }
    this.push(this.wrapper.open(cls, true));
  }

  /** Closes the open block at a heading or the end, reporting a marker block left open. */
  private closeBlock(): void {
    if (this.wrapper.current !== null && this.wrapper.openedByMarker) {
      this.unbalanced(`區塊 ${this.wrapper.current} 未有結束標記，已自動關閉`);
    }
    this.push(this.wrapper.close());
    this.frame = null;
  }

  private unbalanced(detail: string): void {
    this.review.push({
      level: "yellow",
      code: "marker-unbalanced",
      message: "區塊標記沒有成對，請確認",
      chapter: this.chapterName(),
      detail,
    });
  }

  private push(html: string): void {
    if (html) this.ensurePage().parts.push(html);
  }

  private flushPending(): void {
    if (!this.pending.length && !this.pendingKeep.length) return;
    this.closeLists();
    this.release(this.pending.splice(0));
    this.ensurePage().parts.push(...this.pendingKeep.splice(0));
  }

  /** Ends the page at an explicit or front-matter page break; the next content opens a page off the TOC. */
  private endPage(): void {
    this.closeLists();
    this.closeBlock();
    this.flushPending();
    this.endChapter();
  }

  private endChapter(): void {
    if (!this.cur) return;
    this.cur.parts = trimPageBreaks(this.cur.parts);
    this.footnotes.flush(chapterFile(this.pages.length), this.cur.parts);
    this.pages.push(this.cur);
    this.cur = null;
  }

  /** A heading as the table of contents lists it, spaced like the body text. */
  private navTitle(text: string): string {
    return this.spaced(titleText(text));
  }

  private spaced(text: string): string {
    return this.ctx.pangu ? panguSpace(text, this.ctx.pangu) : text;
  }

  private newPage(title: string, level: 1 | 2 | 3, nav: boolean): Page {
    return {
      title: this.navTitle(title),
      untitled: !nav,
      level,
      nav,
      isFrontMatter: !nav && this.frontMatter,
      parts: [],
      subnav: [],
      hidden: false,
      pageClass: "main",
    };
  }

  // Content before any heading, or after a page break, goes on a page with no TOC entry.
  private ensurePage(): Page {
    this.cur ??= this.newPage("", 1, false);
    return this.cur;
  }
}
