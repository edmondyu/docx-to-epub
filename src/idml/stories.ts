import type { Element, Node } from "@xmldom/xmldom";
import { hasHue, type readColours } from "./colours.js";
import { childElements, parseXml } from "../docx/xml.js";
import { FRAMES, SAME, drawnAs, isHidden, isItem, matrixWithin, placedFile, shapeOf, sourceOf, sizeOfItem, type Layout, type Matrix } from "./layout.js";
import { isImprintLabel } from "./imprint-labels.js";
import { append, mainOf } from "./lists.js";
import { settleWeights } from "./weights.js";
import { lookOf } from "./looks.js";
import { Counter, runningLists, withMark, typed, unmarked } from "./marks.js";
import { child, childrenOf, propertiesOf, runsDown, type IdmlPackage } from "./package.js";
import { alignOf, isBold, isLined, isOddFont, knownFont, isUnpainted, marksOf, opensPage, paragraphStyle, setOn, sizeOf, wholeOf, type IdmlStyles } from "./styles.js";
import { drawnArrow } from "./arrows.js";
import { HAS_LETTERS } from "../text/letters.js";
import { codeName, GLYPH, signWithoutCode, UNCODED, withSigns } from "./signs.js";
import type { Inline, Marks, StoryPara } from "./types.js";
import { UNSEEN } from "./unseen.js";
import { dotOf } from "./word-pictures.js";

export interface Stories {
  /** The paragraphs with something in them, by story, those of a table's rows and of anchored frames where they are read. */
  paragraphs: Map<string, StoryPara[]>;
  /** The paragraphs of each note, by the id its reference has. */
  notes: Map<string, StoryPara[]>;
  /** Paragraphs of the endnotes' story outside all notes. */
  outsideNotes: StoryPara[];
  /** Stories read within others, whose frames are anchored there. */
  anchored: Set<string>;
  tables: number;
  /** Text under a condition that is hidden, or in anchored frames that are. */
  hidden: string[];
  /** Text in no colour among other words, each run of it. */
  unpainted: string[];
  /** Kinds of elements in the text that are not known, and so not read. */
  unread: Set<string>;
  /** The letters in fonts of signs that no one knows the sign of, each by its font and code. */
  unknownSigns: string[];
  /** Those set in columns, from the right. */
  vertical: ReadonlySet<string>;
}

type Properties = Map<string, string>;
/** No drawing that parts scenes is higher than this, in points. */
const ORNAMENT_HEIGHT = 40;
const NONE: Properties = new Map();

const cleaned = (text: string): string =>
  text.replace(UNSEEN, (one) => (one === UNCODED ? one : "")).replace(/[\t\u00a0\u2000-\u200a\u202f\u205f]/g, " ");

/** The words of several paragraphs as of one, kept apart. */
export const gapped = (paragraphs: Pick<StoryPara, "inlines">[], isWithin = false): Inline[] => paragraphs.flatMap((para, i): Inline[] => (i ? [{ kind: "gap", ...(isWithin && { isWithin }) }, ...para.inlines] : para.inlines));

export const textOf = ({ inlines }: Pick<StoryPara, "inlines">): string =>
  inlines.map((one) => (one.kind === "text" ? one.text : one.kind === "break" ? "\n" : one.kind === "gap" ? "\u3000" : "")).join("");

/** Lines as one, where only Latin words are kept apart. */
export const unbroken = (text: string): string => text.replace(/(?<=[\p{Script=Latin}\d,.:;!?)\]"'’%])\s*\n\s*(?=[\p{Script=Latin}\d(["'‘])/gu, " ").replace(/\s*\n\s*/g, "");

/** Whether InDesign draws a number or a sign before it, as in a list. */
export const isListItem = ({ inlines }: Pick<StoryPara, "inlines">): boolean => inlines.some((one) => one.kind === "text" && one.isAuto);

/** What stands together in one cell or frame as one, but for the items of a list, which are told apart. */
export const saidTogether = (lines: { text: string; isItem: boolean }[]): string => {
  const said = lines.reduce((all, { text, isItem: isNext }) => (!text || !all ? all + text : `${all}${isNext && !/\p{P}$/u.test(all) ? "、" : "\n"}${text}`), "");
  return unbroken(said);
};

const EXCERPT = 24;
export const excerpt = (text: string): string => `「${text.replace(/\s+/g, " ").slice(0, EXCERPT)}${text.length > EXCERPT ? "⋯⋯" : ""}」`;

/** How a paragraph is told of: its page of the PDF and its first words. */
export const excerptOn = (number: number | null, para: Pick<StoryPara, "inlines">): string => `PDF 第 ${number ?? "?"} 頁：${textOf(para).trim().slice(0, 40)}`;

export const notesOf = ({ inlines }: Pick<StoryPara, "inlines">): string[] => inlines.flatMap((one) => (one.kind === "note" ? [one.id] : []));

const hasContent = (para: StoryPara): boolean =>
  para.inlines.some((one) => one.kind === "note" || one.kind === "graphic") || textOf(para).trim() !== "";

/** The conditions whose text does not show, by their Self. */
export const hiddenConditions = (map: Element): Set<string> => new Set(childrenOf(map, "Condition").filter((one) => one.getAttribute("Visible") === "false").map((one) => one.getAttribute("Self") ?? ""));
export const isUnder = (range: Element, conditions: ReadonlySet<string>): boolean => (range.getAttribute("AppliedConditions") ?? "").split(" ").some((id) => conditions.has(id));

/** Reads the text of all stories. */
export function readStories(pkg: IdmlPackage, styles: IdmlStyles, layout: Layout, colours: ReturnType<typeof readColours>): Stories {
  return new StoryReader(pkg, styles, layout, colours).read();
}

/** A paragraph being read. */
type TextInline = Inline & { kind: "text" };

/** A line that may be one to write on. */
interface Blank {
  /** How many letters it is as wide as. */
  letters: number;
  look: string;
  /** How many tabs that part its words stand before it, and whether the first of all comes after. */
  columns: number;
  isBeforeTab: boolean;
}

interface Draft extends StoryPara {
  sizes: Map<number, number>;
  boldChars: number;
  chars: number;
  /** Counts how its letters in no colour are set, which matters only where it has no others. */
  unseenCounts: (() => void)[];
  fills: Set<string>;
  oddFonts: Map<string, number>;
  /** The character styles its words are in, "" where none. */
  charStyles: Set<string>;
  properties: Properties;
  /** Read after it, as anchored frames are paragraphs of their own. */
  after: StoryPara[];
  /** Whether a table stands right before or after it, so that nothing in it is no blank line. */
  isRest: boolean;
  /** How many letters each of its lines has of each size. */
  lines: Map<number, number>[];
  /** Its numbers that stand off the line, with the size of each. */
  lifted: { inline: TextInline; size: number; isOnLine: boolean }[];
  /** Those off their line, by how far. */
  shifted: { inline: TextInline; size: number; shift: number }[];
  /** The lines drawn level in it, by the empty text in the place of each. */
  blankLines: Map<TextInline, Blank>;
}

/** Where a walk stands: its paragraph, and the note its endnote's story is in. */
interface Cursor {
  out: StoryPara[];
  cur: Draft | null;
  story: string;
  blanks: number;
  startsPage: boolean;
  note: string | null;
  /** What is drawn on lines of its own since the last paragraph. */
  drawn: string[];
}

class StoryReader {
  private readonly links: Map<string, string>;
  private readonly hiddenConditions: Set<string>;
  private readonly found: Stories = {
    paragraphs: new Map(), notes: new Map(), outsideNotes: [], anchored: new Set(), tables: 0, hidden: [], unpainted: [], unread: new Set(), unknownSigns: [], vertical: new Set(),
  };
  private readonly roots = new Map<string, Element>();
  private readonly counter: Counter;
  private readonly isRunning: boolean;

  constructor(
    pkg: IdmlPackage,
    private readonly styles: IdmlStyles,
    private readonly layout: Layout,
    private readonly colours: ReturnType<typeof readColours>,
  ) {
    const map = parseXml(pkg.designmap).documentElement!;
    const addresses = new Map(
      childrenOf(map, "HyperlinkURLDestination").map((one) => [one.getAttribute("Self") ?? "", one.getAttribute("DestinationURL") ?? ""]),
    );
    this.links = new Map(
      childrenOf(map, "Hyperlink").flatMap((one) => {
        const address = addresses.get(propertiesOf(one).get("Destination") ?? "");
        return address ? [[one.getAttribute("Source") ?? "", address]] : [];
      }),
    );
    this.hiddenConditions = hiddenConditions(map);
    const running = runningLists(childrenOf(map, "NumberingList"));
    this.isRunning = running.size > 0;
    this.counter = new Counter(running);
    this.found.vertical = new Set([...pkg.stories].flatMap(([id, xml]) => (runsDown(xml) ? [id] : [])));
    for (const [id, xml] of pkg.stories) {
      const root = child(parseXml(xml).documentElement!, "Story");
      if (root) this.roots.set(id, root);
    }
  }

  read(): Stories {
    for (const [id, root] of this.roots) {
      for (const frame of Array.from(root.getElementsByTagName("*"))) {
        const story = FRAMES.has(frame.localName!) ? frame.getAttribute("ParentStory") : null;
        if (story && story !== id) this.found.anchored.add(story);
      }
    }
    // Only lists that count on from story to story go by the order.
    for (const [id, root] of this.isRunning ? this.inPrint() : this.roots) {
      if (root.getAttribute("IsEndnoteStory") === "true") this.endnotes(id, root);
      else if (!this.found.anchored.has(id)) this.found.paragraphs.set(id, this.story(id, root));
    }
    const read = new Map(this.found.paragraphs);
    this.found.paragraphs.clear();
    for (const id of this.roots.keys()) if (read.has(id)) this.found.paragraphs.set(id, read.get(id)!);
    // Frames anchored where they are hidden.
    for (const id of this.found.anchored) {
      const root = this.roots.get(id);
      if (root && !this.found.paragraphs.has(id)) this.found.hidden.push(...this.story(id, root).map(({ inlines }) => textOf({ inlines: typed(inlines) })));
    }
    settleWeights([...this.found.paragraphs.values(), ...this.found.notes.values(), this.found.outsideNotes].flat());
    return this.found;
  }

  /** The stories in the order print has them, those it has not after them. */
  private inPrint(): [string, Element][] {
    const side = this.layout.isRightToLeft ? -1 : 1;
    const row = ({ y0 }: { y0: number }): number => Math.round(y0 / ROW);
    const frames = [...this.layout.frames].sort(({ page: a, box: p }, { page: b, box: q }) => a - b || row(p) - row(q) || side * (p.x0 - q.x0));
    return [...new Set([...frames.map(({ story }) => story), ...this.roots.keys()])].flatMap((id): [string, Element][] => (this.roots.has(id) ? [[id, this.roots.get(id)!]] : []));
  }

  private story(id: string, root: Element): StoryPara[] {
    const cursor = this.cursor(id);
    this.ranges(root, cursor);
    this.end(cursor);
    // A story of shapes alone is on no page of text, and the check of the PDF tells of those.
    const last = cursor.out.at(-1);
    if (last && cursor.drawn.length) last.drawn = [...(last.drawn ?? []), ...cursor.drawn];
    return labelsApart(cursor.out.map((para, at) => underLine(asFigures(para, cursor.out[at - 1], cursor.out[at + 1]), cursor.out[at - 1])));
  }

  private cursor(story: string): Cursor {
    return { out: [], cur: null, story, blanks: 0, startsPage: false, note: null, drawn: [] };
  }

  private endnotes(id: string, root: Element): void {
    const cursor = this.cursor(id);
    this.ranges(root, cursor);
    this.end(cursor);
    this.found.outsideNotes.push(...cursor.out);
  }

  private open(range: Element, cursor: Cursor): Draft {
    if (cursor.cur) return cursor.cur;
    const id = paragraphStyle(range);
    const properties = setOn(this.styles, range);
    cursor.cur = {
      story: cursor.story, inlines: [], styleName: this.styles.nameOf(id), size: null, bold: false, align: alignOf(properties), ...(properties.get("Justification") === "RightJustified" && { isLastRight: true as const }), look: lookOf(properties),
      startsPage: cursor.startsPage || opensPage(properties.get("StartParagraph")), blanks: cursor.blanks, table: null,
      sizes: new Map(), boldChars: 0, chars: 0, unseenCounts: [], fills: new Set(), oddFonts: new Map(), charStyles: new Set(), properties, after: [], isRest: false, lifted: [], shifted: [], blankLines: new Map(), lines: [new Map()],
    };
    cursor.startsPage = false;
    return cursor.cur;
  }

  private outOf({ note, out }: Cursor): StoryPara[] {
    return note === null ? out : this.found.notes.get(note)!;
  }

  /** Ends the paragraph being read, and gives it to its note or its story. */
  private end(cursor: Cursor): void {
    const draft = cursor.cur;
    cursor.cur = null;
    if (!draft) return;
    if (!draft.chars) for (const count of draft.unseenCounts) count();
    const { sizes, boldChars, chars, unseenCounts: _, fills, charStyles, properties, after, isRest, lifted, blankLines, lines, shifted, ...para } = draft;
    para.size = mainOf(sizes) ?? sizeOf(properties);
    if (sizes.size > 1) para.largest = Math.max(...sizes.keys());
    if (lines.length > 1) para.lineSizes = lines.map(mainOf);
    para.bold = chars > 0 ? boldChars * 2 > chars : isBold(properties);
    for (const { inline, size, isOnLine } of lifted) if (para.size !== null && size <= LIFTED * para.size && !(isOnLine && inline.marks.position)) inline[isOnLine ? "isSmall" : "isLifted"] = true;
    const off = new Map(shifted.flatMap(({ inline, size, shift }) => {
      const position = para.size === null ? null : shiftOf(shift, size, para.size);
      return position ? [[inline as Inline, position] as const] : [];
    }));
    // Brackets and the like alone are so only with what is beside them.
    for (const run of runsTogether(para.inlines, off)) if (run.some((one) => !off.has(one) || RAISES.test(one.text))) for (const one of run) if (off.has(one)) one.marks = { ...one.marks, shift: off.get(one) };
    const drawn = [...cursor.drawn, ...(para.drawn ?? []), ...fillBlanks(para, blankLines)];
    cursor.drawn = [];
    this.found.unpainted.push(...dropUnpainted(para));
    this.nameUncoded(para);
    para.inlines = joined(para.inlines);
    para.colours = [...fills];
    const [charStyle] = charStyles;
    if (charStyle && charStyles.size === 1) para.charStyle = charStyle;
    const out = this.outOf(cursor);
    if (hasContent(para)) {
      if (drawn.length) para.drawn = drawn;
      if (para.look.mark?.kind === "number") para.number = this.counter.next(para.look.mark, para.story);
      // A note is set line by line, without lists.
      if (cursor.note !== null) para.inlines = withMark(para);
      out.push(para);
      cursor.blanks = 0;
    } else {
      // What is drawn on a line of its own is told of with the words after it.
      cursor.drawn = drawn;
      if (!after.length && !isRest) {
        cursor.blanks += 1;
        // What follows a blank line opens the page that it would have.
        if (para.startsPage) cursor.startsPage = true;
      }
    }
    out.push(...after);
    if (after.length) cursor.blanks = 0;
  }

  /** Puts in the sign © where only that can be meant by a letter without a code, and leaves out the others, which are told of. */
  private nameUncoded(para: StoryPara): void {
    const text = textOf(para);
    if (!text.includes(UNCODED)) return;
    respell(para, (one, start) => one.text.split("").map((letter, i) => {
      if (letter !== UNCODED) return letter;
      const [before, after] = [text.slice(0, start + i), text.slice(start + i + 1)];
      const sign = signWithoutCode(before, after);
      if (sign) {
        para.isRestored = true;
        return `${/\s$/.test(before) ? "" : " "}${sign}${/^\s/.test(after) ? "" : " "}`;
      }
      this.found.unknownSigns.push(NO_CODE);
      (para.unknownSigns ??= []).push(NO_CODE);
      return "";
    }));
  }

  private ranges(parent: Element, cursor: Cursor): void {
    for (const range of childElements(parent)) {
      if (range.localName === "ParagraphStyleRange") {
        this.contents(range, range, NONE, null, cursor);
        this.end(cursor);
      } else if (range.localName === "XMLElement") this.ranges(range, cursor);
    }
  }

  /** Reads what a range holds, `run` being the character style range around it, if any. */
  private contents(parent: Element, range: Element, run: Properties, link: string | null, cursor: Cursor): void {
    for (const node of childElements(parent)) {
      const name = node.localName!;
      if (name === "CharacterStyleRange") {
        const own = propertiesOf(node);
        if (isUnder(node, this.hiddenConditions)) this.hide(node, range, own, cursor);
        else this.contents(node, range, own, link, cursor);
      } else if (name === "Content") this.text(node, range, run, link, cursor);
      else if (name === "Br") {
        this.open(range, cursor);
        this.end(cursor);
        if (opensPage(run.get("ParagraphBreakType"))) cursor.startsPage = true;
      } else if (name === "EndnoteRange") this.endnote(node, range, run, link, cursor);
      else if (name === "Endnote") this.open(range, cursor).inlines.push({ kind: "note", id: node.getAttribute("Self") ?? "" });
      else if (name === "Footnote") {
        const id = node.getAttribute("Self") ?? `footnote-${this.found.notes.size}`;
        this.open(range, cursor).inlines.push({ kind: "note", id });
        const inner = this.cursor(cursor.story);
        this.ranges(node, inner);
        cursor.drawn.push(...inner.drawn);
        this.found.notes.set(id, inner.out.map((para) => ({ ...para, inlines: withMark(para) })));
      } else if (name === "HyperlinkTextSource" || name === "CrossReferenceSource") this.contents(node, range, run, this.links.get(node.getAttribute("Self") ?? "") ?? link, cursor);
      else if (name === "TextVariableInstance") this.write(node.getAttribute("ResultText") ?? "", range, run, link, cursor);
      else if (name === "Change") {
        if (node.getAttribute("ChangeType") !== "DeletedText") this.contents(node, range, run, link, cursor);
      } else if (name === "XMLElement") this.contents(node, range, run, link, cursor);
      else if (name === "Table") this.table(node, range, cursor);
      else if (isItem(node)) this.item(node, range, cursor);
      else if (name === "HiddenText") this.hide(node, range, run, cursor);
      else if (!SILENT.has(name)) this.found.unread.add(name);
    }
  }

  /** Keeps the words of what is hidden, with its signs as they would read, by the ranges it is in and has itself. */
  private hide(node: Element, range: Element, run: Properties, cursor: Cursor): void {
    for (const one of childElements(node)) {
      const name = one.localName;
      if (name === "Content" || name === "TextVariableInstance") {
        const text = cleaned(name === "Content" ? namedIn(one, range) : (one.getAttribute("ResultText") ?? ""));
        const own = this.signsIn(text, setOn(this.styles, range), run, cursor).text.trim();
        if (own) this.found.hidden.push(own);
      } else if (name === "ParagraphStyleRange") this.hide(one, one, NONE, cursor);
      else this.hide(one, range, name === "CharacterStyleRange" ? propertiesOf(one) : run, cursor);
    }
  }

  /** What letters read as in a run, whose font may have signs for them. */
  private signsIn(text: string, paragraph: Properties, run: Properties, cursor: Cursor): ReturnType<typeof withSigns> {
    return withSigns(text, wholeOf(paragraph, this.styles.of(run.get("AppliedCharacterStyle") ?? ""), run), this.found.vertical.has(cursor.story));
  }

  /** The body of an endnote, which may begin and end within a paragraph of its story. */
  private endnote(node: Element, range: Element, run: Properties, link: string | null, cursor: Cursor): void {
    this.end(cursor);
    const id = node.getAttribute("SourceEndnote") ?? "";
    if (!this.found.notes.has(id)) this.found.notes.set(id, []);
    cursor.note = id;
    this.contents(node, range, run, link, cursor);
    this.end(cursor);
    cursor.note = null;
  }

  private text(node: Element, range: Element, run: Properties, link: string | null, cursor: Cursor): void {
    // The instructions within stand for a page or note number, which are not text of the book.
    let text = "";
    for (const part of Array.from(node.childNodes)) {
      const code = codeIn(part);
      if (part.nodeType === 3 || part.nodeType === 4) text += part.nodeValue ?? "";
      else if (code === RIGHT_TAB) {
        const para = this.open(range, cursor);
        noteColumns(para, this.signsIn(text, para.properties, run, cursor).text);
        text += "\u3000";
      } else if (code === GLYPH) text += UNCODED;
      else if (code === INDENT_HERE) {
        const para = this.open(range, cursor);
        para.setInHere ??= textOf(para) + this.signsIn(text, para.properties, run, cursor).text;
      }
    }
    this.write(text, range, run, link, cursor);
  }

  private write(raw: string, range: Element, run: Properties, link: string | null, cursor: Cursor): void {
    if (!cleaned(raw)) return;
    const draft = this.open(range, cursor);
    // Spaces as wide as a letter set in the line they begin, as those of a poem.
    const isLineStart = /(?:^|\n)$/.test(textOf(draft));
    const text = cleaned(raw.replace(/(^|[\u2028\n])(\u2003+)/g, (all, before: string, spaces: string) => (before || isLineStart ? before + "\u3000".repeat(spaces.length) : all)));
    // A sign may take more letters than what stands for it, or none.
    const before = (end: number): string => this.signsIn(raw.slice(0, end), draft.properties, run, cursor).text;
    for (const { index } of raw.matchAll(/\t/g)) noteColumns(draft, before(index));
    if (draft.tab === undefined && raw.includes("\t")) draft.tab = textOf(draft).length + cleaned(before(raw.indexOf("\t"))).length;
    const charStyle = run.get("AppliedCharacterStyle") ?? "";
    const { marks, whole } = marksOf(draft.properties, this.styles.of(charStyle), run, link, (name) => this.styles.fontOf(name));
    const fill = whole.get("FillColor");
    if (hasHue(this.colours.get(fill ?? ""))) marks.fill = fill;
    marks.weight = this.styles.weightOf(whole);
    const signs = withSigns(text, whole, this.found.vertical.has(cursor.story));
    if (signs.unknown.length) {
      const unknown = signs.unknown.map((letter) => `${whole.get("AppliedFont")} ${codeName(letter)}`);
      this.found.unknownSigns.push(...unknown);
      (draft.unknownSigns ??= []).push(...unknown);
    }
    const font = this.styles.fontOf(whole.get("AppliedFont") ?? "");
    const [isOdd, isUntold] = [isOddFont(font), !knownFont(font)];
    const isUnseen = isUnpainted(whole);
    signs.text.split(/[\u2028\n]/).forEach((line, i) => {
      if (i) {
        draft.inlines.push({ kind: "break" });
        draft.lines.push(new Map());
      }
      if (!line) return;
      const inline: Inline & { kind: "text" } = { kind: "text", text: line, marks, ...(isUnseen && { isUnpainted: true, ...(isLined(whole) && { isLined: true }) }) };
      draft.inlines.push(inline);
      const own = draft.lines.at(-1)!;
      // How letters in no colour are set tells nothing of the rest.
      const count = (): void => {
        // The dots that lead to a page number are often of a size of their own.
        const chars = line.replace(/[\s.．·…⋯]/g, "").length;
        const size = sizeOf(whole);
        const shift = Number(whole.get("BaselineShift") ?? 0);
        if (size !== null && ((shift > 0 && /^\s*\d+\s*$/.test(line)) || (shift === 0 && SMALL_NUMBER.test(line)))) draft.lifted.push({ inline, size: (size * (Number(whole.get("VerticalScale")) || 100)) / 100, isOnLine: shift === 0 });
        if (size !== null && shift && !marks.position && OFF_LINE.test(line)) draft.shifted.push({ inline, size, shift });
        draft.chars += chars;
        if (chars) draft.fills.add(whole.get("FillColor") ?? "");
        const chinese = isUntold ? (line.match(/\p{Script=Han}/gu)?.length ?? 0) : 0;
        if (chinese) draft.untoldLetters = (draft.untoldLetters ?? 0) + chinese;
        if (chinese && isOdd) draft.oddFonts.set(font, (draft.oddFonts.get(font) ?? 0) + chinese);
        if (chars) draft.charStyles.add(charStyle.includes("$ID/") ? "" : charStyle);
        if (isBold(whole)) draft.boldChars += chars;
        if (size !== null) for (const sizes of [draft.sizes, own]) sizes.set(size, (sizes.get(size) ?? 0) + chars);
      };
      if (isUnseen) draft.unseenCounts.push(count);
      else count();
    });
  }

  /** How wide the lines of a story may be, whatever they are where no page has it. */
  private columnOf(story: string): number {
    return Math.max(0, ...this.layout.frames.flatMap((frame) => (frame.story === story ? [frame.box.x1 - frame.box.x0] : []))) || Infinity;
  }

  /** The rows of a table, each a paragraph with its cells in order, between the text before it and the text after it. */
  private table(node: Element, range: Element, cursor: Cursor): void {
    const cells = childrenOf(node, "Cell").map((cell) => {
      const [column = 0, row = 0] = (cell.getAttribute("Name") ?? "").split(":").map(Number);
      const inner = this.cursor(cursor.story);
      this.ranges(cell, inner);
      cursor.drawn.push(...inner.drawn, ...inner.out.flatMap(({ drawn = [] }) => drawn));
      return { column, row, paragraphs: inner.out.map((para) => ({ ...para, inlines: withMark(para) })) };
    });
    // Without a word, it only draws a grid.
    if (cells.every(({ paragraphs }) => !paragraphs.length)) return;
    this.found.tables += 1;
    const table = this.found.tables;
    const rows = new Map<number, typeof cells>();
    // Of those joined into one, the file has only the first.
    for (const one of cells.sort((a, b) => a.row - b.row || a.column - b.column)) append(rows, one.row, one);
    const isSaid = ({ paragraphs }: (typeof cells)[number]): boolean => paragraphs.some((para) => textOf(para).trim() !== "");
    const columns = new Set(cells.filter(isSaid).map(({ column }) => column));
    this.open(range, cursor).isRest = true;
    const inCells = cursor.drawn.splice(0);
    this.end(cursor);
    cursor.drawn.push(...inCells);
    const out = this.outOf(cursor);
    let said: StoryPara | undefined;
    for (const row of rows.values()) {
      if (said && !row.some(isSaid)) said.blankRows = (said.blankRows ?? 0) + 1;
      const own = row.flatMap(({ paragraphs }) => (paragraphs.length ? [paragraphs] : []));
      if (!own.length) continue;
      const inlines = gapped(own.map((paragraphs) => ({ inlines: gapped(paragraphs, true) })));
      const all = own.flat();
      const unpainted = all.flatMap((para) => para.unpainted ?? []);
      const unseen = all.flatMap((para) => para.unseen ?? []);
      const among = row.filter((one) => one.paragraphs.length || columns.has(one.column)).map((one) => one.paragraphs.length > 0);
      out.push({ ...own[0]![0]!, drawn: undefined, unseen: unseen.length ? unseen : undefined, ...(unpainted.length && { unpainted }), ...(all.some(({ isRestored }) => isRestored) && { isRestored: true }), inlines, table, blanks: 0, startsPage: false, align: null, ...(all.length === 1 && all[0]!.align && { cellAlign: all[0]!.align }), ...(among.includes(false) && { cellsAmong: among }) });
      if (row.some(isSaid)) said = out.at(-1);
    }
    cursor.blanks = 0;
    this.open(range, cursor).isRest = true;
  }

  /** An object anchored in the text: a picture stays in its place, and a frame's text follows the paragraph. */
  private item(node: Element, range: Element, cursor: Cursor, outer: Matrix = SAME, place = placeOf(node)): void {
    if (isHidden(node, this.layout.hiddenLayers)) return;
    const draft = this.open(range, cursor);
    if (FRAMES.has(node.localName!)) {
      const id = node.getAttribute("ParentStory") ?? "";
      const root = this.roots.get(id);
      // Read once, at the first of its frames.
      if (!root || this.found.paragraphs.has(id)) return;
      this.found.paragraphs.set(id, []);
      draft.after.push(...this.story(id, root));
      return;
    }
    const id = node.getAttribute("Self") ?? "";
    const file = placedFile(node);
    const marks = (): Marks => marksOf(draft.properties, NONE, NONE, null, (name) => this.styles.fontOf(name)).marks;
    // One set somewhere else on the page is no sign among the words.
    const arrow = file === null && place === "InlinePosition" && !this.found.vertical.has(cursor.story) ? drawnArrow(node, sizeOf(draft.properties) ?? 10, outer) : null;
    if (arrow) {
      draft.inlines.push({ kind: "text", text: arrow, marks: marks(), isArrow: true, ...(node.localName === "Polygon" && { ornament: ornamentOf(node, null) }) });
      return;
    }
    if (file !== null || node.localName === "Polygon") {
      const { width, height } = sizeOfItem(node, outer);
      const { fill, colour } = drawnAs(node, this.styles);
      // An empty one may be there to tick.
      const dot = file === null && fill !== undefined && fill === colour ? dotOf(node) : null;
      const isFigure = width > FIGURE.wide * this.columnOf(cursor.story) || height > FIGURE.high * (sizeOf(draft.properties) ?? 10);
      draft.inlines.push({ kind: "graphic", id, ornament: ornamentOf(node, file), ...(isFigure && { isFigure }), ...(dot && { dot }), ...(file !== null && { placed: { file, ...(file && { source: sourceOf(node) }), ...sizeOfItem(node, outer) } }) });
    } else if (node.localName !== "Group" && !childElements(node).some(isItem) && drawnAs(node, this.styles).colour) {
      const { width, height } = shapeOf(node);
      const look = [node.localName, width, height].join("|");
      const size = sizeOf(draft.properties) ?? 10;
      if (node.localName === "GraphicLine" && place === "InlinePosition" && !this.found.vertical.has(cursor.story) && height <= 1 && width >= size) {
        const inline: TextInline = { kind: "text", text: "", marks: marks() };
        draft.inlines.push(inline);
        draft.blankLines.set(inline, { letters: blankLetters(width / size), look, columns: draft.columnsAt?.length ?? 0, isBeforeTab: draft.tab === undefined });
      } else (draft.drawn ??= []).push(look);
    }
    for (const inner of childElements(node)) if (isItem(inner)) this.item(inner, range, cursor, matrixWithin(node, outer), place);
  }
}

/** How InDesign sets an item that is anchored in the text; those in a group are set with it. */
const placeOf = (node: Element): string => childElements(node).find((one) => one.localName === "AnchoredObjectSetting")?.getAttribute("AnchoredPosition") ?? "InlinePosition";

/** A drawing that parts two scenes takes no more than this of its column and no more than a line and a half, here to the size of the text. */
const FIGURE = { wide: 1 / 3, high: 2.6 };
/** What asks for a mark on a scale, and what stands along one. */
const ASKS_MARK = /[0０]\s*(?:至|到|[-–—~～])\s*(?:10|１０|十)|評分|评分|打分|計分|计分|圈出|填寫|填写|填上/;
const ALONG = /^\s*(?:\p{N}{1,3}\s+){2,}\p{N}{1,3}\s*$/u;

/** A paragraph of drawings alone that is there to be read, by what stands before and after it. */
function asFigures(para: StoryPara, before: StoryPara | undefined, after: StoryPara | undefined): StoryPara {
  if (textOf(para).trim() || !((before && (ASKS_MARK.test(textOf(before)) || ALONG.test(textOf(before)))) || (after && ALONG.test(textOf(after))))) return para;
  return { ...para, inlines: para.inlines.map((one) => (one.kind === "graphic" ? { ...one, isFigure: true } : one)) };
}

/** What tells an ornament from others, null for what is too high for one. */
function ornamentOf(node: Element, file: string | null): string | null {
  const { width, height, corners } = shapeOf(node);
  return height <= ORNAMENT_HEIGHT ? [file && sourceOf(node), width, height, corners].join("|") : null;
}

/** How wide and high an ornament is. */
export const ornamentSize = (ornament: string): [number, number] => ornament.split("|").slice(-3, -1).map(Number) as [number, number];

/** A line to write on is no longer than this, so as to stay on one line of a small screen. */
const BLANK_MAX = 15;
const blankLetters = (width: number): number => Math.min(BLANK_MAX, Math.max(2, Math.round(width)));

/** Elements that hold no text of the book. */
const SILENT = new Set(["Properties", "HyperlinkTextDestination", "Note", "ParagraphDestination", "GridDataInformation", "IndexMarker", "PageReference"]);

/** The size of most letters. */

/** The number of a note is no larger than this beside the text. */
const LIFTED = 0.7;

/** What may be a power, an index or the number of a source: numbers with their brackets and signs, or a letter or three. */
const OFF_LINE = /^(?=.*\S)(?:[\s\d()（）[\]［］,，、.+\-\u2010-\u2013\u2212]+|\s*[A-Za-z]{1,3}[+\-\u2212]?\s*)$/;
/** Letters this much smaller than those around, and this far off their line to the size of those, are above or below it. */
const SMALLER = 0.9;
const OFF = 0.15;
/** Raised less than this share of what they are smaller by, they only stand in the middle of the line. */
const CENTRED = 0.45;
const shiftOf = (shift: number, size: number, around: number): "super" | "sub" | null =>
  size > SMALLER * around || Math.abs(shift) < OFF * around ? null : shift < 0 ? "sub" : shift >= CENTRED * (around - size) ? "super" : null;
/** What is off its line by itself: letters, numbers and the signs of a charge. */
const RAISES = /[\p{L}\p{N}+\-\u2212]/u;
/** The runs that follow each other the same way off their line, by how far they are or as the file says. */
function runsTogether(inlines: Inline[], off: ReadonlyMap<Inline, "super" | "sub">): TextInline[][] {
  const out: TextInline[][] = [];
  const wayOf = (one: Inline | undefined): "super" | "sub" | null => (one?.kind === "text" ? off.get(one) ?? one.marks.position : null);
  inlines.forEach((one, i) => {
    const way = wayOf(one);
    if (!way || one.kind !== "text") return;
    if (wayOf(inlines[i - 1]) === way) out.at(-1)!.push(one);
    else out.push([one]);
  });
  return out;
}
/** The number of a note by itself, with or without signs around it. */
const SMALL_NUMBER = /^\s*[[［〔【（(]?\s*[註注]?\s*[0-9０-９]{1,3}\s*[\]］〕】）)]?\s*$/;

const NO_CODE = "沒有字碼的字";

/** Puts other text in the place of each letter of its runs, and moves with them what is told of by its place in the text. */
function respell(para: StoryPara, spell: (one: TextInline, start: number) => string[]): void {
  const before = textOf(para);
  const places = [0];
  para.inlines = para.inlines.flatMap((one): Inline[] => {
    const start = places.length - 1;
    const own = one.kind === "text" ? spell(one, start) : textOf({ inlines: [one] }).split("");
    for (const { length } of own) places.push(places.at(-1)! + length);
    if (one.kind !== "text" || own.join("") === one.text) return [one];
    return own.join("") ? [{ ...one, text: own.join("") }] : [];
  });
  const after = textOf(para);
  const moved = (at: number): number => places[Math.min(at, before.length)]!;
  if (para.tab !== undefined) para.tab = moved(para.tab);
  if (para.setInHere !== undefined) para.setInHere = after.slice(0, moved(para.setInHere.length));
  if (!para.columnsAt) return;
  // Those are counted without the room that the text begins with.
  const [left, room] = [before, after].map((text) => text.length - text.trimStart().length) as [number, number];
  const columns = [...new Set(para.columnsAt.map((at) => moved(at + left) - room))].filter((at) => at > 0);
  if (columns.length) para.columnsAt = columns;
  else delete para.columnsAt;
}

/** Leaves out the letters that print does not show among the words of a paragraph, but not the room beside them, and gives each run of them. One with nothing else is kept, as print may tell. */
function dropUnpainted(para: StoryPara): string[] {
  const isGone = (one: Inline): boolean => one.kind === "text" && !!one.isUnpainted && one.text.trim() !== "";
  const gone = para.inlines.filter((one): one is TextInline => isGone(one));
  if (!gone.length) return [];
  if (!HAS_LETTERS.test(textOf({ inlines: para.inlines.filter((one) => !isGone(one)) })) && !gone.some((one) => one.isLined)) {
    para.unseen = [textOf(para)];
    return [];
  }
  const whole = textOf(para);
  respell(para, (one) => {
    if (!isGone(one)) return one.text.split("");
    const [from, to] = [one.text.length - one.text.trimStart().length, one.text.trimEnd().length];
    return one.text.split("").map((letter, i) => {
      if (one.isLined) return i === from ? "＿".repeat(blankOf(one.text)) : "";
      return i < from || i >= to ? letter : "";
    });
  });
  // The line is there to write on, and is no text of the file.
  para.inlines = para.inlines.map((one) => (one.kind === "text" && one.isLined && one.text.includes("＿") ? { ...one, isBlank: true, marks: { ...one.marks, underline: null, strike: false } } : one));
  const runs = gone.map(({ text }) => text.replaceAll(UNCODED, "").trim()).filter(Boolean);
  if (runs.length) para.unpainted = [{ text: runs.join(""), whole, kept: textOf(para) }];
  return runs;
}

/** How many letters wide a line is that is drawn along some text. */
const blankOf = (text: string): number => blankLetters([...text].reduce((sum, letter) => sum + (letter > "\u2e7f" ? 1 : 0.5), 0));

/** The words of a hidden piece of text, with the sign © where the paragraph it is in tells that a letter without a code can only be that. */
function namedIn(piece: Element, range: Element): string {
  const said = (node: Element): string => Array.from(node.childNodes).map((part) => (codeIn(part) === GLYPH ? UNCODED : part.nodeType === 7 ? "" : (part.nodeValue ?? ""))).join("");
  const own = said(piece);
  if (!own.includes(UNCODED)) return own;
  const all = Array.from(range.getElementsByTagName("*"));
  const at = all.indexOf(piece);
  const words = (nodes: Element[]): string => nodes.map((node) => (node.localName === "Br" ? "\n" : node.localName === "Content" ? said(node) : "")).join("");
  const [before, after] = [words(all.slice(0, at)), words(all.slice(at + 1))];
  return own.replaceAll(UNCODED, (_, i: number) => signWithoutCode(before + own.slice(0, i), own.slice(i + 1) + after) ?? "");
}

const sameMarks = (a: Marks, b: Marks): boolean => a.fill === b.fill && a.weight === b.weight && a.shift === b.shift && (Object.keys(a) as (keyof Marks)[]).every((key) => a[key] === b[key]);

/** Joins neighbouring text set alike, as InDesign splits runs for reasons that do not show. */
export function joined(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const one of inlines) {
    const last = out.at(-1);
    if (one.kind === "text" && last?.kind === "text" && one.marks.ruby === null && one.isLifted === last.isLifted && one.isSmall === last.isSmall && one.isAuto === last.isAuto && one.isBlank === last.isBlank && !one.isArrow && !last.isArrow && sameMarks(one.marks, last.marks)) out[out.length - 1] = { ...last, text: last.text + one.text };
    else out.push(one);
  }
  return out;
}

/** The special character that an instruction among the words stands for, by its code. */
const codeIn = (part: Node): string | undefined => (part.nodeType === 7 && part.nodeName === "ACE" ? part.nodeValue?.trim().toLowerCase() : undefined);
/** The special character that sets what follows it at the right edge. */
const RIGHT_TAB = "8";
/** What sets the lines after it in to where it stands. */
const INDENT_HERE = "7";

/** Frames whose tops are about this near, in points, stand side by side. */
const ROW = 10;

/** A line drawn alone, but for a sign at either end, and what is said under its two ends. */
const LINE_ALONE = /^\s*(\S?＿+\S?)\s*$/;
const ENDS = /^(\s*)(\S{1,3})\s+(\S{1,3})\s*$/;

/** A paragraph under such a line with its two labels as far apart as the line is long, which a tab says no more. */
function underLine(para: StoryPara, above: StoryPara | undefined): StoryPara {
  const [, line] = LINE_ALONE.exec(above ? textOf(above) : "") ?? [];
  const [, before, first, last] = ENDS.exec(textOf(para)) ?? [];
  const [own, ...others] = joined(para.inlines.map((one) => (isRun(one) ? { ...one, marks: { ...one.marks, weight: undefined } } : one)));
  if (!line || !first || own?.kind !== "text" || others.length) return para;
  const { tab: _, columnsAt: __, ...rest } = para;
  return { ...rest, inlines: [{ ...own, text: `${before}${first}${"\u3000".repeat(Math.max(1, line.length - first.length - last!.length))}${last}` }] };
}

/** What stands before a line at the end of the text that is to be written on, as 姓名： has one after it. */
const ASKS = /[：:＿]\s*$/;

/** Makes a line to write on of each drawn between words of one line, or after what asks for one; others at the ends of a line dress the words. */
function fillBlanks(para: StoryPara, blanks: ReadonlyMap<TextInline, Blank>): string[] {
  const others: string[] = [];
  for (const [line, { letters, look, columns, isBeforeTab }] of blanks) {
    const at = para.inlines.indexOf(line);
    const words = textOf({ inlines: para.inlines.slice(0, at) });
    const before = words.split("\n").at(-1)!.trim();
    const after = textOf({ inlines: para.inlines.slice(at + 1) }).split("\n")[0]!.trim();
    if (!before || !(after || ASKS.test(before))) {
      para.inlines.splice(at, 1);
      others.push(look);
      continue;
    }
    line.text = "＿".repeat(letters);
    line.isBlank = true;
    // The places of tabs after it move with it.
    if (para.tab !== undefined && isBeforeTab) para.tab += letters;
    para.columnsAt = para.columnsAt?.map((column, i) => (i < columns ? column : Math.max(column, words.trimStart().length) + letters));
  }
  return others;
}

/** Notes that a tab stands after words, `before` being those not in the paragraph yet; after the sign of a list it is none of a table. */
function noteColumns(para: StoryPara, before: string): void {
  const words = cleaned(textOf(para) + before).trim();
  if (words && !LIST_MARK.test(words) && para.columnsAt?.at(-1) !== words.length) (para.columnsAt ??= []).push(words.length);
}

const LABEL_CHARS = 12;
/** Mostly the number of a rule or an item of a form. */
const SECTION_NUMBER = /^\s*\d+(?:[.．]\d+)+\s*$/;
/** Lines of a style that make a column of labels, and those under them. */
const LABELS = 3;
/** The number or bullet of a list, as (1) or a., which belongs with its text. */
const LIST_MARK = /^[\p{P}\p{S}\s]*[\p{L}\p{N}]{0,2}[\p{P}\p{S}\s]*$/u;

/**
 * Makes paragraphs of the labels in a column beside the text, as the chapters down the side of a glossary:
 * a label and a tab before the first line under it, and a tab alone before the others.
 */
function labelsApart(paragraphs: StoryPara[]): StoryPara[] {
  const styles = new Map<string, { labelled: Set<StoryPara>; under: number; folios: number }>();
  for (const para of paragraphs) {
    const own = styles.get(para.styleName) ?? { labelled: new Set<StoryPara>(), under: 0, folios: 0 };
    styles.set(para.styleName, own);
    if (para.tab === undefined || para.table !== null) continue;
    const text = textOf(para);
    const label = text.slice(0, para.tab).trim();
    if (/\d\s*$/.test(text)) own.folios += 1;
    if (!label) own.under += 1;
    // One whose lines all begin where its text does stands beside it as it is.
    else if (para.setInHere === undefined && label.length <= LABEL_CHARS && !LIST_MARK.test(label) && text.slice(para.tab).trim()) own.labelled.add(para);
  }
  const named = new Map([...styles].map(([style, { labelled }]) => [style, [...labelled].filter((para) => isImprintLabel(textOf(para).slice(0, para.tab))).length]));
  return paragraphs.flatMap((para) => {
    const { labelled, under, folios } = styles.get(para.styleName)!;
    // Lines that end in page numbers are a list of contents.
    if (!labelled.has(para) || !under || folios * 2 > labelled.size + under) return [para];
    // Each of an imprint is said with what it is of, and the lines under one have no more to them.
    if (named.get(para.styleName)! * 2 > labelled.size) return [para];
    if (labelled.size < LABELS || under < Math.max(LABELS, labelled.size)) return [{ ...para, isLabelUnsure: !SECTION_NUMBER.test(textOf(para).slice(0, para.tab)) }];
    const [label, rest] = splitAt(para.inlines, para.tab!);
    // The tab after the label parts nothing now.
    const { columnsAt = [], ...own } = para;
    return [{ ...own, inlines: label }, { ...unmarked(own), inlines: rest, startsPage: false, blanks: 0, ...(columnsAt.length > 1 ? { columnsAt: columnsAt.slice(1) } : {}) }];
  });
}

/** Some runs cut where so many letters are before, by what each counts for. */
export function splitAt(inlines: Inline[], at: number, lengthOf = (one: Inline): number => textOf({ inlines: [one] }).length): [Inline[], Inline[]] {
  const [before, after]: [Inline[], Inline[]] = [[], []];
  let left = at;
  for (const one of inlines) {
    const length = lengthOf(one);
    if (one.kind === "text" && left > 0 && length > left) {
      before.push({ ...one, text: one.text.slice(0, left) });
      after.push({ ...one, text: one.text.slice(left) });
    } else (left > 0 ? before : after).push(one);
    left -= length;
  }
  return [before, after];
}

export const isRun = (one: Inline): one is Inline & { kind: "text" } => one.kind === "text";

/** The text of the runs alone, without breaks and the like. */
export const runsOf = ({ inlines }: Pick<StoryPara, "inlines">): string => inlines.filter(isRun).map(({ text }) => text).join("");

/** The runs with one stretch of their text replaced. */
export function replaced(inlines: Inline[], from: number, length: number, by: Inline[] = []): Inline[] {
  let start = 0;
  return inlines.flatMap((one): Inline[] => {
    if (!isRun(one)) return [one];
    const [a, b] = [from - start, from + length - start];
    const isFirst = a >= 0 && a < one.text.length;
    start += one.text.length;
    if (b <= 0 || a >= one.text.length) return [one];
    return [{ ...one, text: one.text.slice(0, Math.max(0, a)) }, ...(isFirst ? by : []), { ...one, text: one.text.slice(b) }].filter((part) => !isRun(part) || part.text);
  });
}

/** What stands before a letter, counted in the runs of text alone. */
export function runsBefore(inlines: Inline[], at: number): Inline[] {
  const out: Inline[] = [];
  let left = at;
  for (const one of inlines) {
    if (isRun(one) && one.text.length >= left) return [...out, { ...one, text: one.text.slice(0, left) }];
    out.push(one);
    if (isRun(one)) left -= one.text.length;
  }
  return out;
}
