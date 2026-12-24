import type { Element } from "@xmldom/xmldom";
import { childElements, parseXml } from "../docx/xml.js";
import { FRAMES, isItem, placedFile, shapeOf, type Layout } from "./layout.js";
import { child, childrenOf, propertiesOf, type IdmlPackage } from "./package.js";
import { alignOf, isBold, marksOf, opensPage, paragraphStyle, sizeOf, type IdmlStyles } from "./styles.js";
import type { Inline, Marks, StoryPara } from "./types.js";

export interface Stories {
  /** The paragraphs with something in them, by story, those of a table's rows and of anchored frames where they are read. */
  paragraphs: Map<string, StoryPara[]>;
  /** The paragraphs of each note, by the id its reference has. */
  notes: Map<string, StoryPara[]>;
  /** Paragraphs of the endnotes' story outside all notes. */
  outsideNotes: StoryPara[];
  /** Stories read within others, whose frames are anchored there. */
  anchored: Set<string>;
  /** The files of the pictures anchored in the text, by the id of their shape. */
  graphics: Map<string, { file: string; story: string }>;
  tables: number;
  /** Tables without a word, which only draw a grid. */
  emptyTables: number;
  /** Text under a condition that is hidden, or in anchored frames that are. */
  hidden: string[];
  /** Kinds of elements in the text that are not known, and so not read. */
  unread: Set<string>;
}

type Properties = Map<string, string>;
/** No drawing that parts scenes is higher than this, in points. */
const ORNAMENT_HEIGHT = 40;
const NONE: Properties = new Map();

/** Marks where InDesign counts a note or stands for an anchored object, which no reader sees. */
// eslint-disable-next-line no-control-regex -- InDesign's own control characters.
const UNSEEN = /[\ufeff\ufffc\u00ad\u0000-\u0008\u000e-\u001f]/g;
const cleaned = (text: string): string =>
  text.replace(UNSEEN, "").replace(/[\t\u00a0\u2000-\u200a\u202f\u205f]/g, " ");

export const textOf = ({ inlines }: Pick<StoryPara, "inlines">): string =>
  inlines.map((one) => (one.kind === "text" ? one.text : one.kind === "break" ? "\n" : one.kind === "gap" ? "\u3000" : "")).join("");

const hasContent = (para: StoryPara): boolean =>
  para.inlines.some((one) => one.kind === "note" || one.kind === "graphic") || textOf(para).trim() !== "";

/** Reads the text of all stories. */
export function readStories(pkg: IdmlPackage, styles: IdmlStyles, layout: Layout): Stories {
  return new StoryReader(pkg, styles, layout).read();
}

/** A paragraph being read. */
interface Draft extends StoryPara {
  sizes: Map<number, number>;
  boldChars: number;
  chars: number;
  properties: Properties;
  /** Read after it, as anchored frames are paragraphs of their own. */
  after: StoryPara[];
  /** Whether a table stands right before or after it, so that nothing in it is no blank line. */
  isRest: boolean;
}

/** Where a walk stands: its paragraph, and the note its endnote's story is in. */
interface Cursor {
  out: StoryPara[];
  cur: Draft | null;
  story: string;
  blanks: number;
  startsPage: boolean;
  note: string | null;
}

class StoryReader {
  private readonly links: Map<string, string>;
  private readonly hiddenConditions: Set<string>;
  private readonly found: Stories = {
    paragraphs: new Map(), notes: new Map(), outsideNotes: [], anchored: new Set(), graphics: new Map(), tables: 0, emptyTables: 0, hidden: [], unread: new Set(),
  };
  private readonly roots = new Map<string, Element>();

  constructor(
    pkg: IdmlPackage,
    private readonly styles: IdmlStyles,
    private readonly layout: Layout,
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
    this.hiddenConditions = new Set(childrenOf(map, "Condition").filter((one) => one.getAttribute("Visible") === "false").map((one) => one.getAttribute("Self") ?? ""));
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
    for (const [id, root] of this.roots) {
      if (root.getAttribute("IsEndnoteStory") === "true") this.endnotes(id, root);
      else if (!this.found.anchored.has(id)) this.found.paragraphs.set(id, this.story(id, root));
    }
    // Frames anchored where they are hidden.
    for (const id of this.found.anchored) {
      const root = this.roots.get(id);
      if (root && !this.found.paragraphs.has(id)) this.found.hidden.push(...this.story(id, root).map(textOf));
    }
    return this.found;
  }

  private story(id: string, root: Element): StoryPara[] {
    const cursor = this.cursor(id);
    this.ranges(root, cursor);
    this.end(cursor);
    return labelsApart(cursor.out);
  }

  private cursor(story: string): Cursor {
    return { out: [], cur: null, story, blanks: 0, startsPage: false, note: null };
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
    const properties = new Map([...this.styles.of(id), ...propertiesOf(range)]);
    cursor.cur = {
      story: cursor.story, inlines: [], styleName: this.styles.nameOf(id), size: null, bold: false, align: alignOf(properties),
      startsPage: cursor.startsPage || opensPage(properties.get("StartParagraph")), blanks: cursor.blanks, table: null,
      sizes: new Map(), boldChars: 0, chars: 0, properties, after: [], isRest: false,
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
    const { sizes, boldChars, chars, properties, after, isRest, ...para } = draft;
    para.size = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? sizeOf(properties);
    para.bold = chars > 0 ? boldChars * 2 > chars : isBold(properties);
    para.inlines = joined(para.inlines);
    const out = this.outOf(cursor);
    if (hasContent(para)) {
      out.push(para);
      cursor.blanks = 0;
    } else if (!after.length && !isRest) cursor.blanks += 1;
    out.push(...after);
    if (after.length) cursor.blanks = 0;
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
        const isUnseen = (own.get("AppliedConditions") ?? "").split(" ").some((id) => this.hiddenConditions.has(id));
        if (isUnseen) this.hide(node);
        else this.contents(node, range, own, link, cursor);
      } else if (name === "Content") this.text(node, range, run, link, cursor);
      else if (name === "Br") {
        this.open(range, cursor);
        this.end(cursor);
        cursor.startsPage = opensPage(run.get("ParagraphBreakType"));
      } else if (name === "EndnoteRange") this.endnote(node, range, run, link, cursor);
      else if (name === "Endnote") this.open(range, cursor).inlines.push({ kind: "note", id: node.getAttribute("Self") ?? "" });
      else if (name === "Footnote") {
        const id = node.getAttribute("Self") ?? `footnote-${this.found.notes.size}`;
        this.open(range, cursor).inlines.push({ kind: "note", id });
        const inner = this.cursor(cursor.story);
        this.ranges(node, inner);
        this.found.notes.set(id, inner.out);
      } else if (name === "HyperlinkTextSource") this.contents(node, range, run, this.links.get(node.getAttribute("Self") ?? "") ?? link, cursor);
      else if (name === "TextVariableInstance") this.write(node.getAttribute("ResultText") ?? "", range, run, link, cursor);
      else if (name === "Change") {
        if (node.getAttribute("ChangeType") !== "DeletedText") this.contents(node, range, run, link, cursor);
      } else if (name === "XMLElement") this.contents(node, range, run, link, cursor);
      else if (name === "Table") this.table(node, range, cursor);
      else if (isItem(node)) this.item(node, range, cursor);
      else if (name === "HiddenText") this.hide(node);
      else if (!SILENT.has(name)) this.found.unread.add(name);
    }
  }

  private hide(node: Element): void {
    for (const content of Array.from(node.getElementsByTagName("Content"))) {
      const text = cleaned(content.textContent ?? "").trim();
      if (text) this.found.hidden.push(text);
    }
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
      if (part.nodeType === 3 || part.nodeType === 4) text += part.nodeValue ?? "";
      else if (part.nodeType === 7 && part.nodeName === "ACE" && part.nodeValue?.trim() === RIGHT_TAB) text += "\u3000";
    }
    this.write(text, range, run, link, cursor);
  }

  private write(raw: string, range: Element, run: Properties, link: string | null, cursor: Cursor): void {
    const text = cleaned(raw);
    if (!text) return;
    const draft = this.open(range, cursor);
    if (draft.tab === undefined && raw.includes("\t")) draft.tab = textOf(draft).length + cleaned(raw.slice(0, raw.indexOf("\t"))).length;
    const { marks, whole } = marksOf(draft.properties, this.styles.of(run.get("AppliedCharacterStyle") ?? ""), run, link);
    text.split(/[\u2028\n]/).forEach((line, i) => {
      if (i) draft.inlines.push({ kind: "break" });
      if (!line) return;
      draft.inlines.push({ kind: "text", text: line, marks });
      // The dots that lead to a page number are often of a size of their own.
      const chars = line.replace(/[\s.．·…⋯]/g, "").length;
      const size = sizeOf(whole);
      draft.chars += chars;
      if (isBold(whole)) draft.boldChars += chars;
      if (size !== null) draft.sizes.set(size, (draft.sizes.get(size) ?? 0) + chars);
    });
  }

  /** The rows of a table, each a paragraph with its cells in order, between the text before it and the text after it. */
  private table(node: Element, range: Element, cursor: Cursor): void {
    const cells = childrenOf(node, "Cell").map((cell) => {
      const [column = 0, row = 0] = (cell.getAttribute("Name") ?? "").split(":").map(Number);
      const inner = this.cursor(cursor.story);
      this.ranges(cell, inner);
      return { column, row, paragraphs: inner.out };
    });
    if (cells.every(({ paragraphs }) => !paragraphs.length)) {
      this.found.emptyTables += 1;
      return;
    }
    this.found.tables += 1;
    const table = this.found.tables;
    const rows = new Map<number, StoryPara[]>();
    for (const { row, paragraphs } of cells.sort((a, b) => a.row - b.row || a.column - b.column)) rows.set(row, [...(rows.get(row) ?? []), ...paragraphs]);
    this.open(range, cursor).isRest = true;
    this.end(cursor);
    const out = this.outOf(cursor);
    for (const paragraphs of rows.values()) {
      if (!paragraphs.length) continue;
      const inlines = paragraphs.flatMap((para, i): Inline[] => (i ? [{ kind: "gap" }, ...para.inlines] : para.inlines));
      out.push({ ...paragraphs[0]!, inlines, table, blanks: 0, startsPage: false, align: null });
    }
    cursor.blanks = 0;
    this.open(range, cursor).isRest = true;
  }

  /** An object anchored in the text: a picture stays in its place, and a frame's text follows the paragraph. */
  private item(node: Element, range: Element, cursor: Cursor): void {
    if (node.getAttribute("Visible") === "false" || node.getAttribute("Nonprinting") === "true" || this.layout.hiddenLayers.has(node.getAttribute("ItemLayer") ?? "")) return;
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
    if (file !== null || node.localName === "Polygon") {
      this.found.graphics.set(id, { file: file ?? "", story: cursor.story });
      const { width, height, corners } = shapeOf(node);
      draft.inlines.push({ kind: "graphic", id, ornament: height <= ORNAMENT_HEIGHT ? [file, width, height, corners].join("|") : null });
    }
    for (const inner of childElements(node)) if (isItem(inner)) this.item(inner, range, cursor);
  }
}

/** Elements that hold no text of the book. */
const SILENT = new Set(["Properties", "HyperlinkTextDestination", "Note", "CrossReferenceSource", "ParagraphDestination", "GridDataInformation", "IndexMarker", "PageReference"]);

const sameMarks = (a: Marks, b: Marks): boolean => (Object.keys(a) as (keyof Marks)[]).every((key) => a[key] === b[key]);

/** Joins neighbouring text set alike, as InDesign splits runs for reasons that do not show. */
function joined(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const one of inlines) {
    const last = out.at(-1);
    if (one.kind === "text" && last?.kind === "text" && one.marks.ruby === null && sameMarks(one.marks, last.marks)) out[out.length - 1] = { ...last, text: last.text + one.text };
    else out.push(one);
  }
  return out;
}

/** The special character that sets what follows it at the right edge. */
const RIGHT_TAB = "8";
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
    else if (label.length <= LABEL_CHARS && !LIST_MARK.test(label) && text.slice(para.tab).trim()) own.labelled.add(para);
  }
  return paragraphs.flatMap((para) => {
    const { labelled, under, folios } = styles.get(para.styleName)!;
    // Lines that end in page numbers are a list of contents.
    if (!labelled.has(para) || !under || folios * 2 > labelled.size + under) return [para];
    if (labelled.size < LABELS || under < Math.max(LABELS, labelled.size)) return [{ ...para, isLabelUnsure: !SECTION_NUMBER.test(textOf(para).slice(0, para.tab)) }];
    const [label, rest] = splitAt(para.inlines, para.tab!);
    return [{ ...para, inlines: label }, { ...para, inlines: rest, startsPage: false, blanks: 0 }];
  });
}

function splitAt(inlines: Inline[], at: number): [Inline[], Inline[]] {
  const [before, after]: [Inline[], Inline[]] = [[], []];
  let left = at;
  for (const one of inlines) {
    const { length } = textOf({ inlines: [one] });
    if (one.kind === "text" && left > 0 && length > left) {
      before.push({ ...one, text: one.text.slice(0, left) });
      after.push({ ...one, text: one.text.slice(left) });
    } else (left > 0 ? before : after).push(one);
    left -= length;
  }
  return [before, after];
}
