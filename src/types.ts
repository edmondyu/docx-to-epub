import type { Document, Element } from "@xmldom/xmldom";
import type { Bookmarks } from "./build/bookmarks.js";
import type { FootnoteCollector } from "./build/footnotes.js";
import type { StyleResolver } from "./docx/styles.js";
import type { TableCapture } from "./tables/capture.js";

export interface DocxPackage {
  document: Document;
  styles: Document | null;
  numbering: Document | null;
  footnotes: Document | null;
  /** Read only to report endnotes, which the build does not support. */
  endnotes: Document | null;
  /** Main document relationships: id to zip path, or to the URL when external. */
  rels: Map<string, string>;
  /** The same of the footnotes, whose ids are apart from the main document's. */
  footnoteRels: Map<string, string>;
  /** Images of the main document, keyed by zip path; empty when opened without media. */
  media: Map<string, Uint8Array>;
}

export interface HiddenRemoval {
  kind: "vanish" | "webHidden";
  /** Position among the w:p elements of the stripped root, counted before any removal. */
  paragraph: number;
  chars: number;
  /** The first 20 characters removed. */
  preview: string;
}

export interface HiddenResult {
  removals: HiddenRemoval[];
  /** Paragraphs whose mark is hidden, kept for their visible content. */
  keptHiddenMarks: number[];
}

export interface ParaInfo {
  /**
   * Position among the body's paragraphs, those in tables included,
   * after content controls and hidden text are removed.
   */
  index: number;
  text: string;
  styleId: string;
  styleName: string;
  /** The fourth is only for a book made from InDesign. */
  headingLevel: 0 | 1 | 2 | 3 | 4;
  fontSizePt: number | null;
  bold: boolean;
  centered: boolean;
  pageBreakBefore: boolean;
  inTable: boolean;
  hasImage: boolean;
}

export interface ReportItem {
  level: "red" | "yellow" | "green";
  code: string;
  message: string;
  paragraph?: number;
  chapter?: string;
  detail?: string;
  /** The pages of the PDF it is about, counted from 1, for a book made from InDesign. */
  pages?: number[];
}

export interface AnalyzeResult {
  paragraphs: ParaInfo[];
  outline: { index: number; level: 1 | 2 | 3; text: string }[];
  headingsConsistent: boolean;
  /** Alt texts that read as captions the author wrote, one per picture, for `options.altCaptions`. */
  captionAlts: string[];
  report: ReportItem[];
}

/** The three-font palette: 明體, 黑體 and 楷體, as in the guide's mfont/gfont/kfont. */
export type FontClass = "m" | "g" | "k";

/** A link of the manuscript to an address outside it. */
export interface Link {
  /** The address as Word has it. */
  target: string;
  /** The address as output, null when it is not. */
  href: string | null;
  /** The bookmark that a link within the document leads to. */
  bookmark?: string;
}

export interface LinkIssue {
  /** Whether the link is left out, or its words are another address than its own. */
  kind: "dropped" | "differs";
  shown: string;
  target: string;
}

export interface RunContext {
  styles: StyleResolver;
  /** The body font, whose runs get no font class. */
  dominantFont: FontClass;
  footnotes: FootnoteCollector;
  /** Inline colours as RRGGBB, which are not output, for `inline-colour-dropped`. */
  colours: Set<string>;
  /** The link of each element of the text that has one. */
  links: Map<Element, Link>;
  /** Whether links to addresses are left out, as in a heading, which the table of contents repeats. */
  plainLinks?: boolean;
  linkIssues: LinkIssue[];
  /** The links within the book; without it only their words are kept. */
  bookmarks?: Bookmarks;
  /** [u:] and [gap:] classes that style-standard.css does not define. */
  droppedClasses: Set<string>;
  /** 盤古之白 per w:t and across runs, as the Python does; none when not given. */
  pangu?: PanguOptions;
}

export type BlockName =
  | "poem"
  | "box"
  | "summary"
  | "intro"
  | "recipe"
  | "quote"
  | "term"
  | "doc"
  | "tip"
  | "colophon";

export type Marker =
  | { kind: "open" | "close"; block: BlockName }
  | { kind: "prefix"; prefix: "tight" | "cap" | "u"; classes?: string[] }
  | {
      kind: "line";
      line: "newpage" | "kicker" | "keepimg" | "hide-title" | "gap";
      classes?: string[];
    };

export const STRUCTURE_ROLES = ["h1", "h2", "h3", "body"] as const;

/** An AI or editor's call on a paragraph, at its `ParaInfo.index`, overriding the Word heading level. */
export interface StructureLabel {
  index: number;
  role: (typeof STRUCTURE_ROLES)[number];
  reason?: string;
}

/** Why a table cannot be set as lines of text. */
export type RowsProblem =
  /** Other than two or three columns, or a single row. */
  | "columns"
  | "merged-cells"
  | "nested-table"
  | "picture"
  | "empty-first-cell"
  /** Word numbers its rows in a way we cannot write out. */
  | "numbering"
  /** Its header has a note, or names a column with nothing in it. */
  | "header";

/** A table of the manuscript, frames of a single cell left out. */
export interface TableInfo {
  /** Counts from 1. */
  number: number;
  /** The `ParaInfo.index` of its first paragraph, by which `options.tablesAsRows` chooses it. */
  paragraph: number;
  /** The start of its text, to know it by. */
  opening: string;
  rows: number;
  columns: number;
  /** Why it cannot be set as lines of text, null when it can. */
  rowsProblem: RowsProblem | null;
  /** Whether cells below its first row are shaded, which lines of text would not show. */
  isShaded: boolean;
  /** What became of it, null when it is missing from the EPUB. */
  shownAs: "pictures" | "rows" | null;
}

/** A table the EPUB has as pictures, or as lines of text. */
export interface TableShown {
  number: number;
  /** The `ParaInfo.index` of all its paragraphs. */
  paragraphs: number[];
  shownAs: "pictures" | "rows";
  /** Those of `paragraphs` that name the columns, by the column, where the lines of text say them again for each row. */
  names: number[][];
  /** For each picture, how many of its alt text's first lines repeat the header that the first picture has. */
  repeatedLines: number[];
  /** How many of its cells hold pictures alone, for which the alt texts say （圖）. */
  pictureCells: number;
}

/** How much of a picture's width or height is cut off each side, from 0 to 1. */
export interface ImageCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How Word shows a picture, less its size. */
export interface ImageShown {
  /** What the author cut off, which the file still holds. */
  crop?: ImageCrop;
  /** How far it is turned clockwise, in degrees. */
  turn: number;
  /** Whether its shape is other than a rectangle. */
  isShaped: boolean;
}

export interface ImageRef {
  /** The manifest id, such as image_001. */
  id: string;
  /** The path under the package root, such as Images/image_001.png. */
  href: string;
  data: Uint8Array;
  mediaType: string;
  alt: string;
  /** Where the picture first appears in the docx, for the report. */
  paragraph?: number;
  relId?: string;
  /** How Word shows it, until `processImages` has cropped it so. */
  shown?: ImageShown;
  /** Whether it has words in it, which must stay legible. */
  hasWords?: boolean;
  /** Whether it is a QR code. */
  isCode?: boolean;
  /** Whether it was put upright, and so is as wide as its place in print is high. */
  isTurned?: boolean;
  /** What that code says, mostly an address. */
  code?: string;
  /** A table's picture, drawn at the size wanted, which is stored as it is. */
  isTable?: boolean;
}

export interface Chapter {
  /** The heading text, or for a page without one, the title its page should carry. */
  title: string;
  level: 1 | 2 | 3;
  html: string;
  /** Whether its heading is visually hidden, as on a plate page. */
  hidden: boolean;
  subnav: { id: string; title: string; level: number }[];
  /** Whether the page has an entry in the table of contents. */
  nav: boolean;
  /** A page without a heading before the first Heading 1, such as a title page. */
  isFrontMatter: boolean;
  pageClass: "main" | "photo";
}

/** A list of contents within the manuscript, which the EPUB's own table of contents makes needless. */
export interface ContentsPage {
  /** Whether lines right after it still look like entries, so that it may go on. */
  isPartial: boolean;
  /** The `ParaInfo.index` of its lines, its title first. */
  paragraphs: number[];
  lines: string[];
  /** Those of `paragraphs` between its entries that may be none of it, as they have no page number and repeat no heading. */
  strays: number[];
  /** Whether it is only the line above a table of contents Word made, which is gone already. */
  isTitleOnly: boolean;
  /** Whether most of its entries lead to their place in the book. */
  hasLinks: boolean;
}

/** Blank lines between two body paragraphs that may be a scene break. */
export interface BlankLines {
  /** The `ParaInfo.index` of the paragraph after them. */
  paragraph: number;
  blanks: number;
  /** That paragraph's place, as an author would look it up. */
  at: string;
}

/** What becomes of the page breaks within chapters: a new page, a line of asterisks, or nothing. */
export type PageBreakMode = "keep" | "star" | "drop";

/** A page break within a chapter. */
export interface PageBreak {
  /** The `ParaInfo.index` of the paragraph it is in or next to. */
  paragraph: number;
  /** The chapter's title, "" when it has none. */
  chapter: string;
  /** The start of what follows it. */
  text: string;
  /** False within a paragraph or a box, which it would cut in two; the text then reads on. */
  isPlaced: boolean;
}

/** One note an author typed. */
export interface TypedNote {
  n: number;
  /** Its number and what follows it, as typed; empty when Word numbers it. */
  prefix: string;
  /** The `ParaInfo.index` of its lines. */
  paragraphs: number[];
  /** Its lines, the prefix included. */
  lines: string[];
}

/** Where the text refers to a typed note. */
export interface TypedMark {
  n: number;
  /** The `ParaInfo.index` of its paragraph, and where it stands in that text. */
  paragraph: number;
  at: number;
  /** The mark as typed, brackets included. */
  mark: string;
  /** The words on either side, for the author to know the place by. */
  before: string;
  after: string;
}

/** The notes an author typed at the end of a chapter instead of using Word's footnotes. */
export interface TypedNotes {
  /** The `ParaInfo.index` of the line that heads them, by which `options.typedNotes` chooses them. */
  paragraph: number;
  /** The chapter's title, "" when it has none. */
  chapter: string;
  /** The line that heads them, such as 註釋. */
  title: string;
  notes: TypedNote[];
  marks: TypedMark[];
  /** The whole text of each paragraph with a mark, by its index. */
  texts: Record<number, string>;
  /** Whether the marks are superscript or in brackets, which numbers of other kinds rarely are. */
  isSure: boolean;
  /** Why they cannot be made footnotes, in words for the author; none when each note has its one mark, in order. */
  problems: string[];
}

/** A short line right after a picture, which may be its caption. */
export interface PossibleCaption {
  /** Its `ParaInfo.index`. */
  paragraph: number;
  text: string;
  /** Whether it is set as a caption unless `options.notCaptions` has it, as it shares the picture's paragraph. */
  isTaken: boolean;
}

export interface ChaptersResult {
  chapters: Chapter[];
  footnoteCount: number;
  images: ImageRef[];
  review: ReportItem[];
  blankLines: BlankLines[];
  possibleCaptions: PossibleCaption[];
  contentsPages: ContentsPage[];
  /** The name of a Google Docs tab that heads the text, null when none does. */
  tabName: string | null;
  pageBreaks: PageBreak[];
  typedNotes: TypedNotes[];
  tables: TableInfo[];
  shownTables: TableShown[];
  /** The `ParaInfo.index` of all the paragraphs of each table that is neither. */
  missingTables: number[][];
  /** The chapter titles in 《》 or 〈〉, when most are. */
  markedTitles: string[];
  /** The body font, which houseAppendix sets when it is not 明體. */
  dominantFont: FontClass;
}

export interface PanguOptions {
  /** `tight` puts no space around a 破折號. */
  dash: "space" | "tight";
  /** `tight` puts no space after a ……. */
  ellipsis: "space" | "tight";
}

export type DashMode = "keep" | "double" | "single";

export interface HouseTypoResult {
  xhtml: string;
  changes: { noteSpaces: number; apostrophes: number; ellipses: number };
  /** Snippets around a word-initial ‘, which only a person can tell from an opening quote. */
  review: string[];
}

export type HouseTypoIssue = [
  kind: "note-spacing" | "curly-apostrophe" | "midline-ellipsis" | "check-opening-quote",
  snippet: string,
];

export interface ImageBox {
  maxWidth: number;
  maxHeight: number;
}

export interface ImageProcessor {
  /** The dimensions as displayed, after EXIF orientation. */
  size(data: Uint8Array): Promise<{ width: number; height: number }>;
  /** Recompressed to fit the box, with the media type of the bytes returned. */
  fit(data: Uint8Array, mediaType: string, box: ImageBox): Promise<{ data: Uint8Array; mediaType: string }>;
  /**
   * What is left inside the crop, of the picture as displayed, in a lossless format.
   * Without it, cropped pictures are output whole and reported.
   */
  crop?(data: Uint8Array, crop: ImageCrop): Promise<Uint8Array>;
  /** `changed` when the input was not already an sRGB or grey JPEG, and so was re-encoded. */
  toSrgbJpeg(data: Uint8Array): Promise<{ data: Uint8Array; changed: boolean }>;
}

/** The book's metadata, as written into the OPF. */
export interface BookMeta {
  title: string;
  author: string;
  publisher?: string;
  isbn?: string;
  /** The publication date, such as 2026-12-23. */
  date?: string;
  /** zh-TW when not given. */
  lang?: string;
  description?: string;
  tags?: string[];
}

export interface CoverImage {
  data: Uint8Array;
  mediaType: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export interface EpubInput {
  meta: BookMeta;
  chapters: Chapter[];
  images: ImageRef[];
  cover?: CoverImage;
  /** Per-book CSS appended to 3ook-extra.css, as `houseAppendix` makes. */
  houseAppendix: string;
  nav?: NavPlace;
}

/** What print says of its list of contents. */
export interface NavPlace {
  /** The chapter it stands before, by its position; unless given, the first with a heading. */
  before?: number;
  /** What it is called in Chinese. */
  name?: string;
}

export interface ConservationFinding {
  kind: "text-deleted" | "text-added" | "count-mismatch" | "text-moved" | "object-deleted";
  /** The normalised run of text, or for a count mismatch or an object lost, its block. */
  text: string;
  /** A chapter file and up to 20 characters of nearby text; the text alone where the block is not in the EPUB. */
  where: string;
}

export interface ConservationResult {
  /**
   * No character deleted or added, no run of text deleted or added, no block held a different number of times,
   * and nothing but text lost with the lines left out.
   */
  ok: boolean;
  /** Characters the two sides do not share, which is the verdict. */
  ledger: { deleted: number; added: number };
  /** Where to look; `text-moved` is informational and does not fail the check. */
  findings: ConservationFinding[];
  /** The same without the words of `options.missingTables`, given where they are not all in the EPUB. */
  besidesTables?: Omit<ConservationResult, "besidesTables">;
}

/** Lines of the manuscript the EPUB lacks, as its author chose. */
export interface LinesLeftOut {
  lines: string[];
  /** The `ParaInfo.index` of each, without which the first place they stand together is taken for theirs. */
  paragraphs?: number[];
}

export interface ConservationOptions {
  /** The shortest run of characters reported as a finding, 8 when not given. */
  minRun?: number;
  /** The `BuildResult.markedTitles` of a book built with `stripTitleMarks`, whose headings may lack their marks. */
  strippedTitles?: string[];
  /** The lines left out of the EPUB, as the `BuildResult.contentsPages` of a book built with `dropContentsPages`. */
  droppedPages?: LinesLeftOut[];
  /** Those of the `BuildResult.typedNotes` that `options.typedNotes` made footnotes. */
  movedNotes?: TypedNotes[];
  /** The tables set as pictures, whose words are then looked for in the alt texts, or as lines of text. */
  tables?: TableShown[];
  /** The `ParaInfo.index` of all the paragraphs of each table the EPUB lacks, which `besidesTables` leaves aside. */
  missingTables?: number[][];
}

export interface BuildOptions {
  /** The heading level that starts a page, 1 when not given. */
  splitLevel?: 1 | 2;
  /** The deepest heading in the table of contents, never above splitLevel, which it defaults to. */
  navLevel?: 1 | 2 | 3 | 4;
  /** 盤古之白 between CJK and Latin text, on when not given, with none at a 破折號 or after a ……. */
  pangu?: boolean | Partial<PanguOptions>;
  /** Pictures' alt texts shown as captions; when not given they are not, and the report says so. */
  altCaptions?: boolean;
  /**
   * The paragraphs, by `BlankLines.paragraph`, whose blank lines before them become a scene break.
   * When not given none do, and the report says so.
   */
  sceneBreaks?: number[];
  /** The lines, by `PossibleCaption.paragraph`, set as captions of the pictures before them; when not given none are, and the report says so. */
  captions?: number[];
  /** Those `possibleCaptions` with `isTaken`, by `paragraph`, that are plain text after all. */
  notCaptions?: number[];
  /** Takes the 《》 or 〈〉 off chapter titles that stand in them; when not given they stay, and the report says so. */
  stripTitleMarks?: boolean;
  /** Leaves out the manuscript's own list of contents; when not given it stays, and the report says so. */
  dropContentsPages?: boolean;
  /** Leaves out the name Google Docs gives a tab, such as 分頁 1, where it heads the text; when not given it stays, and the report says so. */
  dropTabName?: boolean;
  /**
   * The typed notes, by `TypedNotes.paragraph`, made footnotes; those with `problems` never are.
   * When not given none are, and the report says so.
   */
  typedNotes?: number[];
  /**
   * The tables, by `TableInfo.paragraph`, set as lines of text, where `rowsProblem` is null.
   * It goes before a picture of the same table.
   */
  tablesAsRows?: number[];
  /** The page breaks within chapters; kept when not given, and the report lists them. */
  pageBreaks?: PageBreakMode;
  /** Bare URLs in the body made links, on when not given. */
  autolink?: boolean;
}

export interface BuildInput {
  docx: Uint8Array | ArrayBuffer;
  cover?: { data: Uint8Array; mediaType: "image/jpeg" | "image/png" };
  meta: BookMeta;
  /** AI or editor calls on paragraphs, overriding their Word heading levels. */
  structure?: StructureLabel[];
  options?: BuildOptions;
  /** The tables as `captureTables` cut them out of a PDF of the same manuscript; without it, they are reported red. */
  tables?: TableCapture;
  /** The entry's own processor when not given: canvas in the browser, sharp in Node. */
  images?: ImageProcessor;
}

export interface OutlineEntry {
  file: string;
  level: number;
  title: string;
}

export interface BuildResult {
  epub: Uint8Array;
  report: ReportItem[];
  conservation: ConservationResult;
  /** The pages in the table of contents, in spine order. */
  outline: OutlineEntry[];
  /** The blank lines `options.sceneBreaks` chooses from, listed whether chosen or not. */
  blankLines: BlankLines[];
  /** The lines `options.captions` chooses from, listed whether chosen or not. */
  possibleCaptions: PossibleCaption[];
  /** The lists of contents `options.dropContentsPages` is about, listed whether left out or not. */
  contentsPages: ContentsPage[];
  /** The name of a Google Docs tab that heads the text, which `options.dropTabName` is about; null when none does. */
  tabName: string | null;
  /** The page breaks within chapters, whatever `options.pageBreaks` makes of them. */
  pageBreaks: PageBreak[];
  /** The typed notes `options.typedNotes` chooses from, listed whether chosen or not. */
  typedNotes: TypedNotes[];
  /** The tables, and what became of each. */
  tables: TableInfo[];
  /** The chapter titles `options.stripTitleMarks` is about, empty unless most stand in 《》 or 〈〉. */
  markedTitles: string[];
}

/** One of the Word files of a book that came as several. */
export interface MergeFile {
  /** The file name, which gives the order, and the title when the text has none. */
  name: string;
  data: Uint8Array | ArrayBuffer;
  /** Whether the names of Google Docs' tabs above its text stay, the first as its title, rather than go. */
  keepTabNames?: boolean;
}

export interface MergePart {
  /** Position in the files given. */
  index: number;
  name: string;
  /** What the chapter is called. */
  title: string;
  /** Where the title is from: the file's first heading, its first line, or the file name. */
  titleFrom: "heading" | "text" | "name";
  /** The names of Google Docs' tabs above its text, such as 分頁 1, which mergeDocx leaves out unless `keepTabNames`. */
  tabNames: string[];
  /** Whether the file only lists the other files' titles, and so is best left out. */
  isOutline: boolean;
  /** Whether neither a number nor a word such as 序 says where the file goes. */
  isUnplaced: boolean;
}

export interface MergePlan {
  /** The files in the order proposed. */
  parts: MergePart[];
  /** Numbers the file names skip. */
  missing: string[];
  /** Numbers more than one file name has. */
  duplicates: string[];
}
