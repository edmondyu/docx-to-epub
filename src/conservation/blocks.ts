import JSZip from "jszip";
import type { Element, Node } from "@xmldom/xmldom";
import { bodyParagraphs, prepareParts } from "../docx/body.js";
import { paraNumbering } from "../docx/numbering.js";
import { openDocx, resolvePath } from "../docx/package.js";
import { StyleResolver } from "../docx/styles.js";
import { isSceneBreak } from "../text/separators.js";
import { MC, REMOVED_REVISIONS, W, childElements, isNs, isW, parseXml, symChar, wAttr } from "../docx/xml.js";

// Both sides are read by walks of their own, never through the builder,
// so a builder bug cannot hide itself by being read back the same way.

export interface Block {
  /** The EPUB file the block sits in, "" on the source side. */
  where: string;
  tag: string;
  /** The text as found, whitespace collapsed, for excerpts. */
  text: string;
  /** The text in the form two sides are compared in. */
  n: string;
  /** Whether a source paragraph holds more than text: a picture, an object, a formula or a note. */
  holdsMore?: boolean;
  /** The `ParaInfo.index` of a source paragraph. */
  paragraph?: number;
  /** The `ParaInfo.index` of the paragraphs that refer to a source note. */
  referredBy?: number[];
}

export interface Blocks {
  body: Block[];
  notes: Block[];
}

export interface BookBlocks extends Blocks {
  /** The alt texts of each table's pictures, by the table's number. */
  alts: Map<string, string[]>;
  /** The names of columns said again in each table set as lines, by its number. */
  names: Map<string, Set<string>>;
}

export interface SourceBlocks extends Blocks {
  /** The words of the paragraphs that hold more than text, by their `ParaInfo.index`, those without any words too. */
  objects: Map<number, string>;
  /** The paragraphs Word numbers by itself, by their `ParaInfo.index`. */
  numbered: Set<number>;
}

// ---------------------------------------------------------------- normalise

// Whitespace as Python's \s reads it, which JS's \s lacks \x1c-\x1f and \x85 of,
// and the zero-width marks the pipeline may introduce or drop without changing the text.
// eslint-disable-next-line no-control-regex -- the information separators are whitespace to Python.
const DROP = /[\s\x1c-\x1f\x85\u200b-\u200f\u2028\u2029\ufeff\u00ad]+/g;

// The build's marker vocabulary, from src/build/markers.ts, plus Python's [pic-N].
// They are instructions to the builder, never words of the book.
const MARKER_NAMES = [
  "cap", "tight", "pic-\\d+",
  "poem", "box", "summary", "intro", "recipe", "quote", "term", "doc", "tip", "colophon",
  "newpage", "kicker", "keepimg", "hide-title", "plate-title", "gap(?::[^\\]]*)?", "u:[^\\]]*",
];
const MARKERS = new RegExp(`\\[\\/?(?:${MARKER_NAMES.join("|")})\\]`, "g");

/**
 * Folds a text to the form in which two texts are "the same text", as Python's `norm`.
 * NFKC folds width variants, whitespace goes entirely as CJK has no word spaces,
 * and unlike the Python, the glyph rewrites of the house passes are folded too:
 * a curly apostrophe, the centred ellipsis and the doubled 破折號.
 */
export function norm(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u22ef/g, "...")
    .replace(/\u2014+/g, "\u2014")
    .replace(MARKERS, "")
    .replace(DROP, "");
}

/** A block's text as two sides are compared in it, where scene breaks are all one. */
export const normalOf = (raw: string): string => {
  const normal = norm(raw);
  return isSceneBreak(normal) ? "***" : normal;
};

const block = (where: string, tag: string, raw: string): Block | null => {
  const n = normalOf(raw);
  return n ? { where, tag, text: raw.replace(/\s+/g, " ").trim(), n } : null;
};

const isElement = (node: Node): node is Element => node.nodeType === 1;

// ---------------------------------------------------------------- source side

/**
 * Whether an element is a branch of alternate content that is not source.
 * Every branch holds the same text, so the first mc:Choice is read, and mc:Fallback only when there is none.
 */
function unreadBranch(element: Element): boolean {
  if (!isNs(element, MC, "Choice") && !isNs(element, MC, "Fallback")) return false;
  for (let sibling = element.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (isNs(sibling, MC, "Choice")) return true;
  }
  return false;
}

/**
 * A paragraph's w:t text, as Python's `_docx_blocks` reads it, text boxes anchored in it included.
 * Unlike the Python, tracked moves away and all but one branch of alternate content are left out,
 * and a non-breaking hyphen counts, as the builder outputs one.
 */
function paragraphText(p: Element, refs: string[]): string {
  let text = "";
  const walk = (element: Element): void => {
    for (const child of childElements(element)) {
      if (child.namespaceURI === W && REMOVED_REVISIONS.has(child.localName!)) continue;
      if (unreadBranch(child)) continue;
      // A ruby annotation is a reading aid, which the EPUB side skips as <rt>.
      if (isW(child, "rt")) continue;
      if (isW(child, "t")) text += child.textContent ?? "";
      else if (isW(child, "noBreakHyphen")) text += "\u2011";
      else if (isW(child, "sym")) text += symChar(child) ?? "";
      else if (isW(child, "footnoteReference")) refs.push(wAttr(child, "id") ?? "");
      else walk(child);
    }
  };
  walk(p);
  return text;
}

const MORE = new Set(["drawing", "pict", "object", "oMath", "footnoteReference", "endnoteReference"]);

/** Whether anything but text stands in an element, tracked removals and unread branches aside. */
const holdsMore = (element: Element): boolean =>
  childElements(element).some(
    (child) =>
      !(child.namespaceURI === W && REMOVED_REVISIONS.has(child.localName!)) && !unreadBranch(child) && (MORE.has(child.localName!) || holdsMore(child)),
  );

const outermostParagraphs = (root: Element): Element[] =>
  Array.from(root.getElementsByTagNameNS(W, "p")).filter((p) => {
    for (let parent = p.parentNode; parent && parent !== root; parent = parent.parentNode) {
      if (isW(parent, "p")) return false;
    }
    return true;
  });

/**
 * Body-order blocks of a .docx, paragraphs and table cells, then the notes the body refers to.
 * Word hidden text is not source, as the builders do not output it.
 * Unlike the Python, which reads document.xml alone, footnotes count,
 * in the order of their first reference, as the EPUB lists them.
 */
export async function docxBlocks(docx: Uint8Array): Promise<SourceBlocks> {
  const pkg = await openDocx(docx, { media: false });
  const styles = new StyleResolver(pkg.styles);
  const { body, noteRoot } = prepareParts(pkg, styles);

  const indexOf = new Map(bodyParagraphs(body).map((p, i) => [p, i]));
  const blocks: Block[] = [];
  const objects = new Map<number, string>();
  const numbered = new Set<number>();
  const refs: string[] = [];
  const referredBy = new Map<string, number[]>();
  const para = (p: Element, tag: string): void => {
    const before = refs.length;
    const text = paragraphText(p, refs);
    const paragraph = indexOf.get(p);
    for (const id of refs.slice(before)) if (paragraph !== undefined) referredBy.set(id, [...(referredBy.get(id) ?? []), paragraph]);
    const hasMore = holdsMore(p);
    if (paragraph !== undefined && paraNumbering(p, styles)) numbered.add(paragraph);
    if (hasMore && paragraph !== undefined) objects.set(paragraph, text);
    const b = block("", tag, text);
    if (b) blocks.push({ ...b, paragraph, holdsMore: hasMore });
  };
  const walk = (element: Element): void => {
    for (const child of childElements(element)) {
      if (isW(child, "p")) para(child, "p");
      else if (isW(child, "tbl")) for (const p of outermostParagraphs(child)) para(p, "td");
      else if (!unreadBranch(child)) walk(child);
    }
  };
  walk(body);

  const footnotes = new Map(
    (noteRoot ? childElements(noteRoot) : [])
      .filter((note) => isW(note, "footnote"))
      .map((note) => [wAttr(note, "id") ?? "", note]),
  );
  const notes: Block[] = [];
  for (const id of new Set(refs)) {
    const note = footnotes.get(id);
    if (!note) continue;
    for (const p of childElements(note).filter((child) => isW(child, "p"))) {
      const b = block("", "note", paragraphText(p, []));
      if (b) notes.push({ ...b, referredBy: referredBy.get(id) });
    }
  }
  return { body: blocks, notes, objects, numbered };
}

// ---------------------------------------------------------------- EPUB side

const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "dt", "dd",
  "td", "th", "figcaption", "caption", "pre", "blockquote", "aside",
]);
// Never carry words of the book.
const SKIP_TAGS = new Set(["script", "style", "head", "title", "rt", "rp"]);

const EPUB_NS = "http://www.idpf.org/2007/ops";

const epubTypes = (element: Element): string[] =>
  [element.getAttributeNS(EPUB_NS, "type"), element.getAttribute("role")]
    .join(" ")
    .split(/\s+/)
    .filter(Boolean);

const isNoteref = (element: Element): boolean =>
  epubTypes(element).some((type) => type === "noteref" || type === "doc-noteref");

const isNote = (element: Element): boolean =>
  epubTypes(element).some((type) =>
    ["footnote", "endnote", "rearnote", "doc-footnote", "doc-endnote"].includes(type),
  );

/** Whether a block-level element lies anywhere below `element`. */
function hasBlockDescendant(element: Element): boolean {
  for (const child of childElements(element)) {
    if (BLOCK_TAGS.has(child.localName!) || hasBlockDescendant(child)) return true;
  }
  return false;
}

/** Reads one spine document, with its notes as a stream of their own. */
class PageWalker {
  readonly body: Block[] = [];
  readonly notes: Block[] = [];
  private readonly noterefIds = new Set<string>();

  constructor(
    private readonly where: string,
    root: Element,
  ) {
    for (const element of Array.from(root.getElementsByTagName("*"))) {
      const id = element.getAttribute("id");
      if (id && isNoteref(element)) this.noterefIds.add(id);
    }
  }

  /**
   * A note number is not text of the book: neither the reference in the body
   * nor the backlink that heads the note, so a number joined onto its note is no difference.
   */
  private skipped(element: Element, inNote: boolean): boolean {
    if (SKIP_TAGS.has(element.localName!) || isNoteref(element)) return true;
    // A picture's alt text shown as its caption, a scene break for blank lines,
    // and in a table set as lines, Word's own numbers and the names of columns said again: none is text on the docx side.
    if (["alt", "break", "number", "name"].includes(element.getAttribute("data-source") ?? "")) return true;
    const href = element.getAttribute("href") ?? "";
    return inNote && element.localName === "a" && href.startsWith("#") && this.noterefIds.has(href.slice(1));
  }

  private textOf(element: Element, inNote: boolean): string {
    let text = "";
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 3 || child.nodeType === 4) text += child.nodeValue ?? "";
      else if (isElement(child) && !this.skipped(child, inNote)) text += this.textOf(child, inNote);
    }
    return text;
  }

  /**
   * One block per block-level element, as Python's `_collect`, recursing otherwise.
   * Text loose in a container is emitted too, so no character slips between block tags.
   */
  collect(element: Element, inNote = false): void {
    if (this.skipped(element, inNote)) return;
    if (!inNote && isNote(element)) {
      this.collect(element, true);
      return;
    }
    const out = inNote ? this.notes : this.body;
    const tag = element.localName!;
    if (BLOCK_TAGS.has(tag) && !hasBlockDescendant(element)) {
      const b = block(this.where, tag, this.textOf(element, inNote));
      if (b) out.push(b);
      return;
    }
    for (const child of Array.from(element.childNodes)) {
      if (isElement(child)) this.collect(child, inNote);
      else if (child.nodeType === 3 || child.nodeType === 4) {
        const b = block(this.where, `${tag}:loose`, child.nodeValue ?? "");
        if (b) out.push(b);
      }
    }
  }
}

/** The spine's XHTML documents, leaving out the nav document and the cover page. */
async function spineDocuments(zip: JSZip): Promise<{ path: string; root: Element }[]> {
  const read = async (path: string): Promise<Element> => {
    const file = zip.file(path);
    if (!file) throw new Error(`${path} is not in the EPUB`);
    return parseXml(await file.async("string")).documentElement!;
  };
  const container = await read("META-INF/container.xml");
  const opfPath = container.getElementsByTagName("rootfile")[0]?.getAttribute("full-path") ?? "";
  const opf = await read(opfPath);
  const manifest = new Map(
    Array.from(opf.getElementsByTagName("item"), (item) => [item.getAttribute("id") ?? "", item]),
  );
  const docs: { path: string; root: Element }[] = [];
  for (const itemref of Array.from(opf.getElementsByTagName("itemref"))) {
    const item = manifest.get(itemref.getAttribute("idref") ?? "");
    if (!item || item.getAttribute("media-type") !== "application/xhtml+xml") continue;
    // Unlike the Python, nav is left out: the Word 目錄 stays in the body, so nav would count each heading twice.
    if ((item.getAttribute("properties") ?? "").split(/\s+/).includes("nav")) continue;
    const path = resolvePath(opfPath, item.getAttribute("href") ?? "");
    docs.push({ path, root: await read(path) });
  }
  return docs;
}

/** Every block of the EPUB's spine in reading order, with the notes apart, as Python's `epub_blocks`. */
export async function epubBlocks(epub: Uint8Array): Promise<BookBlocks> {
  const zip = await JSZip.loadAsync(epub);
  const out: BookBlocks = { body: [], notes: [], alts: new Map(), names: new Map() };
  for (const { path, root } of await spineDocuments(zip)) {
    const body = Array.from(root.getElementsByTagName("body"))[0];
    if (!body || epubTypes(body).includes("cover")) continue;
    for (const element of Array.from(body.getElementsByTagName("*"))) {
      const table = element.getAttribute("data-table");
      if (!table) continue;
      if (element.localName === "img") out.alts.set(table, [...(out.alts.get(table) ?? []), element.getAttribute("alt") ?? ""]);
      else {
        const names = Array.from(element.getElementsByTagName("span")).filter((span) => span.getAttribute("data-source") === "name");
        out.names.set(table, new Set(names.map((span) => norm(span.textContent ?? "").replace(/:$/, ""))));
      }
    }
    const walker = new PageWalker(path.split("/").pop()!, root);
    walker.collect(body);
    out.body.push(...walker.body);
    out.notes.push(...walker.notes);
  }
  return out;
}
