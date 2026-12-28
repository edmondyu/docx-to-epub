import type { FontClass } from "../types.js";
import type { ParaLook } from "./looks.js";

/** A box from the top left of its page, in points. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The class of a font, 仿宋 ("f") being apart: a passage in it stands out from a text in 明體, though a book may be set in it throughout. */
export type PrintFont = FontClass | "f";

/** How a run of text is set, apart from its paragraph. */
export interface Marks {
  bold: boolean;
  italic: boolean;
  /** A thick line over the letters marks them as a highlighter does; "unsure" for one between that and a line under them. */
  underline: "line" | "unsure" | "highlight" | null;
  strike: boolean;
  dots: boolean;
  position: "super" | "sub" | null;
  /** The same for what is only set small and off its line, which marks no note by itself. */
  shift?: "super" | "sub";
  font: PrintFont;
  /** The reading set beside it. */
  ruby: string | null;
  /** The address it links to. */
  link: string | null;
  /** The colour it is set in, only while a book is read and where that is no grey. */
  fill?: string;
  /** How heavy its letters are and the font, as "300 Family", only while a book is read. */
  weight?: string;
}

export type Inline =
  /** `isAuto` for a number or sign that InDesign draws, which its file does not have. */
  | { kind: "text"; text: string; marks: Marks; /** For a number that is but smaller than the words around, on their line. */ isSmall?: true; isAuto?: true; /** For a line to write on, which the file has as a drawing. */ isBlank?: true; /** For what print does not show, as it is drawn in no colour. */ isUnpainted?: true; /** For such letters with a line drawn along them. */ isLined?: true; /** For an arrow, which the file has as a drawing, that an ornament may be. */ isArrow?: true; ornament?: string | null; /** For a number set small and off its line, as that of a note is by hand. */ isLifted?: true }
  | { kind: "break" }
  /** Where the text refers to a note, by the note's id. */
  | { kind: "note"; id: string }
  /** A picture anchored in the text, by its `Graphic.id`; `ornament` is alike for the same small shape or file. */
  | { kind: "graphic"; id: string; ornament: string | null; /** For one that is there to be read, as a scale to mark a score on is, however small it is and however often it is there. */ isFigure?: true; /** The file it was placed from and how large it is, in points. */ placed?: { file: string; source?: string; width: number; height: number }; /** The sign of a list that it may be, for a plain dot. */ dot?: string; /** For one that stands for a letter: how high its picture is and how far under the foot of the line, in hundredths of the letters. */ inLine?: { high: number; under: number } }
  /** The end of a table's cell, or with `isWithin` of a paragraph in one, which keeps its words apart from the next. */
  | { kind: "gap"; isWithin?: true };

export interface StoryPara {
  /** Where in its text the first tab stands, which may set a label apart in a column of its own. */
  tab?: number;
  /** What stands before the letter of the first line that its other lines are set in to, by the sign for it. */
  setInHere?: string;
  /** What was among its words that print does not show, as it is drawn in no colour. */
  unpainted?: { text: string; whole: string; kept: string }[];
  /** Its words where all of them are in no colour, or those of its cells that are so, which are kept unless print shows none. */
  unseen?: string[];
  /** For one with a sign © that the file has no code for. */
  isRestored?: true;
  /** After how many letters of it a tab parts its words, as in a row of a table. */
  columnsAt?: number[];
  /** Whether it may begin with such a label, but too few lines around it do to tell. */
  isLabelUnsure?: boolean;
  /** Whether it is of a note typed at the foot of a page that no mark in the text refers to. */
  isLooseNote?: boolean;
  story: string;
  inlines: Inline[];
  styleName: string;
  /** The character style that all its words are in. */
  charStyle?: string;
  /** The size and weight most of its characters are set in, null when it has none. */
  size: number | null;
  /** The size of its largest letters, where they are not all of one. */
  largest?: number;
  /** The size of each of its lines, where breaks within it part them. */
  lineSizes?: (number | undefined)[];
  bold: boolean;
  align: "align-center" | "align-right" | null;
  /** Whether it is of full lines with only the last at the right. */
  isLastRight?: true;
  look: ParaLook;
  /** The colours its characters are set in. */
  colours?: string[];
  /** The fonts of its Chinese text that are of no class the book can show, as handwriting is, by how many letters are in each. */
  oddFonts?: Map<string, number>;
  /** How many Chinese letters are in fonts whose names tell no kind, which are taken for those of a text. */
  untoldLetters?: number;
  /** The plain lines and shapes drawn in it, or alone between it and another, alike for the same one: they are no part of its words, but told of. */
  drawn?: string[];
  /** The number InDesign draws before it, with the signs around it. */
  number?: string;
  /** The letters left out of it, as no one knows what signs they are in their font. */
  unknownSigns?: string[];
  /** Whether InDesign starts a new page or frame at it. */
  startsPage: boolean;
  /** The empty paragraphs right before it. */
  blanks: number;
  /** The table it is a row of, counted from 1 in the book, null outside tables. */
  table: number | null;
  /** How many rows right after this one of a table have no word, as those of a form to fill in. */
  blankRows?: number;
  /** Of such a row with cells that have nothing in them, whether each cell has. */
  cellsAmong?: boolean[];
  /** How a row of but one paragraph is aligned in its cell. */
  cellAlign?: StoryPara["align"];
}

/** Text of the file that is not in the EPUB, and why. */
export interface LeftOut {
  reason: "master" | "hidden" | "pasteboard" | "no-frame" | "not-in-pdf" | "running-head" | "endnote-story" | "contents" | "note-number" | "in-picture" | "title-ornament" | "unpainted" | "overset" | "no-glyph";
  /** One paragraph. */
  text: string;
  /** The page it is on as InDesign names it, null when on none. */
  page: string | null;
  /** The largest of its letters, in points, where known. */
  size?: number;
}

/** A note typed at the foot of a page or the end of a chapter, as the file has it, which became one of the book: what the check works out the rest from. */
export interface TypedNote {
  /** The paragraph its mark is in, with what stands before the mark and the mark itself. */
  paragraph: string;
  before: string;
  mark: string;
  /** What the note is typed as, its number included unless that is in a frame of its own. */
  body: string[];
  number: string;
  isNumberApart: boolean;
  /** The number of a mark that is drawn as a shape, which the file has no letter of. */
  drawnMark?: number;
  /** Its number where InDesign draws that, which the file has no letter of. */
  drawn?: number;
}

export interface TextFrame {
  story: string;
  page: number;
  box: Box;
  /** The columns its text runs through, where more than one. */
  columns?: number;
}

/** A shape that is drawn and holds no picture: a ground, a frame or a line. */
export interface DrawnShape {
  page: number;
  box: Box;
  isLine: boolean;
  colour: string;
  /** Whether its colour is that of the line around it, not of its ground. */
  isOutline: boolean;
  /** Of one that is filled and has none in it: how much of its colour, from 0 to 1, and the text in it, null for a shape that takes none. */
  fill?: { tint: number; story: string | null };
}

/** A placed picture, with the shape that shows it. */
export interface Graphic {
  id: string;
  page: number;
  /** All the pages it covers, `page` among them. */
  pages: number[];
  /** Those it only bleeds onto. */
  bled?: number[];
  /** Its visible box, from the top left of `page`. */
  box: Box;
  /** All of it, where the shape it is pasted into shows less. */
  whole?: Box;
  /** Where the PDF has all of it, from the top left of that page, when it was set anew there and is not in its own box. */
  reset?: { number: number; box: Box };
  /** Whether its caption is printed over it, so that images alone are to be drawn. */
  isUnderCaption?: boolean;
  /** Whether it stands in the text or a note, by which its place in the book is known. */
  isInText?: boolean;
  /** Whether it stands for a letter, whose size and foot in the line are those of its box, so that it is cut out as that is. */
  isLetter?: true;
  /** Whether names in frames of their own are on it, so that it is cut out with them. */
  hasNames?: true;
  /** Whether it is there to be marked, as a scale is, so that it goes with what it asks. */
  isFigure?: true;
  /** Whether the file placed in it was given a quarter turn there: the top of what it shows is then to the right or the left, unless that is how it was put upright. */
  turn?: "left" | "right";
  /** The name of the file it was placed from. */
  file: string;
  /** What tells that file from others of its name; none for what was pasted in. */
  source?: string;
}

export interface LayoutPage {
  name: string;
  /** Its name, after the place of its file where the book is of several, as each may have a page of that name: 2#17. */
  label: string;
  /** The place of its file, counted from 1, where the book is of several. */
  file?: number;
  /** The first page of the spread it is in. */
  spread: number;
  /** Whether only the PDF has it. */
  isAdded?: true;
  /** The number print has on it, where that is another. */
  printedName?: string;
  /** Where its top left stands in the file, by which the pages of a spread are laid out. */
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The number a page has in print. */
export const folioOf = ({ name, printedName = name }: LayoutPage): string => printedName;
