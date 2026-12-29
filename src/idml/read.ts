import type { NoteTitle } from "../build/footnotes.js";
import type { PdfPictures, PdfSource } from "../tables/pdf.js";
import type { ParaInfo, ReportItem } from "../types.js";
import { runningLines } from "./capture.js";
import { byLook } from "./repeats.js";
import { CAPTION_GAP, byCaption, captionOf, isShort, resetPictures, wayOf, shownImages, sortPictures, strayPictures, type SkippedPicture, type Stray } from "./pictures.js";
import { linkTypedNotes } from "./foot.js";
import { findImprint, imprintOf, namedIn, type Named } from "./imprint.js";
import { jacketTexts, type JacketStory, type JacketText } from "./jacket.js";
import { boxesOf } from "./boxes.js";
import { printedBoxes, type PrintedBox } from "./print-boxes.js";
import { boxedAmong, partsOf, settleLooseTitles, titleGroups, type BookPart, type TitleGroup } from "./title-groups.js";
import { LARGER, PROSE, TITLE_CHARS, authorAt, bodyLook, isEntry, isNumber, isTitleStyle, printedContents, suggestTitles, type Entry, type Titles } from "./headings.js";
import { diagramsIn, SAID, type Diagram } from "./diagrams.js";
import { settlePictures } from "./picture-places.js";
import { pagedContents, type PagedContents } from "./toc.js";
import { addBanners, settleBanners, tintedPages, type Banners, type Tinted } from "./page-grounds.js";
import { breakAtTabs, closeLineEnds, joinCutSentences, joinFullLines, joinPartedSentences, joinWithinBrackets, partSources, widenDashes } from "./typeset.js";
import { areaOf, around, clipped, fromPdf, holds, overlap, readLayout, shifted, turned, type Layout } from "./layout.js";
import { isAddress } from "./addresses.js";
import { anchoredPictures } from "./anchored.js";
import { append, mainOf, middleOf, pagesOf } from "./lists.js";
import { PLAIN_LOOK } from "./looks.js";
import { TOUCH, betweenArrows, imprintRows, inReadingOrder, joinedByLines, printedBox, type Placed } from "./order.js";
import { originsOf } from "./origins.js";
import { oversetFrom } from "./overset.js";
import { markCells, typed as typedRuns, unmarked, writeCharges, writeNumbers } from "./marks.js";
import { joinBrokenTitles } from "./broken-titles.js";
import { dropPlainTitles } from "./plain-titles.js";
import { possibleTitles, type PossibleTitles } from "./possible.js";
import { settleColours } from "./voices.js";
import { printFontItems } from "./print-font.js";
import { readColours } from "./colours.js";
import { findGrounds, type Grounds } from "./grounds.js";
import { fileEndItems, filePairItems, type BookFile } from "./files.js";
import { openIdml } from "./package.js";
import { settleBlankSigns, unsureSignItems } from "./blank-signs.js";
import { dropMissingLetters } from "./missing-letters.js";
import { FLOW_FRAMES, matchVersions, versionItems } from "./align.js";
import { EDGE, GRAM, compareWithPrint, findPlace, gramsOf, nearestPage, hiddenIn, PROBE_MIN, lettersOf, ownersOf, pageAt, printedLines, readPrint, uncovered, usualSize, type PageMatch, type Place, type PrintedPage } from "./print.js";
import { excerptOn, isRun, readStories, notesOf, textOf } from "./stories.js";
import { titleHeads, type EdgeText } from "./title-heads.js";
import { bookTitlesIn } from "./title-page.js";
import { uprightPdf } from "./upright.js";
import { settleWordPictures } from "./word-pictures.js";
import { settleSectionNumbers } from "./section-numbers.js";
import { settleRepeatedTitles, type RepeatedTitles } from "./repeated-titles.js";
import { settleSignedTitles } from "./signed-titles.js";
import { SMALL, usualOf, type Usual } from "./setting.js";
import { PRIVATE, RARE, codeName } from "./signs.js";
import { IdmlStyles } from "./styles.js";
import { folioOf, type Box, type Graphic, type Inline, type LayoutPage, type LeftOut, type StoryPara, type TextFrame, type TypedNote } from "./types.js";

/** A paragraph of the text, in the order the book is read. */
export interface BookPara extends StoryPara {
  /** Its page in the InDesign file, counted from 0. */
  page: number;
  /** Where it begins in print, null when it was not found there. */
  place: Place | null;
  /** Whether it stands in a frame of its own, apart from the running text. */
  isPlaced: boolean;
  /** Whether it is the first on its page to begin there, after text that ended on another. */
  opensPage: boolean;
  /** Whether it is a picture that stands on its page, not text. */
  isPicture: boolean;
  /** Whether it is the caption of the picture before it. */
  isCaption: boolean;
  /** Whether it is the name of a part, printed small over a piece of it that is not the first. */
  isLabel?: true;
  /** For what is said right over a picture and was in one table with it. */
  isOverPicture?: true;
  /** Whether it is the author's name, set apart from the title it was one paragraph with. */
  isByline?: boolean;
  /** Whether it is what was set smaller under a title in one paragraph with it. */
  isUnderTitle?: boolean;
  /** Whether it is a title that only print has, over the first page of a part. */
  isBanner?: true;
  /** What it was put together from, when that is printed apart. */
  cells?: BookPara[];
  /** Whether it is one line of a paragraph of the file, whose others may stand elsewhere. */
  isLine?: boolean;
}

/** A page this much off the usual size is a spine or a flap, or beside one. */
const ODD = 0.05;

/** A book read from its InDesign file and its PDF, to look over and to build from. */
export interface IdmlBook {
  /** The IDML itself, which the check reads again on its own. */
  data: Uint8Array;
  /** The files it was joined from, none for a book in one. */
  files: BookFile[];
  paragraphs: BookPara[];
  /** The same as the rules for headings know them; `index` is the position in `paragraphs`. */
  infos: ParaInfo[];
  notes: Map<string, StoryPara[]>;
  /** Text of the file that is not in the book. */
  leftOut: LeftOut[];
  /** What the jacket says and the pages do not, all in `leftOut` unless someone asks for it. */
  jacket: JacketText[];
  /** What became of notes typed at the foot of the pages, for the check to look up in the file. */
  typedNotes: TypedNote[];
  /** The number each of these is typed with, by its id. */
  typedNumbers: Map<string, number>;
  /** What print calls the list each of these is in, by its id. */
  noteTitles: Map<string, NoteTitle>;
  /** The positions in `paragraphs` of the printed list of contents. */
  contents: Set<number>;
  /** Titles set in two paragraphs, by their positions, the first to the second. */
  joined: Map<number, number>;
  /** The numbers alone on a line that head the sections of a chapter, and the titles of signed pieces in one, which are not in the contents. */
  sections: Set<number>;
  /** Those of `sections` that are the titles of signed pieces. */
  signedTitles: Set<number>;
  /** The titles that only how they are set tells, by group. */
  repeated: RepeatedTitles[];
  /** The first lines of titles joined to the next only because the two are set alike. */
  unproven?: Set<number>;
  /** Those that someone parted from what follows, by hand. */
  parted?: Set<number>;
  /** What stands before those of them that the printed contents tells it of. */
  gaps: Titles["gaps"];
  /** The deepest level that the printed contents goes to, null where none was read. */
  contentsLevel: Titles["contentsLevel"];
  listed: Titles["listed"];
  /** What the imprint calls the book and whoever wrote it. */
  named: Named;
  /** The titles by how they are set, for someone to settle many at once. */
  titleGroups: TitleGroup[];
  /** What may be a title and is not sure to be one, for whoever makes the book to say. */
  possible: PossibleTitles[];
  /** The parts it is in with the chapters of each, none where it has only chapters. */
  parts: BookPart[];
  /** The pictures to cut out of the PDF, by their ids. */
  pictures: Map<string, Graphic>;
  skipped: SkippedPicture[];
  /** The pictures only the PDF has, by its pages. */
  stray: Stray["stray"];
  lettering: Stray["lettering"];
  ornaments: Stray["ornaments"];
  /** The grounds that the PDF has as images, which are no pictures, and what is left of the pages with any. */
  grounds: Grounds["grounds"];
  /** The pages of the InDesign file on a light ground from edge to edge, and the titles over parts that only print has. */
  tinted: Tinted;
  banners: Banners;
  cleared: Grounds["cleared"];
  /** The boxes that the PDF has as lines around or beside its text. */
  framed: PrintedBox[];
  /** The lines that dress its pages, by their places, as beside the page numbers. */
  running: Set<string>;
  layout: Layout;
  print: PrintedPage[];
  match: PageMatch;
  isVertical: boolean;
  /** The pictures with names on them that go in as one. */
  diagrams: Diagram[];
  /** The pages of the PDF with as many straight lines as a table has. */
  ruled: ReadonlySet<number>;
  /** The stories whose lines are upright. */
  upright: ReadonlySet<string>;
  /** The colours its text is set in, as a screen shows them. */
  colours: ReturnType<typeof readColours>;
  /** How its running text is set in print. */
  usual: Usual;
  report: ReportItem[];
}

export interface ReadInput {
  idml: Uint8Array;
  pdf: PdfSource;
  /** The files in their order, where the book is of several, joined by `joinIdml`. */
  files?: BookFile[];
  onPage?: (done: number) => void;
}

const RUNNING_HEAD_PAGES = 3;
const RUNNING_HEAD_CHARS = 40;
/** Beside the running text, a head said only once or twice is at most this large. */
const SMALL_PRINT = 0.85;

const middle = ({ x0, y0, x1, y1 }: Box): [number, number] => [(x0 + x1) / 2, (y0 + y1) / 2];

export async function readIdml({ idml: data, pdf: source, files = [], onPage }: ReadInput): Promise<IdmlBook> {
  const pdf = uprightPdf(source);
  const opened = await openIdml(data);
  const styles = new IdmlStyles(opened.styles, opened.fonts, opened.graphic);
  const own = readLayout(opened, styles);
  const pages = await readPrint(pdf, usualSize(own.pages), own.isRightToLeft, onPage);
  const { pkg, idml, unsure: unsureSigns } = await settleBlankSigns(opened, data, styles, pdf, pages);
  const colours = readColours(pkg.graphic ?? "<Graphic/>");
  const stories = readStories(pkg, styles, own, colours);
  const { layout, print, match, versions } = matchVersions(own, pages, stories.paragraphs, files);

  const frames = new Map<string, TextFrame[]>();
  for (const frame of layout.frames) append(frames, frame.story, frame);
  const verticalFrames = layout.frames.filter(({ story }) => stories.vertical.has(story)).length;
  const isVertical = verticalFrames * 2 > layout.frames.length;

  const leftOut: LeftOut[] = [];
  const leave = (reason: LeftOut["reason"], paragraphs: StoryPara[], page: number | null): void => {
    for (const para of paragraphs) {
      const text = textOf({ inlines: typedRuns(para.inlines) }).trim();
      if (text) leftOut.push({ reason, text, page: page === null ? null : layout.pages[page]!.label, ...(para.size && { size: para.size }) });
      // Its notes go along.
      for (const one of para.inlines) {
        const own = one.kind === "note" ? stories.notes.get(one.id) : undefined;
        if (one.kind !== "note" || !own) continue;
        stories.notes.delete(one.id);
        leave(reason, own, page);
      }
    }
  };
  for (const reason of ["hidden", "unpainted"] as const) for (const text of stories[reason]) leftOut.push({ reason, text, page: null });
  leave("endnote-story", stories.outsideNotes, null);
  const gone = unprintedParas(stories.paragraphs, frames, print, match.offset);
  for (const { para, page } of gone) {
    const all = stories.paragraphs.get(para.story)!;
    const at = all.indexOf(para);
    all.splice(at, 1);
    if (para.startsPage && all[at]) all[at].startsPage = true;
    leave("unpainted", [para], page);
  }

  const printed: { id: string; paragraphs: StoryPara[]; own: TextFrame[] }[] = [];
  for (const [id, paragraphs] of stories.paragraphs) {
    if (!paragraphs.length) continue;
    const own = frames.get(id);
    if (own) printed.push({ id, paragraphs, own });
    else leave(layout.unprinted.get(id) ?? "no-frame", paragraphs, null);
  }
  const isPrinted = (page: number): boolean => print[page + match.offset] !== undefined;
  const { heads, unsure: unsureHeads } = runningHeads(printed, stories.paragraphs, layout, print, match.offset);
  for (const id of repeatedTitle(printed, (page) => print[page + match.offset]?.letters.length ?? Infinity)) heads.add(id);

  const flows: BookPara[][] = [];
  const jacket: JacketStory[] = [];
  const set: { all: BookPara[]; end: number; own: TextFrame[]; isFlow: boolean }[] = [];
  const missing = new Set(printed.filter(({ own }) => own.length >= FLOW_FRAMES).flatMap(({ own }) => own.map(({ page }) => page)).filter((page) => !isPrinted(page))).size;
  // Of the pages the PDF lacks, only a jacket or a cover is left out, which has a spine or a flap in its spread. Where a running text goes on, or the files are of two versions, even those may be of the book.
  const usualPage = usualSize(layout.pages);
  const isOdd = ({ width, height }: LayoutPage): boolean => Math.abs(width - usualPage.width) > ODD * usualPage.width || Math.abs(height - usualPage.height) > ODD * usualPage.height;
  const covers = new Set(versions.isParted || versions.gaps.length || missing ? [] : layout.pages.filter(isOdd).map(({ spread }) => spread));
  const isJacket = (page: number): boolean => !isPrinted(page) && covers.has(layout.pages[page]!.spread);
  const unprinted = new Set<number>();
  const placed = new Map<number, Placed[]>();
  for (const { id, paragraphs, own } of printed) {
    if (own.every(({ page }) => isJacket(page))) {
      jacket.push({ id, page: own[0]!.page, box: own[0]!.box, paragraphs });
      leave("not-in-pdf", paragraphs, own[0]!.page);
      continue;
    }
    if (heads.has(id)) {
      leave("running-head", paragraphs, own[0]!.page);
      continue;
    }
    const isFlow = own.length >= FLOW_FRAMES;
    const all = settlePlaces(isFlow ? placeFlow(paragraphs, own, print, match.offset) : placeApart(paragraphs, own, print, match.offset), print);
    if (!own.some(({ page }) => isPrinted(page))) for (const { page } of own) unprinted.add(page);
    // A page put in is of the story where print has some of it there.
    const found = new Set(all.flatMap(({ place }) => (place ? [place.page - match.offset] : [])));
    const real = own.filter(({ page }) => !layout.pages[page]!.isAdded || found.has(page));
    set.push({ all, end: oversetFrom(all, real, print, match.offset, stories.vertical.has(id)) ?? all.length, own, isFlow });
  }
  const overset = oversetIn(set);
  const kept = new Set(overset.flatMap((one) => one.kept));
  for (const { all, end, own, isFlow } of set) {
    const rest = all.slice(end);
    leave("overset", rest.filter((para) => !kept.has(para)), own.at(-1)!.page);
    const past = rest.filter((para) => kept.has(para));
    if (isFlow) flows.push([...all.slice(0, end), ...past]);
    else {
      for (const [page, one] of onPages(all.slice(0, end), own)) append(placed, page, one);
      // What is past its end is read after it, and is no part of a caption.
      for (const [page, { box, paragraphs }] of onPages(past, own)) append(placed, page, { box: stories.vertical.has(all[0]!.story) ? { ...box, x0: box.x0 - 1, x1: box.x0 } : { ...box, y0: box.y1, y1: box.y1 + 1 }, paragraphs });
    }
  }
  const drawn: PdfPictures[] = [];
  if (pdf.pictures) for (let number = 1; number <= pdf.numPages; number += 1) drawn.push(await pdf.pictures(number));
  const { grounds, cleared } = await findGrounds(pdf, drawn, { layout, print, offset: match.offset, stories, colours });
  const found = drawn.map((one, i) => cleared.get(i + 1) ?? one);
  const apart = [...placed.values()].flat();
  const said = [...flows.flat(), ...apart.flatMap((one) => one.paragraphs)];
  const owned = ownersOf(said, print);
  const captions = ownersOf(pdf.renderWithout ? apart.filter(isShort).flatMap((one) => one.paragraphs) : [], print);
  const shown = new Map<number, Box[]>();
  const imagesOn = (number: number): Box[] => {
    const own = shown.get(number) ?? shownImages({ layout, print, offset: match.offset }, number, found[number - 1]?.images ?? []);
    shown.set(number, own);
    return own;
  };
  const foundOn = (page: number): PdfPictures | undefined => found[print[page]!.number - 1];
  /** Whether a part of a page is images alone, but for the ground of a caption, which is left out with it. */
  const isPhoto = (page: number, box: Box): boolean => {
    const printed = print[page];
    if (!printed) return false;
    const { left, top, view, number, x, y } = printed;
    const [own, { drawings = [], rules = [] }] = [shifted(box, left, top), foundOn(page) ?? {}];
    const { width, height } = layout.pages[page - match.offset]!;
    const isPaper = (one: Box): boolean => one.x0 <= left + TOUCH && one.y0 <= top + TOUCH && one.x1 >= left + width - TOUCH && one.y1 >= top + height - TOUCH;
    // A line has no area of its own.
    const crosses = (one: number[]): Box[] => {
      const other = fromPdf(one, view);
      return !isPaper(other) && Math.min(other.x1, own.x1) > Math.max(other.x0, own.x0) - 0.01 && Math.min(other.y1, own.y1) > Math.max(other.y0, own.y0) - 0.01 ? [other] : [];
    };
    const words = [...(captions.get(page)?.keys() ?? [])].map((i) => ({ x: x[i]! + left, y: y[i]! + top }));
    // A line through the letters, which stand on their places, is ground too unless it leads out of them. The signs that end them are not among the letters.
    const isMarker = (one: Box): boolean => one.y1 - one.y0 <= TOUCH && words.some(({ x, y }) => Math.abs(x - one.x0) <= WORD && y >= one.y0 && y - one.y1 <= WORD) && words.some(({ x, y }) => Math.abs(x - one.x1) <= 2 * WORD && y >= one.y0 && y - one.y1 <= WORD);
    const isGround = (one: Box): boolean => isMarker(one) || words.some(({ x, y }) => x >= one.x0 - TOUCH && x <= one.x1 + TOUCH && y >= one.y0 - TOUCH && y <= one.y1 + TOUCH);
    return imagesOn(number).some((one) => overlap(one, own) >= 0.9 * areaOf(own)) && !drawings.flatMap(crosses).length && rules.flatMap(crosses).every(isGround);
  };
  const hidden = new Map<number, (i: number) => boolean>();
  // Only a running head or a folio is ever left under a picture; words of the text or of a placed file are there to be read.
  const isHidden = (page: number, i: number): boolean => {
    const own = hidden.get(page) ?? ((): ((i: number) => boolean) => {
      const isUnder = hiddenIn(print[page]!, imagesOn(print[page]!.number), foundOn(page));
      const origins = print[page]!.letters.split("").some((_, at) => isUnder(at)) ? originsOf({ paragraphs: said, notes: stories.notes, leftOut, layout, print, match }, page, owned.get(page)) : null;
      return (at) => isUnder(at) && origins?.get(at) === "head";
    })();
    hidden.set(page, own);
    return own(i);
  };
  unboxFigures(said);
  // They stand where their text does, and are of no frame.
  const inText = anchoredPictures(said, stories.notes, { layout, print, match, isVertical }, found);
  const { single: sorted, skipped: leftOutPictures } = sortPictures({ layout, print, offset: match.offset, stories, flow: flows.flat(), isHidden, isInCaption: (page, i) => !!captions.get(page)?.has(i) && !foundOn(page)?.hasDrawnMask, isPhoto, reset: resetPictures({ layout, print, offset: match.offset, found }) });
  // From here on their places are known like those of the others.
  layout.graphics.push(...inText);
  const single = sorted.map((graphic) => byCaption(graphic, layout, (page) => placed.get(page) ?? []));
  for (const graphic of single) append(placed, graphic.page, { box: graphic.box, paragraphs: [pictureOf(graphic)] });
  const { paragraphs: ordered, unsure } = inOrder(flows, placed, layout, isVertical, print, stories.vertical);
  const pictures = new Map([...single, ...inText].map((one) => [one.id, one]));
  const paragraphs = settlePictures(ordered, pictures, pictureOf, { layout, print, offset: match.offset, isVertical, upright: stories.vertical });
  const unsureCells = markCells(paragraphs, print);
  bindRows(paragraphs, pictures, layout);
  bindSpots(paragraphs, pictures, layout);
  const numberOf = (page: number): number | null => print[page + match.offset]?.number ?? null;
  const typed = linkTypedNotes(paragraphs, stories.notes, { body: bodyLook(infosOf(paragraphs)).size, pageOf: (para, letter) => (pageAt(print, para, letter) ?? para.page + match.offset) - match.offset, nameOf: (page) => layout.pages[page]!.label, numberOf });
  leftOut.push(...typed.leftOut);
  const missingLetters = await dropMissingLetters(paragraphs, pdf, { print, offset: match.offset }, (page) => layout.pages[page]!.label);
  leftOut.push(...missingLetters.leftOut);
  joinWithinBrackets(paragraphs);
  joinCutSentences(paragraphs, { print, layout, match, upright: stories.vertical });
  const parted = joinPartedSentences(paragraphs, { print, layout, match, upright: stories.vertical, body: bodyLook(infosOf(paragraphs)).size }, numberOf, stories.notes);
  closeLineEnds(paragraphs, print);
  breakAtTabs(paragraphs, { print, layout, match, upright: stories.vertical });
  const lines = joinFullLines(paragraphs, typed.bodies, { print, layout, match, upright: stories.vertical, body: bodyLook(infosOf(paragraphs)).size }, numberOf);
  partSources(paragraphs, print, stories.vertical);
  widenDashes(paragraphs, stories.notes, { print, match });
  // By their places, as pages of two files may have one number.
  const pagesNow = (): string[] => paragraphs.map(({ page }) => String(page));
  splitTitles(paragraphs, pagesNow());
  const tinted = await tintedPages(pdf, found, { layout, print, offset: match.offset, paragraphs });
  const banners = await addBanners(pdf, paragraphs, tinted, { print, layout, offset: match.offset, body: bodyLook(infosOf(paragraphs)).size, owned });
  const infos = infosOf(paragraphs);
  const body = bodyLook(infos).size;
  const signed = signedIn(paragraphs, body);
  const paged = pagedContents(infos, paragraphs, print, layout.pages.map(folioOf), { body, isVertical });
  for (const at of paged.labels) paragraphs[at]!.isLabel = true;
  // Names on a picture are read there, and are no titles.
  const matchedAt = new Set(paged.titles.flatMap(({ own }) => own));
  const diagrams = diagramsIn({ paragraphs, layout, print, offset: match.offset, body: body ?? 10, isVertical, pictures, isOther: (at) => paged.paragraphs.has(at) || paged.labels.has(at) || matchedAt.has(at) }, found);
  for (const { picture, box } of diagrams) if (picture) pictures.set(picture, { ...pictures.get(picture)!, box, hasNames: true });
  // One cut out with its labels is in the book after all.
  const skipped = leftOutPictures.filter((one) => {
    const within = diagrams.find(({ page, box, isTable }) => !isTable && page === one.at.page && overlap(box, one.at.box) > 0.9 * areaOf(one.at.box));
    if (within) (within.files ??= []).push(one);
    return !within;
  });
  const { contents, joined, gaps, loose, contentsLevel, listed: onList, moved } = suggestTitles(infos, pagesNow(), paged, new Set(paragraphs.flatMap((para, at) => (para.isByline || para.isUnderTitle || signed.has(para) ? [at] : [])).concat(diagrams.flatMap(({ words, caption }) => [...words, ...caption]))), paragraphs.map(({ charStyle, isCaption }) => (isCaption ? undefined : charStyle)), paragraphs.map(({ page }) => folioOf(layout.pages[page]!)));
  const framed = isVertical ? [] : printedBoxes({ layout, print, offset: match.offset, size: body }, (page) => foundOn(page)?.rules ?? []);
  // A small title within a box is of that, not of the book.
  const boxed = boxedAmong(paragraphs, infos, (runs, isTitle) => boxesOf({ paragraphs, layout, print, grounds, framed, isVertical }, runs, isTitle).made, loose);
  const plain = dropPlainTitles(infos, paragraphs, onList, joined, loose);
  settleLooseTitles(infos, paragraphs, loose, boxed, onList);
  const unproven = joinBrokenTitles({ infos, paragraphs, print, joined, gaps, isVertical }, onList, loose);
  settleBanners(infos, paragraphs, { joined, gaps, listed: onList, tinted, body });
  // Only now, as the list of contents may well have the titles without their numbers.
  const numbered = writeNumbers(paragraphs, print, numberOf, unsureCells);
  const words = settleWordPictures({ paragraphs, notes: stories.notes, infos, contents, upright: stories.vertical, layout, print, match, body }, found, numberOf);
  layout.graphics.push(...words.pictures);
  for (const one of words.pictures) pictures.set(one.id, one);
  for (const info of infos) info.text = textOf(paragraphs[info.index]!).trim();
  // What is set apart on the pages of a printed list of contents, and is no title, is there to adorn it.
  const listed = new Set([...contents].map((at) => paragraphs[at]!.page));
  const listing = new Set([...contents].map((at) => paragraphs[at]!.story));
  const adorning: number[] = [];
  const isApart = ({ isPlaced, story }: BookPara, at: number): boolean => contents.has(at) || (isPlaced && !listing.has(story) && !infos[at]!.headingLevel && infos[at]!.text.length <= TITLE_CHARS);
  for (const page of listed) {
    const own = paragraphs.flatMap((para, at) => (para.page === page && !para.isPicture ? [at] : []));
    if (own.every((at) => isApart(paragraphs[at]!, at))) adorning.push(...own.filter((at) => !contents.has(at) && textOf(paragraphs[at]!).trim()));
  }
  for (const at of adorning) contents.add(at);
  const imprint = imprintOf({ paragraphs });
  const text = paragraphs.filter((para, at) => !contents.has(at) && !imprint.has(at) && !infos[at]!.headingLevel && !para.isPicture && !para.isCaption && para.table === null);
  const colourItems = settleColours(text, [...paragraphs.flatMap((para) => [para, ...(para.cells ?? [])]), ...[...stories.notes.values()].flat().map((para) => para as BookPara)], body, (level, code, message, own) => paraItem(own, [], numberOf, { level, code, message }));
  let boxedText: Set<BookPara> | undefined;
  const inBoxes = (): Set<BookPara> => (boxedText ??= new Set(boxesOf({ paragraphs, layout, print, grounds, framed, isVertical }, [{ title: null, own: text }], () => false).made.flat()));
  const fontItems = await printFontItems(pdf, drawn, text, body, numberOf);
  const inJoined = new Set([...joined].flat());
  const onDiagrams = new Set(diagrams.flatMap(({ words, caption }) => [...words, ...caption]));
  const isOut = (at: number): boolean => contents.has(at) || imprint.has(at) || inJoined.has(at) || onDiagrams.has(at) || inBoxes().has(paragraphs[at]!);
  const { sections, unsure: unsureSections } = settleSectionNumbers(infos, paragraphs, { listed: onList, isOut });
  const { signed: signedTitles, maybe } = settleSignedTitles(infos, paragraphs, { print, offset: match.offset, listed: onList, sections, isOut });
  for (const at of signedTitles) sections.add(at);
  const repeated = settleRepeatedTitles(infos, paragraphs, { print, isVertical, sections, isOut, fontOfStyle: (name) => {
    // A font of one family may be of another weight.
    const style = styles.of(`ParagraphStyle/${name}`);
    return style.has("AppliedFont") ? `${style.get("AppliedFont")} ${style.get("FontStyle") ?? ""}`.trim() : "";
  } });
  const possible = possibleTitles(infos, paragraphs, isOut, new Set([...plain, ...maybe]));
  writeCharges([...paragraphs.flatMap((para) => [para, ...(para.cells ?? [])]), ...[...stories.notes.values()].flat()]);
  const ruled = new Set(found.flatMap(({ rules }, i) => ((rules?.length ?? 0) >= RULES_LEAST ? [i + 1] : [])));
  const book = { ruled, paragraphs, notes: stories.notes, leftOut, layout, print, match, isVertical, upright: stories.vertical, diagrams, colours, grounds, tinted, banners, framed, cleared, running: runningLines(drawn), usual: usualOf(paragraphs, { print, layout, match, isVertical, framed }) };
  const named = namedIn(book);
  // The name of the book in larger letters over its imprint is no title, and would else keep that from being told for one.
  for (const at of findImprint(paragraphs, (one) => infos[one]!.headingLevel > 0 || contents.has(one)).own ?? []) if (!onList.has(at)) infos[at]!.headingLevel = 0;
  for (const at of bookTitlesIn({ paragraphs, contents }, infos.map(({ headingLevel }) => headingLevel), named)) infos[at]!.headingLevel = 0;
  const only = await strayPictures({ layout, print, offset: match.offset, paragraphs, found, split: byLook(pdf) });
  const matched = new Set(paged.titles.flatMap(({ own }) => own));
  // A title may stand on the page that faces the one named, if it is not of another entry. One within a chapter is of none.
  const small = new Set([...signedTitles, ...repeated.flatMap(({ own }) => own)]);
  const isTitled = (page: number): boolean => infos.some(({ headingLevel }, at) => headingLevel > 0 && !small.has(at) && (paragraphs[at]!.page === page || (Math.abs(paragraphs[at]!.page - page) === 1 && !matched.has(at))));
  const imprintPages = [...new Set([...imprint].map((at) => paragraphs[at]!.page + match.offset))].flatMap((at) => print[at] ?? []);
  const imprintLines = (await Promise.all(imprintPages.map((page) => printedLines(pdf, page, usualSize(own.pages))))).flat();
  const differ = versionItems(versions, { missing, kept: [...unprinted].sort((a, b) => a - b).map((page) => layout.pages[page]!.label), lacked: versions.absent.map((page) => layout.pages[page]!.label) }, paragraphs.map(textOf), print, numberOf);
  const report = [...filePairItems(files), ...differ, ...fileEndItems(paragraphs, infos.map(({ headingLevel }) => headingLevel), files, numberOf), ...oversetItems(overset, numberOf), ...parted, ...missingLetters.report, ...headItems(unsureHeads, numberOf), ...paraItem(moved.map((at) => paragraphs[at]!), [], numberOf, { level: "yellow", code: "contents-order", message: `印刷目次有 ${moved.length} 項的次序和正文不同，EPUB 照正文的次序，請核對` }), ...paraItem(unsureSections.map((at) => paragraphs[at]!), [], numberOf, { level: "yellow", code: "sections-unsure", message: `有 ${unsureSections.length} 行只有數字，像節號，但次序中斷或只有一個，請核對。樣式是標題的仍作標題，其餘作普通一行` }), ...paraItem([...signedTitles].map((at) => paragraphs[at]!), [], numberOf, { level: "yellow", code: "titles-signed", message: `有 ${signedTitles.size} 行在一頁之首，下一行是署名，已當作章內的標題，但不列入目錄，請核對` }), ...paraItem(repeated.flatMap(({ own }) => own.slice(0, EXAMPLES)).map((at) => paragraphs[at]!), [], numberOf, { level: "yellow", code: "titles-inferred", message: `有 ${repeated.length} 組共 ${repeated.reduce((sum, { own }) => sum + own.length, 0)} 行重複用同一種樣式，像小標題，已當作章內的標題，請核對；不是標題的，可以整組改為正文` }), ...typed.report, ...fontItems, ...colourItems, ...numbered, ...words.report, ...adornItems(adorning.map((at) => paragraphs[at]!), numberOf), ...lines, ...linkItems(paragraphs, stories.notes, contents, (para, letters) => print[nearestPage(print, letters, para.page + match.offset)]?.number ?? null), ...privateItems(paragraphs.filter((_, index) => !contents.has(index)), [...stories.notes.values()].flat(), stories.unknownSigns, numberOf), ...contentsItems([...paged.unsure].flatMap((at) => (contents.has(at) ? [] : [paragraphs[at]!.page])), numberOf), ...missedItems(paged.missed.filter(({ targets }) => !targets.some(isTitled)), numberOf), ...sideItems(unsure.filter((page) => paragraphs.some((para, index) => para.page === page && !contents.has(index))), numberOf), ...marginItems(book, contents, numberOf), ...readItems(stories.unread, paragraphs, stories.notes, contents, numberOf), ...unseenItems(paragraphs, [...stories.notes.values()].flat(), gone, print, match.offset, numberOf), ...unsureSignItems(unsureSigns, paragraphs, [...stories.notes.values()].flat(), numberOf), ...compareWithPrint({ ...book, noteTitles: typed.titles }, imprintLines).filter(({ code }) => !differ.length || code !== "pages-unsure")];
  return { data: idml, files, jacket: jacketTexts(jacket, layout, print.map(({ letters }) => letters)), ...book, typedNotes: typed.typedNotes, typedNumbers: typed.numbers, noteTitles: typed.titles, infos, contents, contentsLevel, listed: onList, named, joined, gaps, titleGroups: titleGroups(infos, paragraphs, joined, sections, signedTitles, repeated), sections, signedTitles, repeated, unproven, possible, parts: partsOf(infos, joined, sections), pictures, skipped, ...only, report };
}

/** So many titles of a group are told of, as examples. */
const EXAMPLES = 3;

/** About as wide and as high as a letter of a caption. */
const WORD = 12;

/** Of a running head, no more than this is within the type area. */
const INSIDE = 0.3;

/** Where the running text stands on the pages of either side, null where there is none. */
function typeAreas(stories: { own: TextFrame[] }[], layout: Layout): (Box | null)[] {
  const frames = stories.flatMap(({ own }) => (own.length >= FLOW_FRAMES ? own : [])).filter(({ page }) => layout.pages[page]);
  return [0, 1].map((side) => {
    const boxes = frames.filter(({ page }) => page % 2 === side).map(({ box }) => box);
    const usual = (edge: keyof Box): number => middleOf(boxes.map((box) => box[edge]));
    return boxes.length ? { x0: usual("x0"), y0: usual("y0"), x1: usual("x1"), y1: usual("y1") } : null;
  });
}

/** The size most of the text is set in. */
function commonSize(stories: { paragraphs: StoryPara[] }[]): number {
  const sizes = new Map<number, number>();
  for (const { size, inlines } of stories.flatMap(({ paragraphs }) => paragraphs)) if (size) sizes.set(size, (sizes.get(size) ?? 0) + textOf({ inlines }).length);
  return mainOf(sizes) ?? 0;
}

/** The heads of one side stand no more pages apart than this, but where a chapter opens. */
const LEAVES = 4;
/** What a head says without the number of its page at either end. */
function withoutName(text: string, name: string): string {
  if (!name || text === name) return text;
  // One with more digits beside it is part of another number, which the head itself has.
  const isApart = (beside: string | undefined): boolean => !/\d$/.test(name) || !/\d/.test(beside ?? "");
  if (text.startsWith(name) && isApart(text[name.length])) return text.slice(name.length);
  return text.endsWith(name) && isApart(text.at(-name.length - 1)) ? text.slice(0, -name.length) : text;
}

/** The number typed at either end of a head, and what is left of it. */
function numbersIn(text: string): { digits: string; rest: string }[] {
  return [/^(\d+)(\D.*)$/, /^(.*\D)(\d+)$/].flatMap((pattern, i) => {
    const [, first, last] = pattern.exec(text) ?? [];
    return first && last ? [i ? { digits: last, rest: first } : { digits: first, rest: last }] : [];
  });
}

/** A table has a line around it, and one within each way. */
const RULES_LEAST = 3;

/** What parts a title from what is said under it. */
const PARTED = /[：:\u3000\n]|[—–―─]+/g;

/** A head may have the number of an appendix or a chapter before its title, which that has not. */
const NUMBERED_HEAD = /^(?:(?:附[錄録录]|第)\s*[\d〇零一二三四五六七八九十百]*\s*[章回講讲課课]?\s*[：:]|[\d〇零一二三四五六七八九十百]+\s*[、.．])\s*(\S.*)$/;

/** Short stories at a page's edge that say the same on several pages, or only its number. */
function runningHeads(stories: { id: string; paragraphs: StoryPara[]; own: TextFrame[] }[], all: Map<string, StoryPara[]>, layout: Layout, print: PrintedPage[], offset: number): { heads: Set<string>; unsure: { text: string; pages: number[] }[] } {
  const body = commonSize(stories);
  // What is printed larger elsewhere, such as the chapter's title.
  const said = new Map<string, number>();
  for (const [id, paragraphs] of all) {
    for (const para of paragraphs) {
      const text = lettersOf(textOf(para));
      const size = layout.unprinted.get(id) === "master" ? Infinity : (para.size ?? 0);
      if (text.length > 1) said.set(text, Math.max(said.get(text) ?? 0, size));
    }
  }
  /** Each title there is, and what it says before a sign that parts it. */
  const titles = new Map<string, number>();
  for (const paragraphs of all.values()) {
    for (const para of paragraphs) {
      const text = textOf(para).trim();
      if ((para.size ?? 0) >= body * LARGER) for (const end of [text.length, ...[...text.matchAll(PARTED)].map(({ index }) => index)]) titles.set(lettersOf(text.slice(0, end)), Math.max(titles.get(lettersOf(text.slice(0, end))) ?? 0, para.size!));
    }
  }
  const areas = typeAreas(stories, layout);
  /** The frames of text on each page, which may reach further out than the running text of others. */
  const texts = new Map<number, Box[]>();
  const letters = new Map(stories.map(({ id, paragraphs }) => [id, lettersOf(paragraphs.map(textOf).join(""))]));
  for (const { id, own } of stories) if (letters.get(id)!.length > RUNNING_HEAD_CHARS) for (const { page, box } of own) append(texts, page, box);
  const isInside = (page: number, box: Box): boolean => {
    const usual = areas[page % 2];
    if (!usual) return false;
    // Text for the most part within the area may reach out of it, while a note in the margin is no part of it.
    const own = (texts.get(page) ?? []).filter((one) => overlap(one, usual) > 0.5 * areaOf(one));
    return overlap(box, [usual, ...own].reduce(around)) > INSIDE * areaOf(box);
  };
  const overlapsUsual = (page: number, box: Box): boolean => {
    const usual = areas[page % 2];
    return !!usual && overlap(box, usual) > INSIDE * areaOf(box);
  };
  const found = new Map<string, { id: string; page: number }[]>();
  const within = new Map<string, { id: string; page: number }[]>();
  /** Those within the text of their pages, with what they say but for their numbers. */
  const inner: { id: string; words: string; page: number; box: Box; size: number }[] = [];
  const small: { id: string; text: string; page: number; box: Box; size: number; isMaster: boolean }[] = [];
  /** Those at the edges, with what they say but for their numbers too. */
  const edges: (EdgeText & { words: string })[] = [];
  const heads = new Set<string>();
  // Numbers typed by hand may be other than the names of the pages, but go up with them all the same.
  const inStep = new Map<number, Set<number>>();
  const shorts = stories.filter(({ id, own }) => own.length === 1 && letters.get(id)!.length <= RUNNING_HEAD_CHARS);
  for (const { id, own } of shorts) for (const { digits } of numbersIn(letters.get(id)!)) {
    const ahead = Number(digits) - own[0]!.page;
    inStep.set(ahead, (inStep.get(ahead) ?? new Set()).add(own[0]!.page));
  }
  const isInStep = (digits: string, page: number): boolean => (inStep.get(Number(digits) - page)?.size ?? 0) >= RUNNING_HEAD_PAGES;
  /** What a head says without its number, which one that is not the name of the page has only beside a title. */
  const wordsOf = (text: string, page: number, size: number): string => {
    const own = withoutName(text, lettersOf(layout.pages[page]!.name));
    if (own !== text) return own;
    return numbersIn(text).find(({ digits, rest }) => isInStep(digits, page) && (titles.get(rest) ?? 0) > size)?.rest ?? text;
  };
  for (const { id, paragraphs, own } of stories) {
    const text = letters.get(id)!;
    if (own.length !== 1 || text.length > RUNNING_HEAD_CHARS) continue;
    const { page, box } = own[0]!;
    const { width, height, name } = layout.pages[page]!;
    const [x, y] = middle(box);
    const isAtEdge = y < height * EDGE || y > height * (1 - EDGE) || x < width * EDGE || x > width * (1 - EDGE);
    if (!isAtEdge || paragraphs.some(({ inlines }) => inlines.some(({ kind }) => kind === "note" || kind === "graphic"))) continue;
    const size = Math.max(0, ...paragraphs.map((para) => para.size ?? 0));
    if (text !== "" && text === lettersOf(name)) heads.add(id);
    // Within the type area, what is said again is a heading of the text, as of a list each chapter ends with.
    const named = lettersOf(NUMBERED_HEAD.exec(paragraphs.map(textOf).join("").trim())?.[1] ?? "");
    const largest = Math.max(said.get(text) ?? 0, said.get(named) ?? 0);
    const isOfTitle = largest > size && largest > body * LARGER;
    if (heads.has(id)) continue;
    const words = wordsOf(text, page, size);
    if (!isOfTitle && isInside(page, box)) {
      if (text) append(within, [words, size, page % 2, Math.round(box.x0 / TOUCH), Math.round(box.y0 / TOUCH)].join("|"), { id, page });
      if (words) inner.push({ id, words, page, box, size });
      continue;
    }
    if (text !== "" && size < body * SMALL_PRINT && largest > size) small.push({ id, text, page, box, size, isMaster: said.get(text) === Infinity });
    // A number typed on each page tells its heads apart, and is none of what they say.
    append(found, words, { id, page });
    edges.push({ id, text, words, named, page, box, size });
  }
  // Once in the book it may as well be the title on the imprint page, unless others stand where it does.
  for (const { id, text, box, size, isMaster } of small) {
    const isTwice = new Set(small.filter((one) => one.text === text).map(({ page }) => page)).size > 1;
    const alike = small.filter((one) => one.size === size && Math.abs(one.box.y0 - box.y0) <= TOUCH && Math.abs(one.box.y1 - box.y1) <= TOUCH);
    if (isMaster || isTwice || new Set(alike.map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) heads.add(id);
  }
  // What stands in one place within the text on leaf after leaf is a head if it is a title, or the first part of one, or else may be the name of what each of them has.
  const doubtful: { id: string; page: number }[][] = [];
  for (const [key, same] of within) {
    const pages = pagesOf(same.map(({ page }) => page));
    if (pages.length < RUNNING_HEAD_PAGES || !pages.slice(1).every((page, i) => page - pages[i]! <= LEAVES)) continue;
    const [words, size] = key.split("|") as [string, string];
    if (words.length > 1 && (titles.get(words) ?? 0) > Number(size)) for (const { id } of same) heads.add(id);
    else doubtful.push(same);
  }
  for (const same of found.values()) {
    if (new Set(same.map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) for (const { id } of same) heads.add(id);
  }
  const known = [...all].filter(([id]) => heads.has(id) || layout.unprinted.get(id) === "master").map(([, paragraphs]) => paragraphs);
  for (const id of titleHeads(edges.filter(({ id }) => !heads.has(id)).map((one) => ({ ...one, text: one.words || one.text })), { all, heads: known, body, print, offset })) heads.add(id);
  // The name of a preface may be one letter, and a chapter may have but a page or two. Those are heads too where they are in the frame that the heads of other pages have.
  const frames = edges.filter(({ id }) => heads.has(id));
  const isSame = (a: Pick<EdgeText, "box" | "size">, b: Pick<EdgeText, "box" | "size">): boolean => a.size === b.size && (["x0", "y0", "x1", "y1"] as const).every((side) => Math.abs(a.box[side] - b.box[side]) <= TOUCH);
  const largest = new Map<string, number>();
  for (const para of [...all.values()].flat()) largest.set(lettersOf(textOf(para)), Math.max(largest.get(lettersOf(textOf(para))) ?? 0, para.size ?? 0));
  const isTitle = ({ text, size }: Pick<EdgeText, "text" | "size">): boolean => (largest.get(text) ?? 0) > size;
  const isNumbered = ({ text, page }: EdgeText): boolean => numbersIn(text).some(({ digits }) => isInStep(digits, page));
  const mayBeHead = (one: EdgeText): boolean => (one.text.length === 1 && isTitle(one)) || (!!one.named && isTitle({ text: one.named, size: one.size })) || isNumbered(one);
  for (const one of edges) if (!heads.has(one.id) && mayBeHead(one) && new Set(frames.filter((other) => isSame(one, other)).map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) heads.add(one.id);
  // A frame of the text may reach down to the foot of its page, whatever little it says, and has the head of that page within it.
  for (const one of inner) {
    const there = frames.filter((other) => isSame(one, other));
    const isSaid = there.some(({ words }) => words === one.words) || ((titles.get(one.words) ?? 0) > one.size && !overlapsUsual(one.page, one.box));
    if (isSaid && new Set(there.map(({ page }) => page)).size >= RUNNING_HEAD_PAGES) heads.add(one.id);
  }
  const unsure = doubtful.flatMap((same) => {
    const left = same.filter(({ id }) => !heads.has(id));
    return left.length ? [{ text: textOf(stories.find(({ id }) => id === left[0]!.id)!.paragraphs[0]!).trim(), pages: pagesOf(left.map(({ page }) => page)) }] : [];
  });
  return { heads, unsure };
}

function headItems(unsure: { text: string; pages: number[] }[], numberOf: (page: number) => number | null): ReportItem[] {
  if (!unsure.length) return [];
  const numbers = unsure.map(({ text, pages }) => ({ text, numbers: pagesOf(pages.flatMap((page) => numberOf(page) ?? [])) }));
  return [{
    level: "yellow", code: "heads-kept", message: `有 ${unsure.length} 組文字在連續幾頁的同一位置重複，可能是書眉，也可能是欄目名，已保留在正文，請核對`,
    detail: numbers.map(({ text, numbers: own }) => `「${text}」：PDF 第 ${own.join("、")} 頁`).join("\n"), pages: pagesOf(numbers.flatMap((one) => one.numbers)),
  }];
}

/** The title page is among so many pages at the front, and it and those of parts have no more letters than this. */
const FRONT = 8;
const BARE = 60;
/** The title is so many times as large as the text. */
const TITLE_LARGER = 2;

/** What the pages between the parts have of the title page, over the name of the part: the title of the book, and what is under it. */
function repeatedTitle(stories: { id: string; paragraphs: StoryPara[]; own: TextFrame[] }[], lettersOn: (page: number) => number): string[] {
  /** What goes on over pages is no title, and has no size here. */
  const onPage = new Map<number, { id: string; said: string; size: number }[]>();
  for (const { id, paragraphs, own } of stories) {
    const said = lettersOf(paragraphs.map(textOf).join(""));
    for (const { page } of said ? own : []) if (lettersOn(page) <= BARE) append(onPage, page, { id, said, size: own.length > 1 ? 0 : Math.max(0, ...paragraphs.map((para) => para.size ?? 0)) });
  }
  const body = commonSize(stories);
  const pages = [...onPage].sort(([a], [b]) => a - b).map(([page, own]) => ({ page, own }));
  for (const { page, own } of pages.filter((one) => one.page < FRONT)) {
    const title = own.reduce((most, one) => (one.size > most.size ? one : most));
    const again = pages.filter((one) => one.page > page && one.own.some(({ said, size }) => said === title.said && size === title.size) && one.own.some(({ said }) => own.every((other) => other.said !== said)));
    if (title.said.length > 1 && title.size >= TITLE_LARGER * body && again.length + 1 >= RUNNING_HEAD_PAGES) return again.flatMap((one) => one.own.filter(({ said, size }) => size && own.some((other) => other.said === said)).map(({ id }) => id));
  }
  return [];
}

const withPlace = (para: StoryPara, page: number, place: Place | null, isPlaced: boolean): BookPara => ({ ...para, page, place, isPlaced, opensPage: false, isPicture: false, isCaption: false });

/** A title too short to be found in print, or outlined there. */
const TITLE_LETTERS = 30;

/** So many paragraphs after one tell whether it is printed as far on as it is found. */
const AHEAD = 5;
/** One this many pages on from the one before it has leapt over a page. */
const LEAP = 2;
/** Fewer letters than this at the end of a paragraph are printed as outlines. */
const OUTLINES = 5;

/** Finds the page of each paragraph of running text, which the InDesign file does not say. */
function placeFlow(paragraphs: StoryPara[], frames: TextFrame[], print: PrintedPage[], offset: number): BookPara[] {
  const pages = new Set(frames.map(({ page }) => page + offset));
  let at: Place = { page: Math.max(0, frames[0]!.page + offset), at: 0 };
  // Of a story that begins on a page the PDF lacks, what is before the first paragraph found is there too.
  let on = frames[0]!.page;
  const find = (para: StoryPara): Place | null => findPlace(print, textOf(para), at, undefined, (page) => pages.has(page));
  const out = paragraphs.map((para, i) => {
    const own = find(para);
    // The same words said again further on are not it, where most of what is right after it is printed before them.
    const after = own !== null && own.page >= at.page + LEAP ? paragraphs.slice(i + 1, i + 1 + AHEAD).flatMap((next) => find(next)?.page ?? []) : [];
    const isAgain = own !== null && 2 * after.filter((page) => page < own.page).length > after.length;
    const place = isAgain ? null : own;
    const page = place ? place.page : on + offset;
    // Past half of it, so that the same words said again right after are found where they are printed again.
    if (place) {
      at = { page, at: place.at + Math.ceil(lettersOf(textOf(para)).length / 2) };
      on = page - offset;
    }
    return withPlace(para, page - offset, place, false);
  });
  /** Where some letters are printed right after a paragraph on its page, as a name under a letter, whatever few of its own print has as outlines. */
  const rightAfter = (para: BookPara | undefined, own: string): Place | null => {
    if (!para?.place || !own) return null;
    const { page, at } = para.place;
    const { letters } = print[page]!;
    const end = at + lettersOf(textOf(para)).length;
    const found = letters.startsWith(own, end) ? end : letters.lastIndexOf(own, end - 1);
    return found > end - OUTLINES && found > at ? { page, at: found } : null;
  };
  /** Where they are printed right before the paragraph after them. */
  const rightBefore = (next: BookPara | undefined, own: string): Place | null => {
    if (!next?.place || !own) return null;
    const { page, at } = next.place;
    return print[page]!.letters.slice(0, at).endsWith(own) ? { page, at: at - own.length } : null;
  };
  /** Where a line at the end of its page is the last printed there, whatever is found of the one before it. */
  const endOfPage = (para: BookPara, own: string): Place | null => {
    const page = para.page + offset;
    const letters = print[page]?.letters ?? "";
    return own && para.align === "align-right" && letters.endsWith(own) ? { page, at: letters.length - own.length } : null;
  };
  // A title not found goes with what follows it, as does a line printed there.
  for (let i = out.length - 2; i > 0; i -= 1) {
    const [para, next] = [out[i]!, out[i + 1]!];
    if (para.place || next.page <= para.page) continue;
    const own = lettersOf(textOf(para));
    const isTitle = own.length <= TITLE_LETTERS && (para.size ?? 0) >= (next.size ?? 0);
    // One too short to be looked for is where print has it right before what follows.
    // The number of a chapter may be the same as that of the page before it.
    const isOfBefore = own.length < PROBE_MIN && (para.size ?? 0) <= (next.size ?? 0) && !isNumber(textOf(para)) && !/\d/.test(own) && (endOfPage(para, own) ?? rightAfter(out[i - 1], own)) !== null;
    if (rightBefore(next, own) || (isTitle && !isOfBefore)) para.page = next.page;
  }
  // Such a line is right after the one before it, or right before the one after.
  out.forEach((para, i) => {
    const own = lettersOf(textOf(para));
    if (para.place || !own || own.length >= PROBE_MIN) return;
    const page = para.page + offset;
    para.place = [rightAfter(out[i - 1], own), rightBefore(out[i + 1], own), endOfPage(para, own)].find((place) => place?.page === page) ?? null;
  });
  return out;
}

/** Tells of the words left out with the printed contents that they adorn. */
function adornItems(own: BookPara[], numberOf: (page: number) => number | null): ReportItem[] {
  if (!own.length) return [];
  return [{ level: "yellow", code: "contents-words-dropped", message: `目錄頁上有 ${own.length} 處裝飾文字，已連同印刷目錄一起略過`, detail: own.map((para) => textOf(para).trim()).join("\n"), pages: pagesOf(own.flatMap(({ page }) => numberOf(page) ?? [])) }];
}

const PLAIN = { styleName: "", size: null, bold: false, align: null, look: PLAIN_LOOK, startsPage: false, blanks: 0, table: null };

const pictureOf = ({ id, page }: Graphic): BookPara => ({ ...withPlace({ ...PLAIN, story: `picture-${id}`, inlines: [{ kind: "graphic", id, ornament: null }] }, page, null, true), isPicture: true });

/** Finds a paragraph where its frame is printed, which tells apart words said more than once on the page. */
function placeInBox(para: StoryPara, frames: TextFrame[], print: PrintedPage[], offset: number, isTaken: (place: Place) => boolean): Place | null {
  const letters = lettersOf(textOf(para));
  if (letters.length < 2) return null;
  for (const { page, box } of frames) {
    const printed = print[page + offset];
    for (let at = printed?.letters.indexOf(letters) ?? -1; at >= 0; at = printed!.letters.indexOf(letters, at + 1)) {
      const [x, y] = [printed!.x[at]!, printed!.y[at]!];
      if (x >= box.x0 - NEAR_BOX && x <= box.x1 + NEAR_BOX && y >= box.y0 - NEAR_BOX && y <= box.y1 + NEAR_BOX && !isTaken({ page: page + offset, at })) return { page: page + offset, at };
    }
  }
  return null;
}
const NEAR_BOX = 12;

/** A story of its own on a page or two, its paragraphs by the page they are printed on. */
function placeApart(paragraphs: StoryPara[], frames: TextFrame[], print: PrintedPage[], offset: number): BookPara[] {
  const pages = [...new Set(frames.map(({ page }) => page))].sort((a, b) => a - b);
  // The same words said again are printed again.
  const taken = new Set<string>();
  const isTaken = ({ page: on, at }: Place): boolean => taken.has(`${on}:${at}`);
  let page = frames[0]!.page;
  let end: Place = { page: -1, at: 0 };
  return paragraphs.map((para) => {
    // Its words may be said within a paragraph before it as well.
    let place: Place | null = placeInBox(para, frames, print, offset, (one) => isTaken(one) || (one.page === end.page && one.at < end.at)) ?? placeInBox(para, frames, print, offset, isTaken);
    if (place) page = place.page - offset;
    for (const one of place ? [] : pages) {
      const number = one + offset;
      let found = print[number] && findPlace(print, textOf(para), { page: number, at: 0 }, 1);
      while (found?.page === number && isTaken(found)) found = findPlace(print, textOf(para), { page: number, at: found.at + lettersOf(textOf(para)).length }, 1);
      if (found?.page !== number) continue;
      place = found;
      page = one;
      break;
    }
    if (place) {
      taken.add(`${place.page}:${place.at}`);
      end = { page: place.page, at: place.at + lettersOf(textOf(para)).length };
    }
    return withPlace(para, page, place, true);
  });
}

/** Puts right those found in the text around them, which says their words too, where they are themselves printed right before the next of their story. */
function settlePlaces(paragraphs: BookPara[], print: PrintedPage[]): BookPara[] {
  const taken = new Set(paragraphs.flatMap(({ place }) => (place ? [`${place.page}:${place.at}`] : [])));
  for (let i = paragraphs.length - 2; i >= 0; i -= 1) {
    const [para, next] = [paragraphs[i]!, paragraphs[i + 1]!];
    const letters = lettersOf(textOf(para));
    if (!letters || !para.place || para.story !== next.story || para.place.page !== next.place?.page) continue;
    const place = { page: next.place.page, at: next.place.at - letters.length };
    if (place.at < 0 || taken.has(`${place.page}:${place.at}`) || !print[place.page]!.letters.startsWith(letters, place.at)) continue;
    para.place = place;
    taken.add(`${place.page}:${place.at}`);
  }
  return paragraphs;
}

/** The frame a story of its own has on each page, with what is printed there. */
function onPages(paragraphs: BookPara[], frames: TextFrame[]): Map<number, Placed> {
  const out = new Map<number, Placed>();
  for (const para of paragraphs) {
    const own = out.get(para.page) ?? { box: frames.filter(({ page }) => page === para.page).map(({ box }) => box).reduce(around), paragraphs: [] };
    own.paragraphs.push(para);
    out.set(para.page, own);
  }
  return out;
}

/** So many lines of the text beside a picture show that it runs around it. */
const LINES_BESIDE = 3;
/** So much larger than the text, a line is a title. */
const OVER_TEXT = 1.1;

/** All paragraphs in the order the book is read, those in frames of their own put into the running text by their places. */
function inOrder(flows: BookPara[][], placed: Map<number, Placed[]>, layout: Layout, isVertical: boolean, print: PrintedPage[], upright: ReadonlySet<string>): { paragraphs: BookPara[]; unsure: number[] } {
  const running = new Map<number, BookPara[]>();
  for (const flow of [...flows].sort((a, b) => a[0]!.page - b[0]!.page)) {
    for (const para of flow) append(running, para.page, para);
  }
  const boxes = new Map<number, Box>();
  /** How high the running text of a page begins, or how far to the right. */
  const starts = new Map<number, number>();
  const flowStories = new Set(flows.map((flow) => flow[0]!.story));
  const body = commonSize(flows.map((paragraphs) => ({ paragraphs })));
  for (const { story, page, box } of layout.frames) {
    if (!flowStories.has(story)) continue;
    if (!boxes.has(page)) boxes.set(page, box);
    starts.set(page, Math.min(starts.get(page) ?? Infinity, isVertical ? layout.pages[page]!.width - box.x1 : box.y0));
  }

  const out: BookPara[] = [];
  /** The pages on which columns may be read either way. */
  const unsure: number[] = [];
  for (let page = 0; page < layout.pages.length; page += 1) {
    const rows = imprintRows(placed.get(page) ?? [], running.get(page) ?? [], print, upright);
    const text = rows?.text ?? running.get(page) ?? [];
    const { width } = layout.pages[page]!;
    const flow = boxes.get(page);
    const startOf = ({ place }: BookPara): number | null => {
      if (!place) return null;
      const { x, y } = print[place.page]!;
      return isVertical ? width - (x[place.at] ?? 0) : (y[place.at] ?? 0);
    };
    /** Before which paragraph of the running text a frame is read. */
    const before = (one: Placed): number => {
      const { box, paragraphs: [first] } = one;
      if (flow) {
        const shared = isVertical ? Math.min(box.x1, flow.x1) - Math.max(box.x0, flow.x0) : 0;
        if (shared > 0.5 * (box.x1 - box.x0)) {
          if (box.y1 <= flow.y0 + TOUCH) return 0;
          if (box.y0 >= flow.y1 - TOUCH) return text.length;
        }
      }
      // A picture comes after the paragraphs of its page, so as not to part them, but one the text runs around after that it begins beside.
      if (first?.isPicture) return isRunAround(one, text, placed.get(page) ?? []) ? besideTop(box, text) : text.length;
      // A frame may begin well above its words, even above the title they follow; by the middle of a line, as others are told by its foot.
      const start = isVertical ? width - box.x1 : printedBox(one, print, 0.5).y0;
      // Nothing begins higher than its frame, be it a title that many chapters have, which is not found in print.
      if ((starts.get(page) ?? -Infinity) > start) return 0;
      const at = text.findIndex((para) => (startOf(para) ?? -Infinity) > start);
      return at < 0 ? text.length : at;
    };
    /** Whether lines of the running text stand beside a picture. */
    function isRunAround({ box }: Placed, own: BookPara[], others: Placed[]): boolean {
      const printed = print[own.find(({ place }) => place)?.place?.page ?? -1];
      // The lines of the next column are no nearer for the picture in this one.
      const within = layout.frames.filter((frame) => frame.page === page && flowStories.has(frame.story)).sort((a, b) => overlap(b.box, box) - overlap(a.box, box))[0];
      if (isVertical || !printed || !within || within.columns || overlap(within.box, box) <= 0) return false;
      const words = others.filter(({ paragraphs }) => !paragraphs[0]?.isPicture);
      const beside = printed.y.filter((y, i) => y > box.y0 && y < box.y1 && holds(within.box, printed.x[i]!, y) && (printed.x[i]! < box.x0 || printed.x[i]! > box.x1) && !words.some((other) => holds(other.box, printed.x[i]!, y)));
      return new Set(beside.map(Math.round)).size >= LINES_BESIDE;
    }
    /** After which paragraph a picture stands: the last that begins no lower than it. */
    function besideTop(box: Box, own: BookPara[]): number {
      const at = own.reduce((last, para, i) => ((startOf(para) ?? Infinity) - (para.size ?? 0) <= box.y0 ? i + 1 : last), 0);
      const { place, size } = own[0]!;
      const printed = place && print[place.page]!;
      const isGoingOn = !!printed && !!flow && printed.y.some((y, i) => y < printed.y[place.at]! - (size ?? 0) && holds(flow, printed.x[i]!, y));
      const after = Math.max(at, isGoingOn ? 0 : 1);
      // It does not part a title from the text under it.
      const [before, next] = [own[after - 1], own[after]];
      return before && next && (before.size ?? 0) >= OVER_TEXT * body && (startOf(next) ?? Infinity) < box.y1 ? after + 1 : after;
    }
    const lines = layout.shapes.flatMap((shape) => (shape.isLine && shape.page === page ? [shape.box] : []));
    const { order, isUnsure } = inReadingOrder(joinedByLines(rows?.placed ?? placed.get(page) ?? [], lines, isVertical), print, rows?.isVertical ?? isVertical);
    if (isUnsure) unsure.push(page);
    const apart = order.map((one) => ({ ...one, at: before(one) }));
    const own: BookPara[] = [];
    for (let i = 0; i <= text.length; i += 1) {
      for (const { at, paragraphs } of apart) if (at === i) own.push(...paragraphs);
      if (text[i]) own.push(text[i]!);
    }
    bindCaptions(own, apart, body);
    betweenArrows(own, apart, layout.frames.filter((frame) => frame.page === page), print, isVertical);
    if (own[0]) {
      const isNew = own[0].isPlaced || own[0].startsPage || out.at(-1)?.story !== own[0].story;
      own[0] = { ...own[0], opensPage: isNew };
    }
    out.push(...own);
  }
  return { paragraphs: out, unsure };
}


/** A caption that says which of the pictures around it is meant, as 左上｜. */
const SPOT = /^\s*[（(]?([上下左右中]{1,2})(?:圖|图)?[)）]?\s*[｜|︱:：]/;

/**
 * What a caption frame says of each picture around it, by where they stand: print sets them all at once, and an EPUB in
 * a row. Null unless every label tells its own picture from the others.
 */
function bySpot(lines: BookPara[], pictures: Placed[]): Map<Placed, BookPara[]> | null {
  const [x0, x1] = [Math.min(...pictures.map(({ box }) => box.x0)), Math.max(...pictures.map(({ box }) => box.x1))];
  const [y0, y1] = [Math.min(...pictures.map(({ box }) => box.y0)), Math.max(...pictures.map(({ box }) => box.y1))];
  const isAt = ({ box }: Placed, side: string): boolean => {
    const [across, down] = [box.x0 + box.x1 - x0 - x1, box.y0 + box.y1 - y0 - y1];
    return side === "左" ? across < -TOUCH : side === "右" ? across > TOUCH : side === "上" ? down < -TOUCH : side === "下" && down > TOUCH;
  };
  const out = new Map<Placed, BookPara[]>();
  const told = new Set<Placed>();
  let own: BookPara[] | null = null;
  for (const line of lines) {
    const sides = SPOT.exec(textOf(line))?.[1];
    if (sides) {
      const meant = pictures.filter((picture) => [...sides].every((side) => isAt(picture, side)));
      if (!meant.length || meant.some((picture) => told.has(picture))) return null;
      for (const picture of meant) told.add(picture);
      own = [];
      out.set(meant.at(-1)!, own);
    }
    if (!own) return null;
    own.push(line);
  }
  return out;
}

/** Puts the caption of each picture right after it, and one that several share after the last. */
function bindCaptions(own: BookPara[], apart: Placed[], body: number): void {
  const isPicture = ({ paragraphs: [first] }: Placed): boolean => first?.isPicture ?? false;
  const lettersIn = (paras: BookPara[]): number => paras.reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0);
  const isLarger = ({ paragraphs }: Placed): boolean => body > 0 && lettersIn(paragraphs.filter(({ size }) => (size ?? 0) > OVER_TEXT * body)) * 2 > lettersIn(paragraphs);
  const taken = new Set<Placed>();
  for (const { box, paragraphs } of apart.filter(isPicture)) {
    // What is mostly set larger than the text is a title beside a picture.
    const caption = captionOf(box, apart.filter((one) => !isPicture(one) && !taken.has(one) && !isLarger(one)));
    if (!caption) continue;
    taken.add(caption);
    own.splice(own.indexOf(caption.paragraphs[0]!), caption.paragraphs.length);
    const isShared = caption.paragraphs.filter((para) => SPOT.test(textOf(para))).length > 1;
    const last = isShared ? own.map((para) => para.isPicture).lastIndexOf(true) : own.indexOf(paragraphs[0]!);
    const each = isShared ? bySpot(caption.paragraphs, apart.filter(isPicture)) : null;
    if (each) for (const [picture, lines] of each) own.splice(own.indexOf(picture.paragraphs[0]!) + 1, 0, ...lines);
    else own.splice(last + 1, 0, ...caption.paragraphs);
    for (const para of caption.paragraphs) para.isCaption = true;
  }
}

/** Takes the pictures of the text out of tables that only keep each with its caption, or with what is said over it, one under the other. */
function unboxFigures(paragraphs: BookPara[]): void {
  const rows = new Map<number, BookPara[]>();
  for (const para of paragraphs) if (para.table !== null) append(rows, para.table, para);
  const isPicture = (para: BookPara): boolean => !lettersOf(textOf(para)) && para.inlines.some(({ kind }) => kind === "graphic");
  for (const own of rows.values()) {
    if (own.some((para) => para.cells) || !own.some((para, at) => isPicture(para) && SAID.test(textOf(own[at + 1] ?? para))) || !isShort({ paragraphs: own })) continue;
    const first = own.findIndex(isPicture);
    for (const [at, para] of own.entries()) {
      Object.assign(para, { table: null, isCaption: at > 0 && isPicture(own[at - 1]!) && !isPicture(para), ...(at < first && { align: para.cellAlign ?? null, isOverPicture: true }) });
    }
  }
}

/** Puts a row of pictures, which may go on over the fold, in the order its caption names them in, and the caption after the last. */
function bindRows(paragraphs: BookPara[], graphics: Map<string, Graphic>, layout: Layout): void {
  for (const caption of paragraphs.filter((para) => para.isPlaced && !para.isPicture && wayOf(textOf(para)))) {
    const page = layout.pages[caption.page]!;
    const frame = layout.frames.find((one) => one.story === caption.story && one.page === caption.page)?.box;
    if (!frame) continue;
    // One with a caption of its own is not of the row.
    const hasOther = (para: BookPara): boolean => {
      const next = paragraphs[paragraphs.indexOf(para) + 1];
      return !!next?.isCaption && next.story !== caption.story;
    };
    const near = paragraphs.filter((para) => para.isPicture && !hasOther(para) && Math.abs(para.page - caption.page) <= 1 && Math.abs(layout.pages[para.page]!.top - page.top) < TOUCH).flatMap((para) => {
      const [first] = para.inlines;
      const graphic = first?.kind === "graphic" ? graphics.get(first.id) : undefined;
      return graphic ? [{ para, box: shifted(graphic.box, layout.pages[graphic.page]!.left - page.left, 0) }] : [];
    });
    // The row right above it.
    const above = near.filter(({ box }) => box.y1 <= frame.y0 + TOUCH && frame.y0 - box.y1 <= CAPTION_GAP).sort((a, b) => a.box.x0 - b.box.x0);
    // One after the other, from what the caption is under.
    const row = above.filter(({ box }) => Math.min(box.x1, frame.x1) > Math.max(box.x0, frame.x0));
    for (const one of [...above, ...[...above].reverse()]) {
      if (!row.includes(one) && row.some(({ box }) => Math.max(box.x0, one.box.x0) - Math.min(box.x1, one.box.x1) <= CAPTION_GAP)) row.push(one);
    }
    if (row.length < 2) continue;
    row.sort((a, b) => (wayOf(textOf(caption)) === "right" ? a.box.x0 - b.box.x0 : b.box.x0 - a.box.x0));
    const words = paragraphs.filter((para) => para.story === caption.story && para.page === caption.page && !para.isPicture);
    const own = new Set([...row.map(({ para }) => para), ...words]);
    const at = paragraphs.findIndex((para) => own.has(para));
    const rest = paragraphs.filter((para) => !own.has(para));
    const { page: on, opensPage } = paragraphs[at]!;
    // What is left of a page that lost its first is first on it now.
    for (const { page: from } of [...own].filter((para) => para.opensPage && para.page !== on)) {
      const next = rest.find((para) => para.page === from);
      if (next) next.opensPage = true;
    }
    const joined = [...row.map(({ para }) => para), ...words].map((para, i) => Object.assign(para, { page: on, opensPage: !i && opensPage, isCaption: !para.isPicture }));
    paragraphs.splice(0, paragraphs.length, ...rest.slice(0, at), ...joined, ...rest.slice(at));
  }
}

/** Puts what a caption that stands far from the pictures of its spread says of each by its place right after that one, where it tells of every one of them. */
function bindSpots(paragraphs: BookPara[], graphics: Map<string, Graphic>, layout: Layout): void {
  const isOf = (para: BookPara | undefined, first: BookPara): boolean => !!para && para.story === first.story && para.page === first.page && para.isPlaced && !para.isPicture && !para.isCaption;
  for (const first of paragraphs.filter((para, at) => SPOT.test(textOf(para)) && isOf(para, para) && !isOf(paragraphs[at - 1], para))) {
    const from = paragraphs.indexOf(first);
    const lines = paragraphs.slice(from, paragraphs.findIndex((para, at) => at > from && !isOf(para, first)) >>> 0);
    if (lines.length < 2 || !isShort({ paragraphs: lines })) continue;
    const { spread } = layout.pages[first.page]!;
    const pictures = paragraphs.flatMap((para, at): Placed[] => {
      const [own] = para.inlines;
      const graphic = para.isPicture && !paragraphs[at + 1]?.isCaption && own?.kind === "graphic" ? graphics.get(own.id) : undefined;
      const page = graphic && layout.pages[graphic.page]!;
      return page?.spread === spread ? [{ box: shifted(graphic!.box, page.left, page.top), paragraphs: [para] }] : [];
    });
    if (pictures.length < 2) continue;
    const each = bySpot(lines, pictures);
    if (each?.size !== pictures.length) continue;
    const next = paragraphs[from + lines.length];
    if (first.opensPage && next?.page === first.page) next.opensPage = true;
    paragraphs.splice(from, lines.length);
    for (const [{ paragraphs: [picture] }, own] of each) {
      for (const para of own) Object.assign(para, { page: picture!.page, opensPage: false, isCaption: true });
      paragraphs.splice(paragraphs.indexOf(picture!) + 1, 0, ...own);
    }
  }
}

/**
 * Sets apart from a title that the printed contents lists what is in one paragraph with it: the author's name, or what is set smaller on the lines under it, as the book it is about.
 * Only what another short line has by itself or after a label, as under a preface or in the imprint, is known for a name and not the rest of the title.
 */
function splitTitles(paragraphs: BookPara[], names: string[]): void {
  const infos = infosOf(paragraphs);
  const { paragraphs: contents, entries } = printedContents(infos, names);
  if (!entries.size) return;
  const short = paragraphs.map((para) => textOf(para)).map((text) => (text.length <= TITLE_CHARS && !PROSE.test(text) ? [text, ...text.split(/[\s：:／/]+/)].map(lettersOf) : []));
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const para = paragraphs[index]!;
    if (!para.opensPage || contents.has(index)) continue;
    const cut = cutAuthor(para, index, entries, short) ?? cutLines(para, entries);
    if (!cut) continue;
    const [title, rest] = cut;
    const under = { ...unmarked(para), lineSizes: undefined, opensPage: false, startsPage: false, blanks: 0, place: para.place && { ...para.place, at: para.place.at + lettersOf(textOf(title)).length }, ...rest };
    paragraphs.splice(index, 1, { ...para, ...title }, under);
  }
}

type Cut = [title: Pick<BookPara, "inlines"> & Partial<BookPara>, rest: Partial<BookPara>];

function cutAuthor({ inlines }: BookPara, index: number, entries: Map<string, Entry>, short: string[][]): Cut | null {
  const [run, ...more] = inlines;
  if (run?.kind !== "text" || more.length) return null;
  const from = run.text.length - run.text.trimStart().length;
  const at = authorAt(run.text.trim(), entries);
  if (at === null) return null;
  const name = lettersOf(run.text.slice(from + at));
  if (!short.some((letters, one) => one !== index && letters.includes(name) && letters[0] !== short[index]![0])) return null;
  const cut = (text: string): Inline[] => [{ ...run, text }];
  return [{ inlines: cut(run.text.slice(from, from + at).trimEnd()) }, { inlines: cut(run.text.slice(from + at)), isByline: true }];
}

function cutLines({ inlines, lineSizes = [] }: BookPara, entries: Map<string, Entry>): Cut | null {
  const breaks = inlines.flatMap(({ kind }, at) => (kind === "break" ? [at] : []));
  if (breaks.length !== lineSizes.length - 1) return null;
  const lines = textOf({ inlines }).split("\n").map((text, i) => ({ chars: lettersOf(text).length, size: lineSizes[i] ?? 0 }));
  /** The size most of some lines is set in. */
  const mainSize = (some: typeof lines): number => {
    const chars = new Map<number, number>();
    for (const one of some) chars.set(one.size, (chars.get(one.size) ?? 0) + one.chars);
    return [...chars].sort((a, b) => b[1] - a[1])[0]![0];
  };
  for (const [i, at] of breaks.entries()) {
    const [title, rest] = [inlines.slice(0, at), inlines.slice(at + 1)];
    const [above, under] = [lines.slice(0, i + 1), lines.slice(i + 1)].map((some) => some.filter(({ chars }) => chars));
    if (!above!.length || !under!.length || !isEntry(entries, textOf({ inlines: title }))) continue;
    // The list may have a second title too, after a dash.
    if (/^\s*[—―─]/.test(textOf({ inlines: rest })) && isEntry(entries, textOf({ inlines }))) return null;
    if (Math.min(...above!.map(({ size }) => size)) >= Math.max(under![0]!.size, mainSize(under!)) * LARGER) return [{ inlines: title, size: mainSize(above!), lineSizes: undefined }, { inlines: rest, size: mainSize(under!), isUnderTitle: true }];
  }
  return null;
}

/** The lines at the end of a piece, or under its title, with the name or the office of who wrote it. */
function signedIn(paragraphs: BookPara[], body: number): Set<BookPara> {
  const signed = new Set<BookPara>();
  const isLarge = (para: BookPara | undefined): boolean => (para?.size ?? 0) >= body * LARGER;
  for (let i = paragraphs.length - 1; i >= 0; i -= 1) {
    const [para, next] = [paragraphs[i]!, paragraphs[i + 1]];
    const isLine = para.align === "align-right" && !para.opensPage && para.size !== null && para.size <= body && !isTitleStyle(para.styleName) && !isNumber(textOf(para));
    if (isLine && (!next || next.opensPage || isLarge(next) || isLarge(paragraphs[i - 1]) || signed.has(next))) signed.add(para);
  }
  return signed;
}

function infosOf(paragraphs: BookPara[]): ParaInfo[] {
  return paragraphs.map((para, index): ParaInfo => ({
    index,
    text: textOf(para).trim(),
    styleId: para.styleName,
    styleName: para.styleName,
    headingLevel: 0,
    fontSizePt: para.size,
    bold: para.bold,
    centered: para.align === "align-center",
    pageBreakBefore: para.opensPage || para.startsPage,
    inTable: para.table !== null,
    hasImage: para.inlines.some(({ kind }) => kind === "graphic"),
  }));
}

/** What a story has past the end of its last frame. */
interface Overset {
  page: number;
  /** What the book has elsewhere, on which page, and the words that only this has. */
  again: { para: BookPara; at: number; fresh: string[] }[];
  /** What it has nowhere else. */
  kept: BookPara[];
}

/** An earlier draft of a text, which differs in a few words here and there, shares this much of its letters in a row. */
const AGAIN = 0.75;
/** So many letters in a row that the book has nowhere are no change of wording. */
const NEW = 20;

/** Finds where a text is said, or nearly so, by the position of the paragraph, however it is parted into two. */
function sayerOf(said: BookPara[]): (letters: string) => { at: number; fresh: string[] } | undefined {
  const own = said.map((para) => lettersOf(textOf(para)));
  const all = own.join("");
  const grams = new Map<string, number[]>();
  let from = 0;
  own.forEach(({ length }, index) => {
    // The last ones run on into the next paragraph.
    for (const gram of gramsOf(all.slice(from, from + length + GRAM - 1))) append(grams, gram, index);
    from += length;
  });
  return (letters) => {
    const count = letters.length - GRAM + 1;
    const met = new Map<number, number>();
    for (let i = 0; i < count; i += 1) for (const index of new Set(grams.get(letters.slice(i, i + GRAM))?.flatMap((one) => [one, one - 1]))) met.set(index, (met.get(index) ?? 0) + 1);
    const [best] = [...met].sort((a, b) => b[1] - a[1]);
    const fresh = uncovered(letters, grams);
    if (!best || best[1] < AGAIN * count || fresh.some(({ length }) => length >= NEW)) return undefined;
    // The first of the two has some of it, unless it is all in the second.
    return { at: grams.get(letters.slice(0, GRAM))?.includes(best[0] + 1) || best[0] < 0 ? best[0] + 1 : best[0], fresh };
  };
}

/** Tells of letters that only their own font shows, which a reader has not, of signs few readers have, and of those left out as no one knows what they are: `unknown` has all of these. */
function privateItems(paragraphs: BookPara[], notes: StoryPara[], unknown: string[], numberOf: (page: number) => number | null): ReportItem[] {
  const told = (code: string, signsIn: (para: StoryPara) => string[], message: (count: number, signs: string[]) => string, least: string[] = []): ReportItem[] => {
    const [own, inNotes] = [paragraphs, notes].map((all) => all.filter((para) => signsIn(para).length)) as [BookPara[], StoryPara[]];
    const signs = [...new Set([...least, ...[...own, ...inNotes].flatMap(signsIn)])];
    if (!signs.length) return [];
    // One that stood alone on its line has no paragraph left to tell the page by.
    return own.length + inNotes.length ? paraItem(own, inNotes, numberOf, { level: "yellow", code, message: message(own.length + inNotes.length, signs) }) : [{ level: "yellow", code, message: message(0, signs), detail: "", pages: [] }];
  };
  return [
    ...told("private-signs", (para) => textOf(para).match(PRIVATE) ?? [], (count, signs) => `有 ${count} 段含特殊字型的符號（${signs.map(codeName).join("、")}），EPUB 不能顯示，請對照 PDF 改為一般符號`),
    ...told("rare-signs", (para) => textOf(para).match(RARE) ?? [], (count, signs) => `有 ${count} 段含少見的符號（${signs.join("、")}），部份閱讀器可能不能顯示，請核對`),
    ...told("unknown-signs", (para) => para.unknownSigns ?? [], (_, signs) => `有 ${unknown.length} 個符號字型的符號認不出是甚麼，沒有放入 EPUB（${signs.join("、")}），請對照 PDF 補回`, unknown),
  ];
}

/** The text of each story past its `end`, which no page has room for: what the rest of the book has elsewhere, and what is nowhere, which stays in the book. */
function oversetIn(set: { all: BookPara[]; end: number; own: TextFrame[] }[]): Overset[] {
  const cut = set.filter(({ all, end }) => end < all.length);
  if (!cut.length) return [];
  const said = set.flatMap(({ all, end }) => all.slice(0, end));
  const sayer = sayerOf(said);
  const before = new Map<string, number>();
  return cut.map(({ all, end, own }) => {
    const [again, kept]: [Overset["again"], BookPara[]] = [[], []];
    for (const para of all.slice(end)) {
      const letters = lettersOf(textOf(para));
      const found = sayer(letters);
      // Two frames may have the same draft past their ends.
      const at = before.get(letters) ?? (found && said[found.at]?.page);
      if (at !== undefined) again.push({ para, at, fresh: found?.fresh ?? [] });
      else if (letters) {
        kept.push(para);
        if (letters.length >= PROBE_MIN) before.set(letters, para.page);
      }
    }
    return { page: own.at(-1)!.page, again, kept };
  });
}

/** Tells of the text no page has room for. */
function oversetItems(overset: Overset[], numberOf: (page: number) => number | null): ReportItem[] {
  const countOf = (own: BookPara[]): number => own.reduce((sum, para) => sum + lettersOf(textOf(para)).length, 0);
  const told = (page: number, own: BookPara[]): string => `PDF 第 ${numberOf(page) ?? "?"} 頁之後：「${textOf(own[0]!).trim().replace(/\s+/g, " ").slice(0, 40)}⋯⋯」（${countOf(own)} 字）`;
  const kept = overset.filter((one) => one.kept.length);
  const again = overset.filter((one) => one.again.length);
  const pagesFor = (one: Overset): number[] => pagesOf(one.again.flatMap(({ at }) => numberOf(at) ?? []));
  return [
    ...(kept.length ? [{
      level: "yellow" as const, code: "overset-kept",
      message: `INDD 有 ${kept.length} 處文字超出文字框，在 PDF 找不到，書中別處也沒有，共 ${countOf(kept.flatMap((one) => one.kept))} 字。為免漏字，EPUB 已保留這些文字；請逐處核對，如是棄用的舊稿，請自行刪去`,
      detail: kept.map((one) => told(one.page, one.kept)).join("\n"), pages: pagesOf(kept.flatMap(({ page }) => numberOf(page) ?? [])),
    }] : []),
    ...(again.length ? [{
      level: "green" as const, code: "overset-repeated", message: `INDD 有 ${again.length} 處超出文字框的文字，和書中另一處的正文相同或只差幾個字，已略去重複的一份`,
      detail: again.map((one) => {
        const words = one.again.flatMap(({ fresh }) => fresh);
        return `${told(one.page, one.again.map(({ para }) => para))}，正文在 PDF 第 ${pagesFor(one).join("、")} 頁${words.length ? `；正文沒有的字句：${words.map((word) => `「${word}」`).join("")}` : ""}`;
      }).join("\n"),
      pages: pagesOf(again.flatMap(pagesFor)),
    }] : []),
  ];
}

/** Tells of pages that look like a list of contents and could not be proved one, which stay in the book. */
function contentsItems(unsure: number[], numberOf: (page: number) => number | null): ReportItem[] {
  const pages = pagesOf(unsure.flatMap((page) => numberOf(page) ?? []));
  if (!pages.length) return [];
  return [{ level: "yellow", code: "contents-unsure", message: `有 ${pages.length} 頁可能是印刷目次，但頁碼和書中標題對不上，EPUB 保留了這些文字，請核對`, detail: pages.map((number) => `PDF 第 ${number} 頁`).join("\n"), pages }];
}

/** Tells of the entries of a list of contents, which is left out, that no title was found for, on their pages or facing them. */
function missedItems(missed: PagedContents["missed"], numberOf: (page: number) => number | null): ReportItem[] {
  if (!missed.length) return [];
  const pages = pagesOf(missed.flatMap(({ page }) => numberOf(page) ?? []));
  return [{ level: "yellow", code: "contents-missed", message: `印刷目次有 ${missed.length} 項，在所列頁碼找不到相同的標題，請核對章節標題`, detail: missed.map(({ page, text }) => `PDF 第 ${numberOf(page) ?? "?"} 頁的目次：${text}`).join("\n"), pages }];
}

export function sideItems(pages: number[], numberOf: (page: number) => number | null): ReportItem[] {
  const own = pages.flatMap((page) => numberOf(page) ?? []);
  if (!own.length) return [];
  return [{ level: "yellow", code: "columns-unsure", message: `有 ${own.length} 頁的文字並排，未能確定是逐欄還是逐行讀，EPUB 逐欄排列，請核對`, detail: own.map((number) => `PDF 第 ${number} 頁`).join("\n"), pages: own }];
}

/** A note in the margin is this narrow, of the width of the page. */
const MARGIN_WIDTH = 0.35;
/** What a label of a picture begins with. */
const LABEL = /^\s*[（(【]?\s*(?:(?:圖|图|表|照片)\s*[\d０-９一二三四五六七八九十:：]|fig(?:ure|\.)?\s*\d)/i;

/** Tells of the notes without a number that stand in the margin, as a book can only have them after a paragraph of their page, but for those in `elsewhere`. */
export function marginItems({ paragraphs, layout, usual, isVertical }: Pick<IdmlBook, "paragraphs" | "layout" | "usual" | "isVertical">, contents: Set<number>, numberOf: (page: number) => number | null, elsewhere: ReadonlySet<number> = new Set()): ReportItem[] {
  const flowing = new Set(paragraphs.filter((para) => !para.isPlaced && textOf(para).trim()).map(({ story }) => story));
  const flat = (box: Box): Box => (isVertical ? turned(box) : box);
  const own = paragraphs.filter((para, index) => {
    const text = textOf(para);
    if (!para.isPlaced || para.isPicture || para.isCaption || para.isLooseNote || para.table !== null || contents.has(index) || elsewhere.has(index) || !text.trim() || LABEL.test(text) || !para.size || para.size > SMALL * usual.size) return false;
    const { width, height } = layout.pages[para.page]!;
    const frames = layout.frames.filter(({ page }) => page === para.page);
    const box = frames.find(({ story }) => story === para.story)?.box;
    if (!box || flat(box).x1 - flat(box).x0 > MARGIN_WIDTH * (isVertical ? height : width)) return false;
    return frames.some((one) => {
      const both = clipped(flat(one.box), flat(box));
      return flowing.has(one.story) && both.x1 <= both.x0 && both.y1 > both.y0;
    });
  });
  return paraItem(own, [], numberOf, { level: "yellow", code: "margin-notes", message: `頁邊有 ${own.length} 段沒有註號的文字，已放在同頁的段落之後，請核對位置` });
}

/** Words that are an address themselves. */
const ADDRESS = /^(?:https?:\/\/|www\.)|@|\.[a-z]{2,}(?:\/|$)/i;

/** What links to an address, words in several looks being one link, with the letters up to the end of its first. */
function linksOf({ inlines }: Pick<StoryPara, "inlines">): { link: string; text: string; before: string }[] {
  const links: { link: string; text: string; before: string }[] = [];
  let open: string | null = null;
  for (const [index, one] of inlines.entries()) {
    if (!isRun(one)) continue;
    const isOpen = open !== null && open === one.marks.link;
    open = one.marks.link;
    if (open === null || !isAddress(open)) continue;
    if (isOpen) links.at(-1)!.text += one.text;
    else links.push({ link: open, text: one.text, before: lettersOf(textOf({ inlines: inlines.slice(0, index + 1) })) });
  }
  return links.map((one) => ({ ...one, text: one.text.trim() }));
}

/** The addresses that words link to, which print does not show, so nobody may have looked at them. */
function linkItems(paragraphs: BookPara[], notes: Map<string, StoryPara[]>, contents: Set<number>, numberAt: (para: BookPara, letters: string) => number | null): ReportItem[] {
  const rows: { page: number | null; text: string }[] = [];
  paragraphs.forEach((para, index) => {
    if (contents.has(index)) return;
    for (const own of [para, ...notesOf(para).flatMap((id) => notes.get(id) ?? [])]) {
      for (const { link, text, before } of linksOf(own)) {
        const isSaid = !text || ADDRESS.test(text) || link.includes(text);
        if (!isSaid) rows.push({ page: numberAt(para, before), text: `「${text.slice(0, 40)}」連到 ${link}` });
      }
    }
  });
  if (!rows.length) return [];
  return [{ level: "yellow", code: "links-on-words", message: `有 ${rows.length} 處文字帶有連結，印刷上看不到網址，EPUB 保留連結，請核對是否需要`, detail: rows.map(({ page, text }) => `PDF 第 ${page ?? "?"} 頁：${text}`).join("\n"), pages: pagesOf(rows.flatMap(({ page }) => page ?? [])) }];
}

/** One row of the report on some paragraphs and notes, none where there are none; `more` is what each says after its words. */
function paraItem(own: BookPara[], inNotes: StoryPara[], numberOf: (page: number) => number | null, item: Pick<ReportItem, "level" | "code" | "message">, more: (para: StoryPara) => string = () => ""): ReportItem[] {
  if (!own.length && !inNotes.length) return [];
  return [{
    ...item,
    detail: [...own.map((para) => `${excerptOn(numberOf(para.page), para)}${more(para)}`), ...inNotes.map((para) => `註釋：${textOf(para).trim().slice(0, 40)}${more(para)}`)].join("\n"),
    pages: pagesOf(own.flatMap(({ page }) => numberOf(page) ?? [])),
  }];
}

/** Letters this many times as large as those on either side may be a title that print has as a drawing. */
const TITLED = 1.2;

/**
 * The paragraphs that are all in no colour and that print has not, each with its page: print must have the nearest words of their story there to tell.
 * A title may be there as a drawing over them, and stays.
 */
function unprintedParas(stories: Map<string, StoryPara[]>, frames: Map<string, TextFrame[]>, print: PrintedPage[], offset: number): { para: StoryPara; page: number }[] {
  /** What a list of contents may have: a line of its own in another story, but for the number of a page. */
  const named = (para: StoryPara): string => lettersOf(textOf(para)).replace(/\p{N}+$/u, "");
  const isNamed = (para: StoryPara, id: string): boolean => [...stories].some(([other, all]) => other !== id && all.some((one) => named(one) === named(para)));
  return [...stories].flatMap(([id, all]) => {
    if (!all.some(({ unseen }) => unseen)) return [];
    const pages = [...new Set((frames.get(id) ?? []).map(({ page }) => page))].filter((page) => print[page + offset]);
    const said = pages.map((page) => print[page + offset]!.letters).join("");
    const pageOf = (para: StoryPara | undefined): number | undefined => {
      const letters = para ? lettersOf(textOf(para)).slice(0, WORD) : "";
      return pages.find((page) => print[page + offset]!.letters.includes(letters));
    };
    const canTell = (para: StoryPara): boolean => !para.unseen && lettersOf(textOf(para)).length >= PROBE_MIN;
    return all.flatMap((para, at) => {
      // Rows, and those that hold something else, stay as they are.
      if (!para.unseen || para.table !== null || para.story !== id || para.inlines.some(({ kind }) => kind === "graphic" || kind === "note") || said.includes(lettersOf(textOf(para)))) return [];
      const beside = [all.slice(0, at).reverse().find(canTell), all.slice(at + 1).find(canTell)].filter((one) => one !== undefined);
      if (beside.length && beside.every(({ size }) => (para.size ?? 0) > (size ?? Infinity) * TITLED) || isNamed(para, id)) return [];
      const near = beside.map(pageOf);
      const [page] = near;
      return page !== undefined && !near.includes(undefined) ? [{ para, page }] : [];
    });
  });
}

/** Tells of the letters in no colour, which are left out, and of the signs © put in. Print must have the text without the former for them to be surely unseen. */
function unseenItems(paragraphs: BookPara[], notes: StoryPara[], gone: { para: StoryPara; page: number }[], print: PrintedPage[], offset: number, numberOf: (page: number) => number | null): ReportItem[] {
  const isIn = (pages: PrintedPage[], text: string): boolean => pages.some(({ letters }) => letters.includes(lettersOf(text)));
  const isUnseen = (para: StoryPara, pages: PrintedPage[]): boolean => para.unpainted!.every(({ whole, kept }) => isIn(pages, kept) && !isIn(pages, whole));
  const pageOf = ({ page }: BookPara): PrintedPage[] => print.slice(page + offset, page + offset + 1);
  const [own, inNotes] = [paragraphs.filter(({ unpainted }) => unpainted), notes.filter(({ unpainted }) => unpainted)];
  const [sure, sureNotes] = [own.filter((para) => isUnseen(para, pageOf(para))), inNotes.filter((para) => isUnseen(para, print))];
  const [open, openNotes] = [own.filter((para) => !sure.includes(para)), inNotes.filter((para) => !sureNotes.includes(para))];
  const said = ({ unpainted }: StoryPara): string => `（沒有放入「${unpainted!.map(({ text }) => text).join("")}」）`;
  const isHeld = ({ unseen = [] }: StoryPara, pages: PrintedPage[]): boolean => unseen.some((text) => !isIn(pages, text));
  const [held, heldNotes] = [paragraphs.filter((para) => isHeld(para, print.slice(Math.max(0, para.page + offset), para.page + offset + 2))), notes.filter((para) => isHeld(para, print))];
  const [restored, restoredNotes] = [paragraphs.filter(({ isRestored }) => isRestored), notes.filter(({ isRestored }) => isRestored)];
  return [
    ...paraItem(sure, sureNotes, numberOf, { level: "green", code: "unpainted-letters", message: `有 ${sure.length + sureNotes.length} 段內有沒有填色的字，印刷時看不見，沒有放入 EPUB` }, said),
    ...paraItem(open, openNotes, numberOf, { level: "yellow", code: "unpainted-unsure", message: `有 ${open.length + openNotes.length} 段內有沒有填色的字，沒有放入 EPUB，但未能在 PDF 確認印刷時看不見，請核對` }, said),
    ...(gone.length ? [{ level: "green" as const, code: "unpainted-paragraphs", message: `有 ${gone.length} 段全段沒有填色，PDF 沒有印出，沒有放入 EPUB`, detail: gone.map(({ para, page }) => excerptOn(numberOf(page), para)).join("\n"), pages: pagesOf(gone.flatMap(({ page }) => numberOf(page) ?? [])) }] : []),
    ...paraItem(held, heldNotes, numberOf, { level: "yellow", code: "unpainted-kept", message: `有 ${held.length + heldNotes.length} 段有全段或全格沒有填色的字，未能在 PDF 確認印刷時是否看得見，仍保留在 EPUB，請核對` }),
    ...paraItem(restored, restoredNotes, numberOf, { level: "green", code: "copyright-restored", message: `有 ${restored.length + restoredNotes.length} 段的 © 在 INDD 沒有字碼，已按前後文字補上` }),
  ];
}

function readItems(unread: Set<string>, paragraphs: BookPara[], notes: Map<string, StoryPara[]>, contents: Set<number>, numberOf: (page: number) => number | null): ReportItem[] {
  const items: ReportItem[] = [];
  if (unread.size) {
    items.push({ level: "yellow", code: "idml-unread", message: "INDD 內有未支援的內容，沒有輸出，請核對", detail: [...unread].join(", ") });
  }
  const missing = paragraphs.flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "note" && !notes.get(one.id)?.length ? [one.id] : [])));
  const labels = paragraphs.filter(({ isLabelUnsure }, index) => isLabelUnsure && !contents.has(index));
  items.push(...paraItem(labels, [], numberOf, { level: "yellow", code: "label-with-text", message: `有 ${labels.length} 段用定位點把標籤和內文分開，EPUB 沒有分段，請核對` }));
  if (missing.length) items.push({ level: "red", code: "note-without-text", message: `有 ${missing.length} 個註號找不到註釋內容` });
  const used = new Set([...paragraphs, ...[...notes.values()].flat()].flatMap(notesOf));
  const loose = [...notes].filter(([id, body]) => !used.has(id) && body.length);
  if (loose.length) {
    items.push({ level: "red", code: "note-without-reference", message: `有 ${loose.length} 條註釋在正文找不到註號`, detail: loose.map(([, body]) => textOf(body[0]!).slice(0, 40)).join("\n") });
  }
  return items;
}
