import { escapeHtml } from "../text/html.js";
import { blankLinesDetail, unusualBlankLines, type Spacing } from "../build/blank-lines.js";
import { groupFigures, isPicture } from "../build/figures.js";
import { Footnotes } from "../build/footnotes.js";
import { imageHtml, tableHtml } from "../build/images.js";
import { pageBreakAt, placePageBreaks } from "../build/page-breaks.js";
import { classifyPages, type Page } from "../build/pages.js";
import { chapterFile } from "../epub/chapter.js";
import { panguSpace } from "../text/pangu.js";
import { fixText } from "../text/typo.js";
import { ADDED_BREAK, SCENE_BREAK, isOrnament, isSceneBreak } from "../text/separators.js";
import type { BlankLines, Chapter, FontClass, ImageRef, NavPlace, PanguOptions, ReportItem } from "../types.js";
import { titleSizes, type TitleSizes } from "./sizes.js";
import { unprovenItems } from "./broken-titles.js";
import { NUMBER_REACH, SECOND_NAME, TITLE_CHARS, bodyLook, chainFrom, closedUp, isNextTitle, isNumber, gapAfter, joinedTitle, levelsOf, titleWords, type IdmlLabel, type Level } from "./headings.js";
import type { FlowCaptions, PictureLabels } from "./flow-captions.js";
import { PARTED, PictureNames, finishPictures, keptCss, keptWithNext, notePictureCss, noteTitleCss, pairCaptions, smallPictures, widthsCss, wordName } from "./figures.js";
import { findImprint, imprintTitle } from "./imprint.js";
import { wordPicture, wordsCss } from "./word-pictures.js";
import { AUTO, inlinesHtml, UNDERLINE, type InlineContext } from "./inline.js";
import { TYPED } from "./foot.js";
import { append, pagesOf } from "./lists.js";
import { brokenAddresses } from "./addresses.js";
import { titleAligns } from "./title-aligns.js";
import { navNames, oneGap } from "./nav-names.js";
import { endPages } from "./end-pages.js";
import { pageIn, tailItems, told, unmatchedItems } from "./structure.js";
import { DEEPEST } from "./title-groups.js";
import { titleColour, unkeptItems } from "./unkept.js";
import { groundItems } from "./grounds.js";
import { pageGroundItems } from "./page-grounds.js";
import { boxCss, boxesOf, isLongBox, type BookBoxes } from "./boxes.js";
import { MarkedList, withMark, typed } from "./marks.js";
import { placeOf, type Plate } from "./plates.js";
import { notesOfTables } from "./tables.js";
import type { Opener } from "./openers.js";
import { byReading } from "./order.js";
import { noteMarks, numberNotes } from "./note-numbers.js";
import { lettersOf, pageAt } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { withLabel } from "./rows.js";
import { fontOfAll, KEPT, SPACE, setInBox, isSource, settingsOf, usualCss, type Setting } from "./setting.js";
import { excerpt, excerptOn, notesOf, replaced, runsOf, textOf, unbroken } from "./stories.js";
import { OFTEN, lookPages } from "./candidates.js";
import { setTitlePages } from "./title-page.js";
import type { Inline, LeftOut, StoryPara } from "./types.js";
import { addressIn, jacketChapters, jacketItems, isPreface, namesIn, withoutJacket, type JacketChapter, type JacketKind } from "./jacket.js";
import { notePictureItems, notesOfPictures } from "./note-pictures.js";
import type { Unplaced } from "./unplaced.js";

export interface IdmlOptions {
  /** Whether addresses in the text become links; on unless false. */
  autolink?: boolean;
  /** The levels of the headings that start a page, 1 alone unless given. None below the second does. */
  splitLevels?: Level[];
  /** The deepest level in the table of contents, that of the printed one unless given, or 2 where there is none. */
  navLevel?: Level;
  /** Whether the contents has the titles of signed pieces within that depth too. */
  isSignedInNav?: boolean;
  /** The paragraphs, by `BlankLines.paragraph`, whose blank lines before them become a scene break. */
  sceneBreaks?: number[];
  pangu?: PanguOptions;
  /** The book's language, for what the build has to name itself. */
  language?: string;
  /** The pictures a model chose. */
  plates?: Plate[];
  /** The pages that go in as pictures of themselves. */
  designs?: Opener[];
  /** What each text of the jacket that goes in is, by its id. */
  jacket?: Readonly<Record<string, JacketKind>>;
  /** The words of the pictures that are not in the book. */
  unplaced?: Unplaced[];
  /** The captions set in the running text, by the picture or the paragraph with one that they are of. */
  captions?: FlowCaptions["of"];
  labels?: PictureLabels;
  /** The names cut out with the pictures of the text that they are on, by their positions. */
  onPictures?: number[];
}

export interface IdmlChapters {
  chapters: Chapter[];
  images: ImageRef[];
  leftOut: LeftOut[];
  blankLines: BlankLines[];
  dominantFont: FontClass;
  nav: NavPlace;
  /** The CSS of how its text is set. */
  css: string;
  report: ReportItem[];
}

/** The sheet of the house has every underline as a highlighter. */
const UNDERLINE_CSS = `u.${UNDERLINE} { text-decoration-color: currentColor; text-decoration-thickness: auto; text-underline-offset: auto; text-decoration-skip-ink: auto; }\n`;
/** What some books call their list of contents, for the 目錄 of the rest. */
const MUCI = "目次";
/** What a tab parts from the text after it is no longer than this. */
const TAB_LABEL = 12;
/** So many characters on either side tell where something is within a line. */
const AROUND = 10;

/** The words on either side of one of the inlines of a paragraph, with a sign in its place. */
function aroundIn({ inlines }: Pick<StoryPara, "inlines">, i: number, sign: string): string {
  const [before, after] = [textOf({ inlines: inlines.slice(0, i) }), textOf({ inlines: inlines.slice(i + 1) })];
  const [head, tail] = [before.replace(/\s+/g, " ").slice(-AROUND), after.replace(/\s+/g, " ").slice(0, AROUND)];
  return `「${before.length > AROUND ? "⋯⋯" : ""}${head}${sign}${tail}${after.length > AROUND ? "⋯⋯" : ""}」`;
}
/** A drawing smaller than this beside its letters is a speck, and one larger than this both ways no sign. */
const SPECK = 0.3;
const FAR_LARGER = 3;
const EYEBROW = 2;
const EYEBROW_CHARS = 60;
const wholeTitleOf = (para: StoryPara): string => unbroken(textOf(para).trim());
const titleOf = (para: StoryPara): string => titleWords(wholeTitleOf(para));

/** Tells of the blank lines among the text, most of which are kept as space. */
function keptBlankLines(all: BlankLines[], isKept: (one: BlankLines) => boolean): ReportItem[] {
  const [found, lost] = [all.filter(isKept), all.filter((one) => !isKept(one))];
  const dropped: ReportItem[] = lost.length ? [{ level: "yellow", code: "blank-lines-dropped", message: `有 ${lost.length} 處空行在列表或表格旁邊，EPUB 沒有留空，請核對`, detail: blankLinesDetail(lost) }] : [];
  if (!found.length) return dropped;
  return [...dropped, {
    level: "green", code: "blank-lines-kept", message: `有 ${found.length} 處空行可能用來分隔場景，已照印刷留空；如要改為「${SCENE_BREAK}」，請到上方「排版選項」選擇`,
    detail: blankLinesDetail(found),
  }];
}

/** Whether a title is set on lines of its own, as what is joined to it then is too. */
const wholeLines = (para: BookPara): boolean => !!para.isBanner || textOf(para).trim().includes("\n");

/** A line so much larger than the running text heads what follows, title or not. */
const HEAD_SIZE = 1.25;

/** The number a note's text was typed with, which the EPUB sets itself; 3.5 and 10:30 are of the text, but 1.1998 is a number and a year. */
const TYPED_NUMBER = /^\s*[\d０-９]{1,3}\s*(?:[｜|)）]|[.．、:：](?![\d０-９])|[.．、:：](?=(?:1[5-9]|20)\d\d(?!\d)))\s*/;

/** A drawing this common, alone on its line, parts scenes. */
const ORNAMENT_USES = 3;

export function buildIdmlChapters(book: IdmlBook, bookTitle: string, labels: IdmlLabel[], images: Map<string, ImageRef>, opts: IdmlOptions): IdmlChapters {
  return new Builder(book, bookTitle, labels, images, opts).build();
}

/** A picture on a paragraph of its own in a note, which is given its size and name with the others. */
const notePicture = ({ href }: ImageRef): string => `<img class="fit" src="../${href}" alt=""/>`;

class Builder {
  private readonly pages: Page[] = [];
  private cur: Page | null = null;
  private readonly leftOut: LeftOut[];
  /** The texts of the jacket that were asked for. */
  private readonly ofJacket: IdmlBook["jacket"];
  private readonly report: ReportItem[] = [];
  private readonly levels: (Level | 0)[];
  private titleSizes: TitleSizes = { classOf: () => "", css: "" };
  /** The pages that go in as pictures, by the paragraphs of their titles. */
  private readonly designs: ReadonlyMap<BookPara, Opener>;
  /** Those that are in the book by now. */
  private readonly placed = new Set<Opener>();
  /** What the pictures of whole pages have to read, by their files. */
  private readonly pageNames = new Map<string, string>();
  private readonly heads: Set<BookPara>;
  private readonly footnotes: Footnotes;
  /** The pictures that are of a note, by its id, with those that stand in the text of the file. */
  private readonly inNotes = new Map<string, ImageRef[]>();
  private readonly ofNotes = new Set<BookPara | Plate>();
  private readonly captions: FlowCaptions["of"];
  /** The numbers the notes are shown by, where they are not counted through the book. */
  private readonly shownNumbers = new Map<string, number>();
  private readonly dominantFont: FontClass;
  private readonly isFangsongUsual: boolean;
  private readonly isBoldUsual: boolean;
  private readonly splitLevels: ReadonlySet<Level>;
  private readonly navLevel: Level;
  /** The first paragraph of each heading that starts a page. */
  private openers = new Set<number>();
  private anchors = 0;
  /** The paragraphs with an underline that is no highlighter, and whether it could be taken for one. */
  private readonly unsureLines: StoryPara[] = [];
  /** The page of print that each page of the book begins on. */
  private readonly starts: number[] = [];
  private settings = new Map<BookPara, Setting>();
  /** The paragraphs of each list or box, by any of them. */
  private readonly together = new Map<BookPara, BookPara[]>();
  /** The box of print a paragraph is in. */
  private readonly boxed = new Map<BookPara, BookPara[]>();
  private boxKinds: BookBoxes["kinds"] = new Map();
  private navNames: ReadonlyMap<number, string> = new Map();
  private titleAligns: ReturnType<typeof titleAligns>["aligns"] = new Map();
  /** The boxes with a picture among their text. */
  private readonly pictured = new Set<BookPara[]>();
  /** The box that is open, which may have lists in it. */
  private box: BookPara[] | null = null;
  private readonly titleColours: string[] = [];
  /** The list or box that is open. */
  private open: { own: BookPara[]; list?: MarkedList } | null = null;
  /** Where in the current chapter the last printed page to open began. */
  private opened: { page: number; at: number; isPicture: boolean; isPlate: boolean; isAfterLast: boolean } | null = null;
  /** Lines of text with a small picture among them, which may stand for a letter. */
  private readonly signs: { page: number; text: string; isTitle: boolean }[] = [];
  /** Lines with an arrow that the file has as a drawing, which is written as a sign. */
  private readonly arrows: { page: number; text: string }[] = [];
  /** The small pictures that stand in a line for a letter. */
  private readonly wordSigns: { page: number; text: string }[] = [];
  /** The pages that each plain shape drawn in the text is on. */
  private readonly looks: Map<string, Set<number>>;

  constructor(
    private readonly book: IdmlBook,
    private readonly bookTitle: string,
    labels: IdmlLabel[],
    private readonly images: Map<string, ImageRef>,
    private readonly opts: IdmlOptions,
  ) {
    this.ofJacket = book.jacket.filter(({ id }) => opts.jacket?.[id]);
    this.leftOut = withoutJacket(book.leftOut, this.ofJacket);
    this.levels = levelsOf(book, labels);
    const top = this.levels.reduce<number>((least, level) => (level && level < least ? level : least), DEEPEST);
    // A book whose titles are all deep still has chapters.
    this.splitLevels = new Set((opts.splitLevels ?? [1]).filter((level) => level <= Math.max(2, top)));
    const depths = (own: Iterable<number>): number[] => [...own].map((index) => this.levels[index]!).filter(Boolean);
    const listed = depths(book.listed);
    // What is a title only by how it is set, or by whoever signed it, makes the contents no deeper.
    const untold = new Set([...book.sections, ...book.repeated.flatMap(({ own }) => own)]);
    const usual = listed.length ? Math.max(...listed) : Math.max(1, ...this.levels.filter((level, index) => level <= 2 && !untold.has(index)));
    // Never less than what the book has at its top.
    this.navLevel = Math.max(opts.navLevel ?? usual, top) as Level;
    this.designs = new Map((opts.designs ?? []).flatMap((one) => one.titles.map((index) => [book.paragraphs[index]!, one])));
    this.heads = this.largerLines();
    this.looks = lookPages(book.paragraphs);
    ({ dominantFont: this.dominantFont, isFangsongUsual: this.isFangsongUsual, isBoldUsual: this.isBoldUsual } = usualLook(book.paragraphs));
    this.picturesToNotes();
    // One whose picture goes with a note stays in the text.
    this.captions = new Map([...(opts.captions ?? [])].filter(([one]) => !this.ofNotes.has(one)));
    // The notes of a list of contents that goes are not numbered.
    const gone = new Set([...book.contents].flatMap((index) => notesOf(book.paragraphs[index]!)));
    this.footnotes = new Footnotes(new Map([...book.notes].filter(([id]) => !gone.has(id)).map(([id, paragraphs]) => [id, [...this.note(paragraphs, id.startsWith(TYPED)), ...(this.inNotes.get(id) ?? []).map(notePicture)]])), this.shownNumbers, book.noteTitles);
  }

  build(): IdmlChapters {
    const { paragraphs, contents } = this.book;
    const ornaments = this.ornaments();
    const { plates = [], designs = [] } = this.opts;
    // What stands on a page that goes in as a picture is seen there.
    const onDesigns = designs.flatMap(({ pages, words }) => [...words, ...paragraphs.flatMap((para, index) => (pages.includes(para.page) && para.isPicture && this.levels[index] === 0 && !para.inlines.some((one) => one.kind === "graphic" && this.images.has(one.id)) ? [index] : []))]);
    const { onPictures = [] } = this.opts;
    for (const index of [...designs.flatMap(({ words }) => words), ...onPictures]) this.leave("in-picture", paragraphs[index]!);
    const bound = [...this.captions.values()].flat();
    const moved = new Set([...plates.flatMap(({ caption, words }) => [...caption, ...words]), ...bound, ...(this.opts.labels?.rows ?? []), ...onDesigns, ...onPictures, ...paragraphs.flatMap((para, index) => (this.ofNotes.has(para) ? [index] : []))]);
    // The first row of a table keeps its place until all else is where it goes.
    const tables = new Map(plates.flatMap((plate) => (plate.isTable && !plate.isLoose ? [[plate.words[0]!, plate]] : [])));
    const order = this.joinNumbers(paragraphs.map((_, index) => [index]).filter(([index]) => !contents.has(index!) && (!moved.has(index!) || tables.has(index!))));
    this.titleSizes = titleSizes(this.book, this.levels, order.filter(([index]) => this.levels[index!]! > 0));
    for (const index of contents) this.leave("contents", paragraphs[index]!);
    if (contents.size) {
      const pictures = [...contents].flatMap((index) => paragraphs[index]!.inlines).filter((one) => one.kind === "graphic" && this.book.pictures.has(one.id)).length;
      this.report.push({ level: "green", code: "contents-dropped", message: `已刪去印刷目次${pictures ? `和當中 ${pictures} 張圖` : ""}，EPUB 有自己的目錄`, pages: this.printedPages([...contents].map((index) => paragraphs[index]!)) });
    }

    this.openers = this.openersOf(order);
    // The captions that go to their pictures have their notes where they were set.
    this.numberNotes(bound.length ? [...order, ...bound.map((index) => [index])].sort((a, b) => a[0]! - b[0]!) : order);
    const imprint = this.imprint();
    const ends = endPages(paragraphs, this.book.usual.size, { isOpener: (index) => this.openers.has(index), isTitle: (index) => this.levels[index]! > 0, isOther: (index) => imprint.has(index) || contents.has(index) });
    this.notesToEnd(order, imprint, ends);
    let imprintFrom = this.imprintToEnd(order, imprint);
    const isTitle = ([index]: number[]): boolean => this.levels[index!]! > 0 && titleOf(paragraphs[index!]!) !== "";
    const named = navNames(this.book, order.filter(isTitle).map((own) => ({ own, text: joinedTitle(own.map((index) => ({ text: titleOf(paragraphs[index]!), gap: this.book.gaps.get(index) }))) })));
    this.navNames = named.names;
    const aligned = titleAligns(this.book, order.filter(isTitle));
    this.titleAligns = aligned.aligns;
    for (const { labels, caption } of this.opts.unplaced ?? []) if (labels.length && caption.length) {
      // What a picture is of comes after the names of its parts.
      const at = (index: number): number => order.findIndex(([one]) => one === index);
      const own = caption.filter((index) => at(index) >= 0);
      const last = Math.max(...labels.map(at));
      if (last >= 0 && own.some((index) => at(index) < last)) this.moveAfter(order, own.map((index) => paragraphs[index]!), paragraphs[order[last]![0]!]!);
    }
    const boxes = this.setting(order.filter(([index]) => !tables.has(index!)), imprint, isTitle);
    const inOrder = new Set(order.filter((group) => !isTitle(group) && !imprint.has(group[0]!)).map(([index]) => paragraphs[index!]!));
    const ofTables = notesOfTables(this.book, [...tables.values()]);
    const tableNotes = [...tables].map(([index, one]) => ({ index, notes: (ofTables.get(one) ?? []).filter((para) => inOrder.has(para)) })).filter(({ notes }) => notes.length);
    const withTables = new Set(tableNotes.flatMap(({ notes }) => notes));
    for (const one of boxes.grounded) one.notes = one.notes.filter((para) => !withTables.has(para));
    this.notesUnder(boxes.grounded, order);
    this.notesAfter(tableNotes, order);
    const notesUnder = boxes.grounded.flatMap(({ notes }) => notes);
    const notesMoved = new Set([...notesUnder, ...withTables]);
    const placed = new Map<number, Plate[]>();
    for (let at = 0; at < order.length; ) {
      const table = tables.get(order[at]![0]!);
      if (table) {
        append(placed, at, table);
        order.splice(at, 1);
        if (at < imprintFrom) imprintFrom -= 1;
      } else at += 1;
    }
    const unmoved = notesMoved.size ? order.filter(([index]) => !notesMoved.has(paragraphs[index!]!)) : order;
    // Of several in one place, the first is read first.
    for (const plate of [...plates].sort((a, b) => a.page - b.page || byReading(a.box, b.box, this.book.isVertical))) {
      for (const index of plate.words) this.leave("in-picture", paragraphs[index]!);
      if ((plate.isTable && !plate.isLoose) || this.ofNotes.has(plate)) continue;
      // The notes moved are on other pages than what is beside them.
      const near = placeOf(plate, unmoved, this.book, isTitle, imprint);
      const own = near < unmoved.length ? order.indexOf(unmoved[near]!) : order.length;
      const isAfter = own === order.length && imprintFrom >= 0 && paragraphs[order[imprintFrom]![0]!]!.page !== plate.page;
      const at = isAfter ? imprintFrom : own;
      // What is printed before a table, or over it, comes before it.
      const isUnder = (one: Plate): boolean => !!one.isTable && (one.page > plate.page || (one.page === plate.page && byReading(plate.box, one.box, this.book.isVertical) < 0));
      // The notes of a table part it from what follows.
      let from = at;
      while (from > 0 && withTables.has(paragraphs[order[from - 1]![0]!]!)) from -= 1;
      while (from < at && !placed.get(from)?.some(isUnder)) from += 1;
      const under = (placed.get(from) ?? []).findIndex(isUnder);
      if (under >= 0) placed.get(from)!.splice(under, 0, plate);
      else append(placed, at, plate);
    }
    this.report.push(
      ...unmatchedItems(this.book, order.filter(isTitle)),
      ...named.report,
      ...aligned.report,
      ...told("address-broken", "有些網址在印刷分成兩行，未能確定是否完整，所以沒有加連結，請核對", this.opts.autolink === false ? [] : [
        ...order.flatMap((group) => (isTitle(group) ? [] : group)).map((index) => ({ number: pageIn(this.book, index), inlines: paragraphs[index]!.inlines })),
        ...[...this.book.notes.values()].flat().map(({ inlines }) => ({ number: null, inlines })),
      ].flatMap(({ number, inlines }) => brokenAddresses(inlines).map((said) => ({ number, said: `「${said}」` })))),
      ...tailItems(this.book, order, { title: isTitle, opener: (index) => this.openers.has(index), imprint, followed: (at) => placed.has(at) }),
    );
    this.report.push(...unkeptItems(this.book, (index) => this.levels[index]! > 0, imprint, boxes, moved), ...groundItems({ count: boxes.grounded.length, pages: this.printedPages(boxes.grounded.map(({ own }) => own[0]!)), notes: notesUnder.length, notePages: this.printedPages(notesUnder) }, boxes.isGroundDesign), ...pageGroundItems(boxes.onTints, this.book.banners, (pages) => this.numbersOf(pages)), ...this.titleSigns(order.filter(isTitle).flat()), ...unprovenItems(this.book, order.filter(isTitle)));
    let isImprint = false;
    let tableNumber = 0;
    const spacings: Spacing[] = [];
    let isFront = true;
    let lastPage = -1;
    let before: BookPara | null = null;
    const imprintPages = new Set([...imprint].map((index) => paragraphs[index]!.page));
    /** Whether a page is on another spread than the last one, whose pictures have no caption there. */
    const isElsewhere = (page: number): boolean => lastPage >= 0 && this.book.layout.pages[page]?.spread !== this.book.layout.pages[lastPage]?.spread;
    /** The page of a table cut out as a picture, right after which this is. */
    let tablePage: number | null = null;
    const isOffTable = (page: number): boolean => tablePage !== null && tablePage !== page;
    /** Sets the pictures that stand there, and tells where those of a page begin. */
    const plate = (at: number, on?: number): number | null => {
      let from: number | null = null;
      for (const one of placed.get(at) ?? []) {
        const { page, image, caption, isTable } = one;
        // One printed after the imprint is not of it.
        if (isImprint && !imprintPages.has(page) && !imprint.has(order[at]?.[0] ?? -1)) {
          isImprint = false;
          this.closeImprint();
        }
        if (isFront && !isImprint && page !== lastPage) this.endPage();
        if (ends.delete(page)) this.endPage();
        if (page === on && from === null) {
          this.closeOpen();
          from = this.cur?.parts.length ?? 0;
        }
        const own = this.captions.get(one);
        if (own || isElsewhere(page) || isOffTable(page) || (isTable && page !== lastPage)) this.partPictures();
        tablePage = isTable ? page : null;
        this.push(isTable ? tableHtml(image, tableNumber += 1) : imageHtml(image, [], image.alt));
        this.captionLines(own ?? caption);
        this.begins(paragraphs.findIndex((one) => one.page >= page));
        lastPage = page;
        before = null;
      }
      return from;
    };
    const jacket = jacketChapters(this.ofJacket, this.opts.jacket ?? {}, this.opts.language);
    const reading = jacket.filter(({ kind }) => kind === "reading");
    // How to read the book is said before its first chapter, after the prefaces.
    const begins = order.find(([index]) => this.openers.has(index!) && !imprint.has(index!) && !isPreface(titleOf(paragraphs[index!]!)))?.[0];
    order.forEach(([index, ...joined], at) => {
      const para = paragraphs[index!]!;
      if (index === begins) for (const one of reading.splice(0)) this.jacketChapter(one);
      if (this.box !== (this.boxed.get(para) ?? null)) this.closeBox();
      const from = plate(at, para.page);
      if (!imprint.has(index!) && ends.delete(para.page)) this.endPage();
      const level = this.levels[index!]!;
      if (imprint.has(index!) !== isImprint) {
        isImprint = !isImprint;
        if (isImprint) this.openImprint();
        else this.closeImprint();
        before = null;
      }
      if (para.opensPage && !this.isOpenFor(para)) this.closeOpen();
      if (para.opensPage) this.opened = { page: para.page, at: from ?? this.cur?.parts.length ?? 0, isPicture: para.isPicture, isPlate: from !== null, isAfterLast: from !== null && !para.startsPage };
      if (level && titleOf(para)) {
        if (this.openers.has(index!)) isFront = false;
        this.heading([para, ...joined.map((one) => paragraphs[one]!)], level, this.openers.has(index!));
        before = null;
      } else {
        // Before the first chapter each printed page is one of its own, as a title page or a dedication.
        if (!this.box && isFront && !isImprint && para.page !== lastPage && (para.opensPage || para.isPlaced)) this.endPage();
        // No scene ends in an imprint or a caption.
        // Nor where the space is of a quotation or a name set apart.
        const isApart = [before, para].some((one) => one && this.settings.get(one)?.isApart);
        if (before && before.story === para.story && !isImprint && !para.isCaption && !isApart && !this.settings.get(para)?.isAnswered && !partsScenes(para) && !partsScenes(before)) {
          const { blanks } = para;
          spacings.push({ paragraph: index!, blanks, at: excerpt(textOf(para).trim()), chapter: this.pages.length });
          if (blanks && this.opts.sceneBreaks?.includes(index!)) this.push(ADDED_BREAK);
        }
        // Under a picture the chapter before may go on to its end.
        // So may it where print goes on over the page, unless the page begins a part of its own.
        const isLast = this.opened?.isPicture || (this.opened?.isAfterLast && SENTENCE_END.test(textOf(para).trim()));
        if (isLast && !para.isPlaced && !para.startsPage) this.opened = null;
        const captions = this.captions.get(para);
        if (captions || (para.isPicture && (isElsewhere(para.page) || isOffTable(para.page)))) this.partPictures();
        tablePage = null;
        this.paragraph(para, ornaments);
        if (captions) this.captionLines(captions);
        before = para;
      }
      this.begins(index!);
      lastPage = para.page;
    });
    this.closeBox();
    plate(order.length);
    if (isImprint) this.closeImprint();
    this.endPage();
    for (const one of [...jacket.filter(({ kind }) => kind !== "reading"), ...reading]) this.jacketChapter(one);
    this.report.push(...jacketItems(jacket, this.ofJacket));

    const blankLines = unusualBlankLines(spacings);
    if (!this.opts.sceneBreaks) {
      const { paragraphs: all } = this.book;
      const hasSpace = (at: number, side: string): boolean => !!this.settings.get(all[at]!)?.classes.some((name) => name.startsWith(`m-${side}-`));
      this.report.push(...keptBlankLines(blankLines, ({ paragraph }) => (hasSpace(paragraph, "top") && !this.isListed(all[paragraph]!)) || (hasSpace(paragraph - 1, "bottom") && !this.isListed(all[paragraph - 1]!))));
    }
    // One that a model chose is in the book after all.
    const chosen = plates.filter(({ isTable }) => !isTable).map(({ page }) => this.numbersOf([page])[0]);
    this.noteSignsInNotes();
    const alone = this.signs.filter(({ text, page }) => {
      const at = text ? -1 : chosen.indexOf(page);
      if (at >= 0) chosen.splice(at, 1);
      return !text && at < 0;
    });
    if (alone.length) {
      const pages = [...new Set(alone.map(({ page }) => page))];
      this.report.push({
        level: "yellow", code: "picture-between-text", message: `有 ${alone.length} 處文字段落之間有圖，沒有放入 EPUB，請按頁碼核對；如需要，請自行補圖`,
        detail: pages.map((page) => {
          const count = alone.filter((one) => one.page === page).length;
          return `PDF 第 ${page} 頁${count > 1 ? `：${count} 處` : ""}`;
        }).join("\n"),
        pages,
      });
    }
    const among = this.signs.filter(({ text }) => text);
    if (among.length) {
      this.report.push({
        level: "yellow", code: "picture-in-text", message: `有 ${among.length} 處文字中間有小圖，可能代替一個字或符號，EPUB 沒有這些小圖，請核對`,
        detail: among.map(({ page, text, isTitle }) => `PDF 第 ${page} 頁${isTitle ? "標題" : ""}${text}`).join("\n"),
        pages: [...new Set(among.map(({ page }) => page))],
      });
    }
    this.tellSigns(this.wordSigns, "word-pictures", `有 ${this.wordSigns.length} 處文字中間的小圖代替了字或符號，已由 PDF 擷取放回原位，不能搜尋或朗讀；如知道是甚麼字，請自行改成文字`);
    this.tellSigns(this.arrows, "drawn-arrows", `有 ${this.arrows.length} 處文字中間的箭咀在 INDD 是圖形，已寫成符號，請核對`);
    const unsure = this.unsureLines;
    if (unsure.length) {
      this.report.push({
        level: "yellow", code: "underline-unsure", message: `有 ${unsure.length} 段文字的底線較粗，已當作普通底線，不是螢光筆，請核對`,
        detail: unsure.map((para) => excerptOn("page" in para ? (this.printedPages([para as BookPara])[0] ?? null) : null, para)).join("\n"), pages: this.printedPages(unsure.filter((para): para is BookPara => "page" in para)),
      });
    }
    // What follows a page that is a picture starts on the next.
    for (const page of this.pages) placePageBreaks(page, "keep", "");
    const parted = this.pages.map(({ parts }) => parts);
    const join = (): void => { for (const page of this.pages) page.parts = page.parts.filter((part) => part !== PARTED); };
    join();
    classifyPages(this.pages, this.bookTitle);
    this.pages.forEach((page, i) => { page.parts = parted[i]!; });
    pairCaptions(this.pages);
    groupFigures(this.pages);
    join();
    const small = smallPictures(this.book, this.images, plates);
    const names = new PictureNames(fixText(this.bookTitle).text, this.opts.language, this.pageNames);
    for (const page of this.pages) {
      if (page.nav && page.title && page.level <= this.navLevel) names.under(fixText(page.title).text);
      finishPictures(page, small, names);
    }
    this.labelPictures();
    this.tellUnnamed(names.unnamed, plates);
    // Those in the contents have the apostrophes of the text.
    const chapters = this.pages.map(({ untitled: _untitled, parts, title, subnav, ...page }) => ({ ...page, nav: page.nav && page.level <= this.navLevel, title: fixText(title).text, subnav: subnav.map((one) => ({ ...one, title: fixText(one.title).text })), html: parts.join("\n") }));
    const html = chapters.map((one) => one.html).join("");
    const css = [
      usualCss(this.book.usual, this.settings.values(), [...[...this.boxed.keys()].flatMap((para) => this.settings.get(para) ?? []), ...[...this.settings.values()].filter(({ isRuled }) => isRuled)]),
      html.includes(`<u class="${UNDERLINE}"`) ? UNDERLINE_CSS : "",
      boxCss([...this.boxKinds.values(), ...(html.includes("<div class=\"box box-left") ? (["left"] as const) : [])]),
      widthsCss(small.values(), html),
      wordsCss(html),
      notePictureCss(html),
      noteTitleCss(html),
      keptCss(html),
      this.titleSizes.css,
      ...this.titleColours.map((colour, i) => `.title-colour-${i + 1} { color: ${colour}; }\n`),
    ].join("");
    return { chapters, images: [...this.images.values(), ...plates.map(({ image }) => image), ...designs.map(({ image }) => image)], leftOut: this.leftOut, blankLines, dominantFont: this.dominantFont, nav: this.navPlace(), css, report: this.report };
  }

  /** The number of the PDF's page that a picture in the book is on. */
  private numberOf(page: number): number {
    return this.book.print[page + this.book.match.offset]?.number ?? 0;
  }

  /** Tells of the pictures put upright that have no caption in the text, as it lay on its side with them and is drawn in them. */
  private tellUnnamed(unnamed: ReadonlySet<string>, plates: Plate[]): void {
    const own = [...[...this.images].map(([id, image]) => ({ image, page: this.book.pictures.get(id)?.page })), ...plates.map(({ image, page }) => ({ image, page }))];
    const pages = this.numbersOf(own.flatMap(({ image, page }) => (image.isTurned && page !== undefined && unnamed.has(image.href) ? [page] : [])));
    if (pages.length) this.report.push({ level: "yellow", code: "turned-without-caption", message: `有 ${pages.length} 頁的側放圖已轉正，但 INDD 沒有可用的圖說文字（圖說可能畫在圖內），替代文字只有標題和圖號，請自行補上圖說`, detail: pages.map((number) => `PDF 第 ${number} 頁`).join("\n"), pages });
  }

  private tellSigns(own: { page: number; text: string }[], code: string, message: string): void {
    if (own.length) this.report.push({ level: "yellow", code, message, detail: own.map(({ page, text }) => `PDF 第 ${page} 頁${text}`).join("\n"), pages: pagesOf(own.map(({ page }) => page)) });
  }

  private begins(index: number): void {
    // What was left out began none.
    if (this.cur) this.starts[this.pages.length] ??= index;
  }

  /** The list of contents goes where print has it, or else after the pages before the first chapter, that of the book's title among them. */
  private navPlace(): NavPlace {
    const { contents, paragraphs } = this.book;
    const listed = [...contents].map((index) => paragraphs[index]!);
    const isMuci = listed.some((para) => textOf(para).replace(/\s/g, "") === MUCI);
    const from = Math.min(...contents);
    const title = lettersOf(this.bookTitle);
    const before = this.pages.findIndex((page, at) => (listed.length ? this.starts[at]! > from : page.nav && lettersOf(page.title) !== title));
    return { ...(before >= 0 && { before }), ...(isMuci && { name: MUCI }) };
  }

  /** The paragraphs of the imprint, unless someone made a title of one of them. */
  private imprint(): Set<number> {
    const { own, unsure, beside } = findImprint(this.book.paragraphs, (index) => !!this.levels[index] || this.book.contents.has(index));
    if (unsure.length) {
      const pages = this.numbersOf(unsure);
      this.report.push({ level: "yellow", code: "imprint-unsure", message: "找不到可以肯定的版權頁，沒有獨立成章，請核對", detail: pages.map((number) => `PDF 第 ${number} 頁可能是版權頁`).join("\n"), pages });
    }
    if (!own || [...own].some((index) => this.levels[index] || this.book.contents.has(index))) return new Set();
    this.report.push({ level: "green", code: "imprint-chapter", message: "版權頁已獨立成章，並列入目錄", pages: this.printedPages([...own].map((index) => this.book.paragraphs[index]!)) });
    if (beside.length) this.report.push({ level: "yellow", code: "imprint-beside", message: "版權頁旁邊的一頁可能是它的續頁，未能確定，留在原位，請核對", pages: this.numbersOf(beside) });
    return own;
  }

  private openImprint(): void {
    this.endPage();
    const title = imprintTitle(this.opts.language);
    this.cur = { ...this.newPage(title, 1, true), hidden: true };
    this.push(`<h1 class="displaynone" data-source="name">${title}</h1>`);
    this.push("<div class=\"copyright\">");
  }

  /** A chapter of what the jacket says, whose title is print's or is added. */
  private jacketChapter({ kind, title, isPrinted, parts }: JacketChapter): void {
    this.endPage();
    const isUntitled = kind === "other" && !isPrinted;
    this.cur = { ...this.newPage(title, 1, true), hidden: isUntitled };
    this.push(isUntitled ? `<h1 class="displaynone" data-source="name">${title}</h1>` : `<h1>${isPrinted ? title : `<span class="${AUTO}">${title}</span>`}</h1>`);
    // Small letters on a jacket are often all bold, which then marks none of them.
    for (const [at, own] of parts.entries()) {
      const ctx: InlineContext = { ...this.context(), ...usualLook(own), note: () => "" };
      const names = kind === "author" || kind === "translator" ? namesIn(own) : 0;
      own.forEach((para, i) => {
        const { inlines, align } = para;
        const address = ctx.isUnlinked ? null : addressIn(para);
        const classes = [...(align ? [align] : []), ...(align || i < names ? ["indent-0"] : []), ...(at && !i ? ["m-top-2em"] : []), ...(align && i < own.length - 1 ? ["m-bottom-0"] : [])];
        this.push(`<p${classes.length ? ` class="${classes.join(" ")}"` : ""}>${address ? `<a href="${escapeHtml(address)}">${escapeHtml(textOf(para).trim())}</a>` : inlinesHtml(inlines.filter((one) => one.kind !== "graphic"), ctx)}</p>`);
      });
    }
    this.endPage();
  }

  private closeImprint(): void {
    this.push("</div>");
    this.endPage();
  }

  private numbersOf(pages: number[]): number[] {
    const { print, match } = this.book;
    return [...new Set(pages.map((page) => print[page + match.offset]?.number ?? 0))].filter(Boolean).sort((a, b) => a - b);
  }

  private printedPages(paragraphs: BookPara[]): number[] {
    return this.numbersOf(paragraphs.map(({ page }) => page));
  }

  private leave(reason: LeftOut["reason"], para: BookPara): void {
    const notes = notesOf(para).flatMap((id) => this.book.notes.get(id) ?? []);
    for (const one of [para, ...notes]) {
      // An arrow that is drawn is no text of the file.
      const text = textOf({ inlines: typed(one.inlines).filter((run) => run.kind !== "text" || !run.isArrow) }).trim();
      if (text) this.leftOut.push({ reason, text, page: this.book.layout.pages[para.page]!.label });
    }
  }

  /** Puts the imprint last in the book, wherever print has it, and gives where it begins, -1 where there is none. */
  private imprintToEnd(order: number[][], imprint: Set<number>): number {
    const { paragraphs } = this.book;
    const from = order.findIndex(([index]) => imprint.has(index!));
    if (from < 0) return -1;
    if (order.slice(from).some(([index]) => !imprint.has(index!) && !paragraphs[index!]!.isPicture)) {
      this.report.push({ level: "green", code: "imprint-moved", message: "印在書中間或前面的版權頁，已移到書末", pages: this.printedPages([...imprint].map((index) => paragraphs[index]!)) });
    }
    const own = order.filter(([index]) => imprint.has(index!));
    order.splice(0, order.length, ...order.filter(([index]) => !imprint.has(index!)), ...own);
    return order.length - own.length;
  }

  /** Moves the typed notes that no mark in the text refers to, to the end of their chapter. */
  private notesToEnd(order: number[][], imprint: Set<number>, ends: ReadonlySet<number>): void {
    const { paragraphs } = this.book;
    const isLoose = ([index]: number[]): boolean => !!paragraphs[index!]!.isLooseNote && !this.levels[index!];
    for (const own of order.filter(isLoose)) {
      const from = order.indexOf(own);
      const next = order.findIndex(([index], at) => at > from && (imprint.has(index!) || this.openers.has(index!) || ends.has(paragraphs[index!]!.page)));
      // What stands above the title on the page it opens is of its chapter.
      const at = (one: number): BookPara => paragraphs[order[one]![0]!]!;
      let to = next;
      while (to > from + 1 && !at(to).opensPage && at(to - 1).page === at(next).page && (at(to - 1).isPicture || textOf(at(to - 1)).length <= EYEBROW_CHARS)) to -= 1;
      if (next >= 0 && !at(to).opensPage) to = next;
      order.splice(from, 1);
      order.splice(next < 0 ? order.length : to - 1, 0, own);
    }
  }

  /** Joins the two paragraphs of one title, as a chapter's number and its name. */
  private joinNumbers(order: number[][]): number[][] {
    const { paragraphs } = this.book;
    const out: number[][] = [];
    const taken = new Set<number>();
    order.forEach(([index], at) => {
      if (taken.has(index!)) return;
      const level = this.levels[index!]!;
      const own = [index!];
      const titles = order.slice(at + 1, at + 1 + NUMBER_REACH).flatMap(([one]) => (this.levels[one!] ? [one!] : []));
      // The number of a section is a title of its own, whatever title comes soon after.
      const near = isNumber(titleOf(paragraphs[index!]!)) && !this.book.parted?.has(index!) && !this.book.sections.has(index!) ? titles.find((one) => titleOf(paragraphs[one]!)) : undefined;
      // One with a number of its own is the next title, unless the list of contents has the two as one.
      const next = this.book.joined.get(index!) ?? (near !== undefined && !isNextTitle(titleOf(paragraphs[index!]!), titleOf(paragraphs[near]!)) ? near : undefined);
      if (level && next !== undefined && this.levels[next] === level && paragraphs[next]!.page - paragraphs[index!]!.page <= 1 && !isNumber(titleOf(paragraphs[next]!))) {
        // A name such as ／德國 comes after the one it is set over.
        if (SECOND_NAME.test(titleOf(paragraphs[index!]!))) own.unshift(next);
        else {
          // A sign between the two is of the title too.
          const all = chainFrom(this.book.joined, next);
          own.push(...(next === near ? titles.slice(0, titles.indexOf(near)) : []), ...all.filter((one) => this.levels[one] === level));
        }
        for (const one of own) taken.add(one);
      }
      out.push(own);
    });
    return out;
  }

  /**
   * The headings that start a page: those of a level chosen for it, and one over such a heading, which would end the page
   * before otherwise. One with nothing between it and the one over it goes on with that: a subtitle printed on the page of
   * its title, or the first of a part whose name starts no page by its own level.
   */
  private openersOf(order: number[][]): Set<number> {
    const { paragraphs } = this.book;
    const isHeading = ([index]: number[]): boolean => this.levels[index!]! > 0 && titleOf(paragraphs[index!]!) !== "" && !this.isSection(index!);
    const headings = order.flatMap((one, at) => (isHeading(one) ? [{ at, index: one[0]!, level: this.levels[one[0]!]! as Level }] : []));
    const out = new Set<number>();
    for (const [i, { index, level }] of [...headings.entries()].reverse()) {
      const end = headings.findIndex((one, at) => at > i && one.level <= level);
      if (this.splitLevels.has(level) || headings.slice(i + 1, end < 0 ? undefined : end).some((one) => out.has(one.index))) out.add(index);
    }
    /** A title page is of the whole book, not of what comes first in it. */
    const isBookTitle = (i: number): boolean => i === 0 && (lettersOf(titleOf(paragraphs[headings[0]!.index]!)) === lettersOf(this.bookTitle) || headings.every(({ level }, at) => !at || level !== headings[0]!.level));
    headings.forEach(({ at, index, level }, i) => {
      const over = headings[i - 1];
      if (!over || over.level >= level || order.slice(over.at + 1, at).some(([one]) => !paragraphs[one!]!.isPicture)) return;
      const last = order[over.at]!.at(-1)!;
      if (paragraphs[last]!.page === paragraphs[index]!.page || (!this.splitLevels.has(over.level) && !isBookTitle(i - 1))) out.delete(index);
    });
    return out;
  }

  /** The drawings that part scenes: the same small shape over and over, alone on its line. */
  private ornaments(): Set<BookPara> {
    const alike = new Map<string, BookPara[]>();
    const { paragraphs } = this.book;
    paragraphs.forEach((para, index) => {
      const { inlines } = para;
      const shapes = inlines.flatMap((one) => (one.kind === "graphic" ? [one.ornament] : one.kind === "text" && one.isArrow ? [one.ornament ?? null] : []));
      // In a frame of its own, only between paragraphs there.
      const isWithin = !para.isPlaced || [paragraphs[index - 1], paragraphs[index + 1]].every((one) => one?.story === para.story);
      if (!isWithin || !shapes.length || shapes.includes(null) || inlines.some((one) => one.kind === "graphic" && one.isFigure) || textOf({ inlines: inlines.filter((one) => one.kind !== "text" || !one.isArrow) }).trim() || inlines.some(({ kind }) => kind === "note")) return;
      const key = shapes.join();
      append(alike, key, para);
    });
    return new Set([...alike.values()].filter((same) => same.length >= ORNAMENT_USES).flat());
  }

  /** Settles the numbers of the notes, and which titles start a file for them to begin again in. */
  private numberNotes(order: number[][]): void {
    const { paragraphs, typedNumbers, print, match } = this.book;
    const { shown, opens, report } = numberNotes(noteMarks(order, paragraphs, typedNumbers, print, match.offset, (at) => [1, 2].includes(this.levels[order[at]![0]!]!) && !this.isSection(order[at]![0]!)), {
      opensFile: (at) => this.openers.has(order[at]![0]!),
      canOpen: (at) => { const index = order[at]![0]!; return this.levels[index] === 2 && !this.isSection(index) && paragraphs[index]!.opensPage && titleOf(paragraphs[index]!) !== ""; },
      numbersOf: (own) => this.printedPages(own), paragraphs,
    });
    for (const [id, n] of shown) this.shownNumbers.set(id, n);
    for (const at of opens) this.openers.add(order[at]![0]!);
    this.report.push(...report);
  }

  private context(isHeading = false): InlineContext {
    return { dominantFont: this.dominantFont, isFangsongUsual: this.isFangsongUsual, isBoldUsual: this.isBoldUsual, isUnlinked: this.opts.autolink === false, pangu: this.opts.pangu, note: (id) => this.footnotes.ref(id), picture: ({ id, inLine }) => (inLine && this.images.has(id) ? wordPicture(this.images.get(id)!.href, wordName(this.opts.language), inLine) : ""), isHeading };
  }

  /** The paragraphs of a note, without the number it was typed with unless that is gone already. */
  private note(paragraphs: StoryPara[], isBare: boolean): string[] {
    const ctx: InlineContext = { ...this.context(), note: () => "" };
    // The number InDesign draws before a note is the note's, which the EPUB sets itself.
    const own = ({ inlines, look }: StoryPara, i: number): Inline[] => (!i && look.mark?.kind === "number" ? typed(inlines) : i || isBare ? inlines : this.withoutNumber(inlines));
    for (const para of paragraphs) this.noteUnderlines(para);
    return paragraphs.flatMap((para, i) => [
      inlinesHtml(own(para, i), ctx).replaceAll("<br/>", " "),
      ...this.picturesIn(para).map(notePicture),
    ]).filter(Boolean);
  }

  /** Finds the pictures beside the notes of a page, which belong to one of them and not to the text. */
  private picturesToNotes(): void {
    const { paragraphs, pictures } = this.book;
    const own = paragraphs.flatMap((para, index) => {
      const graphic = para.isPicture && para.isPlaced && !paragraphs[index + 1]?.isCaption ? pictures.get(para.inlines.flatMap((one) => (one.kind === "graphic" ? one.id : []))[0] ?? "") : undefined;
      const image = graphic && this.images.get(graphic.id);
      return image && graphic.pages.length === 1 ? [{ page: graphic.page, box: graphic.box, address: image.code, image, of: para as BookPara | Plate }] : [];
    });
    for (const plate of this.opts.plates ?? []) if (!plate.isTable && !plate.isFull && !plate.caption.length) own.push({ page: plate.page, box: plate.box, address: plate.image.code, image: plate.image, of: plate });
    const { notes, unsure } = notesOfPictures(this.book, own);
    for (const [{ image, of }, id] of [...notes].sort(([a], [b]) => a.box.y0 - b.box.y0)) {
      append(this.inNotes, id, image);
      this.ofNotes.add(of);
    }
    this.report.push(...notePictureItems(this.book, unsure));
  }

  private picturesIn({ inlines }: Pick<StoryPara, "inlines">): ImageRef[] {
    return inlines.flatMap((one) => (one.kind === "graphic" && !one.inLine ? (this.images.get(one.id) ?? []) : []));
  }

  private withoutNumber(inlines: Inline[]): Inline[] {
    const text = runsOf({ inlines });
    const number = TYPED_NUMBER.exec(text)?.[0];
    // All of a text such as "3." would be gone.
    if (!number || number.length === text.length) return inlines;
    this.leftOut.push({ reason: "note-number", text: number.trim(), page: null });
    return replaced(inlines, 0, number.length);
  }

  private spaced(text: string): string {
    return this.opts.pangu ? panguSpace(text, this.opts.pangu) : text;
  }

  /** Whether a title is the number of a section, which is neither in the contents nor starts a page, unless someone put it at the top. */
  private isSection(index: number): boolean {
    return this.book.sections.has(index) && !this.book.joined.has(index) && this.levels[index]! > 1;
  }

  private heading(all: BookPara[], level: Level, isOpener: boolean): void {
    // A sign on a line of its own only parts the others, as the space between them does.
    const paragraphs = all.filter(titleOf);
    const at = paragraphs.map((para) => this.book.paragraphs.indexOf(para));
    const gaps = at.map((index) => this.book.gaps.get(index));
    for (const para of all) if (!titleOf(para)) this.leftOut.push({ reason: "title-ornament", text: textOf(para), page: this.book.layout.pages[para.page]!.label });
    const title = this.spaced(this.navNames.get(this.book.paragraphs.indexOf(all[0]!)) ?? oneGap(joinedTitle(paragraphs.map((para, i) => ({ text: titleOf(para), gap: gaps[i] })))));
    let id = "";
    if (isOpener) {
      this.closeBox();
      const eyebrow = this.eyebrow(paragraphs[0]!);
      this.endPage();
      this.cur = this.newPage(title, level as Chapter["level"], true);
      this.cur.parts.push(...eyebrow);
    } else {
      this.anchors += 1;
      id = ` id="nav${this.anchors}"`;
      if (level <= this.navLevel && (!this.isSection(at[0]!) || (this.opts.isSignedInNav && this.book.signedTitles.has(at[0]!)))) this.page().subnav.push({ id: id.slice(5, -1), title, level });
    }
    // A number may be on such a page and its name on the next, and one page may have two titles, but goes in once.
    const own = paragraphs.map((para) => this.designs.get(para));
    const designs = new Set(own.flatMap((one) => (one && !this.placed.has(one) ? [one] : [])));
    const isSeen = own.every((one) => one && designs.has(one));
    // One in the picture of its page has its signs seen there.
    if (!isSeen) {
      this.enter(paragraphs[0]!);
      for (const para of paragraphs) this.noteSigns(para, true);
    }
    const align = this.titleAligns.has(at[0]!) ? this.titleAligns.get(at[0]!)! : paragraphs[0]!.align;
    // A number and its name may each have a colour of its own.
    const colours = paragraphs.map((para) => this.colourClass(para));
    const isOne = colours.every((name) => name === colours[0]);
    const inner = paragraphs.map((para, i) => {
      const html = inlinesHtml(para.inlines.map((one) => (one.kind === "text" ? { ...one, text: closedUp(one.text) } : one)), this.context(true));
      return isOne || !colours[i] ? html : `<span class="${colours[i]}">${html}</span>`;
    }).reduce((title, part, i) => title + (gaps[i] ? `<span class="${AUTO}">${gaps[i]}</span>` : gaps[i] ?? (wholeLines(paragraphs[i - 1]!) ? "<br/>" : gapAfter(titleOf(paragraphs[i - 1]!), titleOf(paragraphs[i]!)))) + part);
    const classes = [align, isOne && colours[0], isSeen ? "displaynone" : this.titleSizes.classOf(at[0]!)].filter(Boolean).join(" ");
    this.push(`<h${level}${isSeen ? "" : id}${classes ? ` class="${classes}"` : ""}>${inner}</h${level}>`);
    // One in the picture of its page is seen there.
    if (!isSeen) for (const image of all.flatMap((para) => this.picturesIn(para))) this.push(imageHtml(image, [], image.alt));
    for (const design of designs) {
      this.placed.add(design);
      // What is not seen is nowhere to go to.
      this.picture(design, isSeen && design === own[0] ? id : "", this.saidIn(design, at, designs.size > 1 ? "" : title));
    }
  }

  /** All that the picture of a page has to read: its titles, `title` being those at `at`, then its other words. */
  private saidIn({ titles, words }: Opener, at: number[], title: string): string {
    const { paragraphs } = this.book;
    const others = titles.filter((index) => !title || !at.includes(index)).map((index) => titleOf(paragraphs[index]!));
    return fixText([title, ...others, ...words.map((index) => textOf(paragraphs[index]!))].map((said) => said.replace(/\s+/g, (gap) => (gap.includes("\u3000") ? "\u3000" : " ")).trim()).filter(Boolean).join("\u3000")).text;
  }

  /** Sets the picture of a page under its title. */
  private picture({ image, pages }: Opener, id: string, alt: string): void {
    this.push(`<div class="figure"${id}>`);
    this.push(imageHtml(image, [], ""));
    this.pageNames.set(image.href, alt);
    this.push("</div>");
    this.push(pageBreakAt(pages[0]!));
  }

  /** The class for the colour of a title, if it has one that can be read. */
  private colourClass(para: BookPara): string {
    const colour = titleColour(para, this.book);
    if (!colour) return "";
    if (!this.titleColours.includes(colour)) this.titleColours.push(colour);
    return `title-colour-${this.titleColours.indexOf(colour) + 1}`;
  }

  /** Takes back what is set above a title on the page it opens: pictures, and short lines such as the name of a place. */
  private eyebrow({ page }: BookPara): string[] {
    const { cur, opened } = this;
    if (!cur || !opened || opened.page !== page || (opened.at === 0 && !opened.isPlate)) return [];
    const above = cur.parts.slice(opened.at);
    const lines = above.filter((html) => !/<img|^<p class="caption"/.test(html));
    if (lines.length > EYEBROW || lines.some((html) => html.replace(/<[^>]*>/g, "").length > EYEBROW_CHARS) || above.some((html) => /noteref|<h|<\/?(?:[ou]l|li|div)\b/.test(html))) return [];
    const own = cur.parts.splice(opened.at);
    // A page that a picture began has nothing else.
    if (!cur.parts.length) this.cur = null;
    return own;
  }

  /** The number of the PDF's page on which a letter of a paragraph is, which may go on over the page. */
  private numberAt(para: BookPara, letter: number): number {
    const { print, match } = this.book;
    return print[pageAt(print, para, letter) ?? para.page + match.offset]?.number ?? 0;
  }

  /** Whether a shape drawn by a paragraph may stand for a sign: not a speck, nor a drawing far larger than its letters on a page whose picture is in the book. */
  private mayBeSign(look: string, para: BookPara): boolean {
    const size = para.size ?? this.book.usual.size;
    const [width = 0, height = 0] = look.split("|").slice(1).map(Number);
    if (Math.max(width, height) < SPECK * size) return false;
    return Math.min(width, height) <= FAR_LARGER * size || !this.opts.plates?.some(({ page }) => page === para.page);
  }

  /** Keeps a picture out of the box of the one before it, whose caption is not its own. */
  private partPictures(): void {
    if (isPicture(this.cur?.parts.at(-1))) this.push(PARTED);
  }

  /** Sets each name over its own picture, once the pictures side by side are in one box. */
  private labelPictures(): void {
    const own = [...(this.opts.labels?.of ?? [])].map(([id, inlines]) => ({ src: `src="../${this.images.get(id)!.href}"`, html: keptWithNext(`<p class="align-center">${inlinesHtml(inlines, this.context())}</p>`) }));
    if (own.length) for (const page of this.pages) page.parts = page.parts.flatMap((part) => [...own.filter(({ src }) => part.includes(src)).map(({ html }) => html), part]);
  }

  private captionLines(captions: number[]): void {
    for (const index of captions) {
      const para = this.book.paragraphs[index]!;
      this.noteUnderlines(para);
      this.push(`<p class="caption">${inlinesHtml(para.inlines, { ...this.context(), isCaption: true })}</p>`);
    }
  }

  private noteSigns(para: BookPara, isTitle: boolean): void {
    const text = textOf(para).trim();
    if (para.drawn?.some((look) => this.looks.get(look)!.size < OFTEN && this.mayBeSign(look, para))) {
      const said = text.replace(/\s+/g, " ");
      this.signs.push({ page: this.printedPages([para])[0] ?? 0, text: `「〔圖〕${said.slice(0, 2 * AROUND)}${said.length > 2 * AROUND ? "⋯⋯" : ""}」`, isTitle });
    }
    const isMissing = (one?: Inline): boolean => one?.kind === "graphic" && !this.images.has(one.id);
    // The shapes of one drawing follow each other.
    const missing = para.inlines.flatMap((one, i) => (isMissing(one) && !isMissing(para.inlines[i - 1]) ? [i] : []));
    if (missing.length && !text) this.signs.push({ page: this.printedPages([para])[0] ?? 0, text, isTitle });
    else for (const i of missing) this.signs.push({ ...this.around(para, i, "〔圖〕"), isTitle });
    para.inlines.forEach((one, i) => {
      if (one.kind === "text" && one.isArrow) this.arrows.push(this.around(para, i, one.text));
      else if (one.kind === "graphic" && one.inLine && !isMissing(one)) this.wordSigns.push({ ...this.around(para, i, "〔圖〕"), ...this.printedOn(one.id) });
    });
  }

  /** The page that a picture among words is cut out of, as a note may be on the page after its mark. */
  private printedOn(id: string): { page: number } | undefined {
    const one = this.book.pictures.get(id);
    return one && { page: this.numberOf(one.page) };
  }

  /** A letter drawn as a shape within a note, told of by the page its mark is on where it is not in the book. */
  private noteSignsInNotes(): void {
    for (const para of this.book.paragraphs) {
      for (const own of notesOf(para).flatMap((id) => this.book.notes.get(id) ?? [])) {
        own.inlines.forEach((one, i) => {
          if (one.kind !== "graphic") return;
          const told = { page: this.printedPages([para])[0] ?? 0, text: `註文${aroundIn(own, i, "〔圖〕")}` };
          if (this.images.has(one.id)) {
            if (one.inLine) this.wordSigns.push({ ...told, ...this.printedOn(one.id) });
          } else if (own.inlines[i - 1]?.kind !== "graphic" && textOf(own).trim()) this.signs.push({ ...told, isTitle: false });
        });
      }
    }
  }

  /** Where something stands among the words of a paragraph, by those on either side. */
  private around(para: BookPara, i: number, sign: string): { page: number; text: string } {
    return { page: this.numberAt(para, lettersOf(textOf({ inlines: para.inlines.slice(0, i) })).length), text: aroundIn(para, i, sign) };
  }

  /** The short lines set apart by their size over smaller text, that no one made a title of: they are set bold, as their size is not kept. */
  private largerLines(): Set<BookPara> {
    const { paragraphs, infos, contents } = this.book;
    const { size: body } = bodyLook(infos);
    const first = this.levels.findIndex((level) => level > 0);
    const isLarge = (at: number): boolean => !this.levels[at] && (paragraphs[at]?.size ?? 0) >= body * HEAD_SIZE;
    if (first < 0) return new Set();
    return new Set(paragraphs.filter((para, at) => {
      if (at <= first || !isLarge(at) || isLarge(at - 1) || isLarge(at + 1)) return false;
      const next = paragraphs[at + 1];
      if (contents.has(at) || para.table !== null || para.isPicture || para.isCaption || !next || next.isPicture || next.page - para.page > 1) return false;
      const text = textOf(para).trim();
      return text !== "" && text.length <= TITLE_CHARS && !text.includes("\n");
    }));
  }

  private noteUnderlines(para: StoryPara): void {
    if (para.inlines.some((one) => one.kind === "text" && one.marks.underline === "unsure")) this.unsureLines.push(para);
  }

  private paragraph(para: BookPara, ornaments: Set<BookPara>): void {
    this.enter(para);
    this.noteUnderlines(para);
    const text = textOf(para).trim();
    if (ornaments.has(para)) {
      this.push(ADDED_BREAK);
      return;
    }
    const own = this.together.get(para);
    const pictures = this.picturesIn(para).map((image) => imageHtml(image, [], image.alt));
    const isEmpty = !text && !para.inlines.some(({ kind }) => kind === "note");
    if (own && (!isEmpty || pictures.length) && !this.isOpenFor(para)) this.begin(own);
    // In an item of a list they are under its words.
    const inItem = own && this.open?.list && !isEmpty ? pictures.splice(0).join("") : "";
    // They are within the box their paragraph is in.
    if (own && this.isOpenFor(para) && !this.open?.list) this.page().parts.push(...pictures);
    else for (const picture of pictures) this.push(picture);
    if (!isEmpty || !para.isPicture) this.noteSigns(para, false);
    if (isEmpty) return;
    if (partsScenes(para)) {
      this.push(`<p class="star">${isSceneBreak(text) && !para.inlines.some(({ kind }) => kind === "note") ? SCENE_BREAK : inlinesHtml(para.inlines, this.context())}</p>`);
      return;
    }
    const setting = this.settings.get(para);
    const label = setting?.label;
    const html = (inlines: Inline[]): string => {
      const labelled = label ? withLabel(inlines, label) : inlines;
      // Another label than a name has its tab and its spaces seen to.
      const said = label && label.kind !== "name" ? labelled : withoutSpaces(withTab({ ...para, inlines: labelled }), setting?.spaces ?? 0);
      return inlinesHtml(said, { ...this.context(), isAllBold: this.heads.has(para), isCaption: para.isCaption });
    };
    if (own && this.open?.list) {
      const size = setting?.classes.find((name) => name.startsWith("font-"));
      this.page().parts.push(this.open.list.push(para, (inlines): string => (size ? `<span class="${size}">${html(inlines)}</span>` : html(inlines)) + inItem));
      return;
    }
    const classes = para.isCaption ? ["caption"] : own ? inBox(setting!.classes, para === own[0], para === own.at(-1)) : (setting?.classes ?? (para.align ? [para.align] : []));
    const line = classes.length ? `<p class="${classes.join(" ")}">${html(withMark(para))}</p>` : `<p>${html(withMark(para))}</p>`;
    if (!own) this.closeOpen();
    const { parts } = this.page();
    // Where words or a picture are from stays on the page of these.
    if (setting && parts.length && isSource(para, setting)) parts.push(keptWithNext(parts.pop()!));
    parts.push(line);
  }

  /** Moves notes right after a paragraph, and gives where that is. */
  private moveAfter(order: number[][], notes: BookPara[], anchor: BookPara): number {
    const at = (para: BookPara): number => order.findIndex(([index]) => this.book.paragraphs[index!] === para);
    const moved = notes.map((note) => order.splice(at(note), 1)[0]!);
    const place = at(anchor);
    order.splice(place + 1, 0, ...moved);
    return place;
  }

  /** Puts the notes printed under the ground of a text, which are not on it, after the text. */
  private notesUnder(grounded: BookBoxes["grounded"], order: number[][]): void {
    for (const { own, notes } of grounded) this.moveAfter(order, notes, own.at(-1)!);
  }

  /** Puts the notes whose numbers are in the picture of a table right after it, in the box it is in. */
  private notesAfter(tableNotes: { index: number; notes: BookPara[] }[], order: number[][]): void {
    const { paragraphs } = this.book;
    for (const { index, notes } of tableNotes) {
      const at = this.moveAfter(order, notes, paragraphs[index]!);
      const [before, after] = [order[at - 1], order[at + 1 + notes.length]].map((one) => one && this.boxed.get(paragraphs[one[0]!]!));
      if (before && before === after) for (const note of notes) this.boxed.set(note, before);
    }
    const all = tableNotes.flatMap(({ notes }) => notes);
    if (all.length) this.report.push({ level: "yellow", code: "table-notes", message: `有 ${all.length} 段註文的註號在表格圖內，不能連結，已連同號碼放在表格之後，請核對`, pages: this.printedPages(all) });
  }

  /** Opens the list or the box of some paragraphs. */
  private begin(own: BookPara[]): void {
    this.closeOpen();
    if (own[0]!.look.mark) {
      this.open = { own, list: new MarkedList(own, this.book.usual.size) };
      return;
    }
    // The sheet has a ground in a quote, which print has only under one that is shaded.
    this.page().parts.push(`<div class="${own.some(({ look }) => look.isShaded) ? "quote" : "box box-left"}${isLongBox(own) ? " long-box" : ""}">`);
    this.open = { own };
  }

  /** Tells of the signs InDesign draws before titles, which are no lists. */
  private titleSigns(titles: number[]): ReportItem[] {
    const signed = titles.map((index) => this.book.paragraphs[index]!).filter(({ look }) => look.mark?.kind === "bullet");
    if (!signed.length) return [];
    const signs = [...new Set(signed.map(({ look }) => look.mark!.text))].join("、");
    return [{ level: "green", code: "title-signs-dropped", message: `有 ${signed.length} 個標題前面的裝飾符號「${signs}」沒有放入 EPUB`, pages: this.printedPages(signed) }];
  }

  /** Works out how each paragraph of the text is set apart, and which of them make a list. */
  private setting(order: number[][], imprint: Set<number>, isTitle: (one: number[]) => boolean): BookBoxes {
    const { paragraphs, usual } = this.book;
    const runs: BookPara[][] = [];
    let run: BookPara[] = [];
    for (const one of order) {
      const para = paragraphs[one[0]!]!;
      if (isTitle(one) || imprint.has(one[0]!) || para.isPicture || para.isCaption || para.table !== null || partsScenes(para)) run = [];
      else {
        // An editor's sign takes the place of the space.
        if (this.opts.sceneBreaks?.includes(one[0]!)) run = [];
        if (!run.length) runs.push(run);
        run.push(para);
      }
    }
    this.settings = settingsOf(runs, usual, new Set((this.opts.designs ?? []).flatMap(({ pages }) => pages)));
    const first = order.findIndex(isTitle);
    setTitlePages(this.book, order.slice(0, Math.max(0, first)).flatMap(([index]) => (imprint.has(index!) ? [] : [paragraphs[index!]!])), this.bookTitle, this.settings);
    // Titles within a chapter may be in a box, and pictures do not part one.
    const inChapters: { title: BookPara | null; own: BookPara[] }[] = [{ title: null, own: [] }];
    let isImprint = false;
    for (const one of order) {
      const para = paragraphs[one[0]!]!;
      if (imprint.has(one[0]!) !== isImprint) {
        isImprint = !isImprint;
        inChapters.push({ title: null, own: [] });
      }
      if (isImprint) inChapters.at(-1)!.own.push(para);
      else if (this.openers.has(one[0]!)) inChapters.push({ title: para, own: [] });
      else if (!para.isPicture && !para.isCaption) inChapters.at(-1)!.own.push(para);
    }
    const titles = new Set(paragraphs.filter((_, index) => this.levels[index]! > 0));
    const boxes = boxesOf(this.book, inChapters, (para) => titles.has(para));
    // Within an imprint one sets some of it apart, as the record of the library, and none that is around it all does.
    const ofImprint = new Set([...imprint].map((index) => paragraphs[index]!));
    const isPart = (own: BookPara[]): boolean => boxes.kinds.get(own) !== "ground" && [...ofImprint].some((para) => !own.includes(para) && textOf(para).trim());
    boxes.made = [...boxes.made.filter((own) => !ofImprint.has(own[0]!) || isPart(own)), ...boxes.titled];
    for (const { labels, caption } of this.opts.unplaced ?? []) if (labels.length) {
      const words = new Set([...labels, ...caption].map((index) => paragraphs[index]!));
      // The words of a picture that is not there end the box around it, but do not part one that goes on.
      for (const own of boxes.made) {
        const from = own.findIndex((para) => words.has(para));
        if (from > 0 && own.slice(from).every((para) => words.has(para))) own.splice(from);
      }
    }
    for (const own of boxes.made) {
      for (const para of own) this.boxed.set(para, own);
      if (own.some((para) => para.isPicture)) this.pictured.add(own);
      setInBox(own, this.settings, (para) => titles.has(para));
    }
    // It is under the end of the piece before.
    for (const para of paragraphs) if (para.isLabel) this.settings.get(para)?.classes.push("m-top-2em", KEPT);
    for (const para of paragraphs) if (para.isOverPicture) this.settings.get(para)?.classes.push(KEPT);
    this.boxKinds = boxes.kinds;
    // A picture and its caption are in the box that goes on after them.
    let last: BookPara[] | null = null;
    let between: BookPara[] = [];
    const notes = new Set(boxes.grounded.flatMap((one) => one.notes));
    for (const para of order.map(([index]) => paragraphs[index!]!)) {
      if (notes.has(para)) continue;
      const own = this.boxed.get(para);
      if (!own && last && (para.isPicture || para.isCaption)) {
        between.push(para);
        continue;
      }
      if (own && own === last) for (const one of between) {
        this.boxed.set(one, own);
        if (one.isPicture) this.pictured.add(own);
      }
      last = own ?? null;
      between = [];
    }
    for (const same of runs) {
      let own: BookPara[] = [];
      for (const para of same) {
        const isMarked = para.look.mark !== null;
        if (own.length && (own[0]!.story !== para.story || (own[0]!.look.mark !== null) !== isMarked)) own = [];
        // The line beside it may be that of its box.
        if (!isMarked && (!this.settings.get(para)!.isRuled || ["left", "lines"].includes(this.boxKinds.get(this.boxed.get(para)!)!))) {
          own = [];
          continue;
        }
        own.push(para);
        this.together.set(para, own);
      }
    }
    return boxes;
  }

  private isListed(para: BookPara): boolean {
    return para.look.mark !== null && this.together.has(para);
  }

  private isOpenFor(para: BookPara): boolean {
    return this.open !== null && this.open.own === this.together.get(para);
  }

  private closeOpen(): void {
    const { open } = this;
    this.open = null;
    if (open) this.page().parts.push(open.list ? open.list.close() : "</div>");
  }

  /** Opens the box print has a paragraph in, unless it is open. */
  private enter(para: BookPara): void {
    const own = this.boxed.get(para);
    if (!own || this.box === own) return;
    const kind = this.boxKinds.get(own)!;
    this.push(`<div class="box${kind === "ground" ? "" : ` box-${kind}`}${isLongBox(own) || this.pictured.has(own) ? " long-box" : ""}">`);
    this.box = own;
  }

  private closeBox(): void {
    this.closeOpen();
    if (this.box) this.page().parts.push("</div>");
    this.box = null;
  }

  private push(html: string): void {
    this.closeOpen();
    this.page().parts.push(html);
  }

  private page(): Page {
    this.cur ??= this.newPage("", 1, false);
    return this.cur;
  }

  private newPage(title: string, level: Chapter["level"], nav: boolean): Page {
    return { title, untitled: !nav, level, nav, isFrontMatter: !nav && !this.pages.some((page) => page.nav && !page.hidden), parts: [], subnav: [], hidden: false, pageClass: "main" };
  }

  private endPage(): void {
    if (!this.cur) return;
    this.closeBox();
    this.footnotes.flush(chapterFile(this.pages.length), this.cur.parts);
    this.pages.push(this.cur);
    this.cur = null;
    this.opened = null;
  }
}

/** The classes that are left to a paragraph in a box, which has margins of its own. */
const inBox = (classes: string[], isFirst: boolean, isLast: boolean): string[] => classes.filter((name) => (SPACE.test(name) || name.startsWith("align-")) && !(isFirst && name.startsWith("m-top")) && !(isLast && name.startsWith("m-bottom")));

/** The runs with so many spaces less before each line, which the place of the paragraph stands for. */
const withoutSpaces = (inlines: Inline[], spaces: number): Inline[] =>
  (spaces ? inlines.map((one, i) => (one.kind === "text" && inlines[i - 1]?.kind === "break" ? { ...one, text: one.text.replace(new RegExp(`^\\u3000{1,${spaces}}`), "") } : one)) : inlines);

/** The runs with the first tab as a wide space, which keeps a name or a date apart from what it stands beside. */
function withTab({ inlines, tab }: StoryPara): Inline[] {
  if (tab === undefined) return inlines;
  const text = textOf({ inlines: typed(inlines) });
  const label = text.slice(0, tab).trim();
  // A tab within a sentence or after an initial is only a space.
  if (!label || label.length > TAB_LABEL || /(?:^|\s)[A-Z]\.$/.test(label) || !text.slice(tab).trim()) return inlines;
  let start = 0;
  return inlines.map((one) => {
    if (one.kind === "text" && one.isAuto) return one;
    const at = tab - start;
    start += textOf({ inlines: [one] }).length;
    return one.kind === "text" && at >= 0 && one.text[at] === " " ? { ...one, text: `${one.text.slice(0, at)}\u3000${one.text.slice(at + 1).trimStart()}` } : one;
  });
}

/** What stands over a title is no sentence. */
const SENTENCE_END = /[。．！？!?⋯…][」』”’）)]*$/;

/** One or two asterisks alone on a line part scenes in print, where Word's rules ask for three. */
const SINGLE_MARK = /^[*＊✽❋●○◯•‧]{1,2}$/;

const partsScenes = (para: StoryPara): boolean => {
  const text = textOf(para).trim();
  return isSceneBreak(text) || isOrnament(text) || SINGLE_MARK.test(text);
};


function isMostlyBold(paragraphs: StoryPara[]): boolean {
  let bold = 0;
  for (const { inlines } of paragraphs) for (const one of inlines) if (one.kind === "text") bold += one.marks.bold ? one.text.length : -one.text.length;
  return bold > 0;
}

/** What of the look of some text is that of most of it, and so is not told of its parts. */
function usualLook(paragraphs: StoryPara[]): Pick<InlineContext, "isFangsongUsual" | "isBoldUsual"> & { dominantFont: FontClass } {
  const usual = fontOfAll(paragraphs) ?? "m";
  return { dominantFont: usual === "f" ? "m" : usual, isFangsongUsual: usual === "f", isBoldUsual: isMostlyBold(paragraphs) };
}
