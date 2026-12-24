import type { Element } from "@xmldom/xmldom";
import { bodyParagraphs, prepareParts } from "../docx/body.js";
import { listFormats, type ListLevel } from "../docx/numbering.js";
import { StyleResolver, styleHeadingKind, type HeadingKind } from "../docx/styles.js";
import { ancestor, contentElements, isPageBreak, isW, paraStyleId, wAttr } from "../docx/xml.js";
import { chapterFile } from "../epub/chapter.js";
import { panguSpace } from "../text/pangu.js";
import { escapeHtml } from "../text/html.js";
import type {
  ChaptersResult,
  DocxPackage,
  Marker,
  PanguOptions,
  ReportItem,
  RunContext,
  StructureLabel,
} from "../types.js";
import { BlockWrapper, paraAlign, paragraphHtml, shadingBox } from "./blocks.js";
import { Footnotes, loadFootnotes, type NoteUse } from "./footnotes.js";
import { ImageStore, imageHtml, paragraphImages, type ParagraphImage } from "./images.js";
import { ListBuilder, paraListInfo, type ListItemInfo } from "./lists.js";
import { BLOCK_CLASS, guideClasses, parseMarker } from "./markers.js";
import { classifyPages, hideDividerHeadings, hideLastHeading, type Page } from "./pages.js";
import { reviewItem, underlinedHeadings, wholeParagraphBoldUnderlined } from "./review.js";
import { dominantFontClass, paragraphText, runsHtml } from "./runs.js";
import { structureLabels } from "./structure.js";

export interface ChaptersOptions {
  bookTitle: string;
  splitLevel: 1 | 2;
  navLevel: 1 | 2 | 3 | 4;
  structure?: StructureLabel[];
  /** 盤古之白 in the text and titles; none when not given. */
  pangu?: PanguOptions;
}

const REVIEW_TEXT_MAX_CHARS = 40;

// A heading broken with a soft line break must not reach the table of contents as a stray space.
const titleText = (text: string): string => text.replace(/\s*\n\s*/g, "");

export function hasPageBreak(p: Element): boolean {
  for (const element of contentElements(p)) {
    if (isPageBreak(element)) return true;
  }
  return false;
}

const headingHtml = (tag: string, inner: string, cls: string | null, id?: string): string =>
  `<${tag}${id ? ` id="${id}"` : ""}${cls ? ` class="${cls}"` : ""}>${inner}</${tag}>`;

interface ColourUse {
  colour: string;
  place: "標題" | "正文" | "註腳";
  /** Where the use is, as an author would look it up; none for a footnote. */
  at?: string;
}

const COLOUR_PLACES_MAX = 3;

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
    droppedClasses: new Set(),
    pangu: opts.pangu,
  };
  const footnotes = new Footnotes(loadFootnotes(noteRoot, ctx));
  ctx.footnotes = footnotes;
  const builder = new ChapterBuilder(pkg, opts, ctx, footnotes, review);
  const labels = structureLabels(opts.structure ?? [], elements, inTable, pkg, review);

  const colourUses: ColourUse[] = [...ctx.colours].map((colour) => ({ colour, place: "註腳" }));
  elements.forEach((p, index) => {
    ctx.colours.clear();
    // Tables are not supported in this version: analyze reports them red.
    if (inTable[index]) builder.closeLists();
    else {
      builder.paragraph(p, index, labels.get(index));
      for (const colour of ctx.colours) {
        colourUses.push({ colour, ...builder.placeOf(p, index, labels.get(index)) });
      }
    }
  });
  const pages = builder.finish();

  if (!pages.some((page) => page.nav)) {
    Object.assign(pages[0]!, { title: opts.bookTitle, untitled: false, nav: true, isFrontMatter: false });
    const hasSections = pages.some((page) => page.parts.some((part) => /^<h2\b/.test(part)));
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

  for (const page of pages) {
    for (const { tag, text } of underlinedHeadings(page.parts.join("\n"))) {
      review.push(reviewItem("underlinedHeading", text, { chapter: page.title, detail: `<${tag}> 內有 <u>` }));
    }
  }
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
  };
}

class ChapterBuilder {
  readonly images = new ImageStore();
  explicitHide = false;
  private readonly pages: Page[] = [];
  private cur: Page | null = null;
  private readonly lists = new ListBuilder();
  private readonly wrapper = new BlockWrapper(this.lists);
  /** Pictures and kicker lines that ride onto the page of a chapter heading coming next. */
  private pending: string[] = [];
  /** [keepimg] pictures, which stay on the current page. */
  private pendingKeep: string[] = [];
  /** The notes referenced by `pending`, listed in whichever chapter receives it. */
  private pendingNotes: NoteUse[] = [];
  private keepNext = false;
  private kickNext = false;
  /** Whether the first Heading 1 is still to come. */
  private frontMatter = true;
  private nextAnchor = 1;
  /** Ordered top-level list items seen per numId, to spot Word continuing a list. */
  private readonly numbered = new Map<string, number>();
  private readonly formats: Map<string, ListLevel>;

  constructor(
    private readonly pkg: DocxPackage,
    private readonly opts: ChaptersOptions,
    private readonly ctx: RunContext,
    private readonly footnotes: Footnotes,
    private readonly review: ReportItem[],
  ) {
    this.formats = listFormats(pkg.numbering);
  }

  paragraph(p: Element, index: number, label: StructureLabel["role"] | undefined): void {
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
    if (newPage || (this.frontMatter && (hasPageBreak(p) || this.ctx.styles.pageBreakBefore(p)))) {
      this.endPage();
      if (newPage && !images.length) return;
    }

    const startsChapter = kind === 1 || (kind === 2 && this.opts.splitLevel >= 2);
    if (!images.length && !startsChapter) this.flushPending();

    const isBlockMarker = marker?.kind === "open" || marker?.kind === "close";
    const isHideTitle = marker?.kind === "line" && marker.line === "hide-title";
    const plain = !images.length && text && !isBlockMarker && !isHideTitle && kind === null;
    const item = plain ? paraListInfo(p, this.formats, this.ctx.styles) : null;
    if (!item) this.closeLists();
    else {
      this.listItem(p, index, text, item);
      return;
    }

    const short = Array.from(text).length <= REVIEW_TEXT_MAX_CHARS;
    if (plain && !this.frontMatter && short && marker?.kind !== "line" && wholeParagraphBoldUnderlined(p)) {
      this.review.push(
        reviewItem("missedHeading", text, {
          chapter: this.chapterName(),
          paragraph: index,
          detail: "整段粗體＋底線，現為內文段落",
        }),
      );
    }

    if (images.length) {
      // A line or block marker sharing the picture's paragraph acts as if on its own line before it.
      if (marker && marker.kind !== "prefix") {
        this.flushPending();
        if (this.directive(marker)) {
          this.addImages(p, images, index, "", null, "");
          return;
        }
      }
      this.addImages(p, images, index, text, marker, rest);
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
      if (kind === 1) this.frontMatter = false;
      this.closeBlock();
      if (this.cur) this.cur.parts.push(...this.pendingKeep.splice(0));
      this.endChapter();
      this.cur = this.newPage(text, kind, true);
      this.cur.parts.push(...this.pending.splice(0));
      this.footnotes.attach(this.pendingNotes.splice(0));
      // Rendered only now, so its note references land in the chapter it opens.
      this.cur.parts.push(
        headingHtml(`h${kind}`, this.headingInner(p, text), align),
        ...this.headingPictures(headingImages, index),
      );
      return;
    }
    if (typeof kind === "number") {
      this.closeBlock();
      const page = this.ensurePage();
      const inner = this.headingInner(p, text);
      let id: string | undefined;
      if (this.opts.splitLevel < kind && kind <= this.opts.navLevel) {
        id = `nav${this.nextAnchor++}`;
        page.subnav.push({ id, title: this.navTitle(text), level: kind });
      }
      page.parts.push(headingHtml(`h${kind}`, inner, align, id), ...this.headingPictures(headingImages, index));
      return;
    }
    if (kind === "title") {
      this.closeBlock();
      this.ensurePage().parts.push(
        headingHtml("h1", this.headingInner(p, text), "title"),
        ...this.headingPictures(headingImages, index),
      );
      return;
    }

    this.push(this.wrapper.enter(this.ctx.styles.nameOf(styleId), shadingBox(p)));
    const mark = this.footnotes.mark;
    const html = paragraphHtml(p, this.ctx, this.wrapper.current, { text, marker });
    if (!html) return;
    if (this.kickNext) {
      this.addPending(html, mark);
      this.kickNext = false;
    } else this.ensurePage().parts.push(html);
  }

  /** Where a paragraph just added stands, for the report. */
  placeOf(p: Element, index: number, label: StructureLabel["role"] | undefined): Omit<ColourUse, "colour"> {
    if (this.headingKind(paraStyleId(p), label) !== null) {
      return { place: "標題", at: `「${titleText(paragraphText(p).trim())}」` };
    }
    const chapter = this.chapterName();
    return { place: "正文", at: `${chapter ? `「${chapter}」` : ""}第 ${index + 1} 段` };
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
    return runsHtml(p, this.ctx) || escapeHtml(text);
  }

  /** The pictures of a heading paragraph, after the heading. */
  private headingPictures(images: ParagraphImage[], index: number): string[] {
    return this.imageParts(images, index, [], "");
  }

  /** The current chapter's title for the report, none for a page without a heading. */
  private chapterName(): string | undefined {
    return this.cur && !this.cur.untitled ? this.cur.title : undefined;
  }

  private listItem(p: Element, index: number, text: string, item: ListItemInfo): void {
    const inner = runsHtml(p, this.ctx);
    if (!inner) return;
    this.push(this.wrapper.enter(this.ctx.styles.nameOf(paraStyleId(p)), shadingBox(p)));
    const page = this.ensurePage();
    const { html, opened } = this.lists.push(item, inner);
    if (item.kind === "ol" && item.level === 0) {
      const seen = (this.numbered.get(item.numId) ?? 0) + 1;
      this.numbered.set(item.numId, seen);
      if (opened && seen > 1) {
        this.review.push(
          reviewItem("listContinued", text, {
            chapter: this.chapterName(),
            paragraph: index,
            detail: `Word 編號約為 ${seen}，EPUB 由 1 起`,
          }),
        );
      }
    }
    page.parts.push(html);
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
    const buffer = this.keepNext ? this.pendingKeep : this.pending;
    this.keepNext = false;
    // The paragraph's text less any marker is the alt, as in the Python, else Word's own alt text.
    buffer.push(...this.imageParts(images, index, classes, rest));
    // Unlike the Python, which keeps it only as the alt, the text also stays visible after the picture.
    const mark = this.footnotes.mark;
    // [u:] classes size the picture, not the text; with no text, its note references stay.
    const html = paragraphHtml(p, this.ctx, this.wrapper.current, { text, marker, bare: utility }) || this.noteRefs(p);
    if (!html) return;
    if (buffer === this.pending) this.addPending(html, mark);
    else buffer.push(html);
  }

  /** The pictures' markup, each missing file reported red; `alt` falls back to Word's own alt text. */
  private imageParts(images: ParagraphImage[], index: number, classes: string[], alt: string): string[] {
    const parts: string[] = [];
    for (const { relId, path, data, description } of images) {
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
      const text = alt || description;
      parts.push(imageHtml(this.images.add(data, path, text, { paragraph: index, relId }), classes, text));
    }
    return parts;
  }

  /** Buffers markup for the next chapter, with the notes it referenced since `mark`. */
  private addPending(html: string, mark: number): void {
    this.pending.push(html);
    this.pendingNotes.push(...this.footnotes.detach(mark));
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
    return refs.length ? `<p>${refs.join("")}</p>` : "";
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
    this.ensurePage().parts.push(...this.pending.splice(0), ...this.pendingKeep.splice(0));
    this.footnotes.attach(this.pendingNotes.splice(0));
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
    this.footnotes.flush(chapterFile(this.pages.length), this.cur.parts);
    this.pages.push(this.cur);
    this.cur = null;
  }

  /** A heading as the table of contents lists it, spaced like the body text. */
  private navTitle(text: string): string {
    const title = titleText(text);
    return this.ctx.pangu ? panguSpace(title, this.ctx.pangu) : title;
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
