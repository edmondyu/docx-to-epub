import JSZip from "jszip";
import { fieldLink } from "./build/links.js";
import { XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import { FILE_START, docxBody } from "./docx/body.js";
import { readMain, readRels, readXml, targetOfType, type Relationship } from "./docx/package.js";
import { StyleResolver, styleHeadingKind } from "./docx/styles.js";
import { R, W, childElements, isW, paraStyleId, parseXml, wAttr, wChild } from "./docx/xml.js";
import { partTitle } from "./merge-plan.js";
import { escapeHtml } from "./text/html.js";
import type { MergeFile } from "./types.js";

const TITLE_STYLE = "MergedChapterTitle";
const CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const PACKAGE_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";

const serialize = (node: Document | Element): string => new XMLSerializer().serializeToString(node);
const all = (root: Element, name: string): Element[] => Array.from(root.getElementsByTagNameNS(W, name));
const setVal = (element: Element, value: string, name = "val"): void => element.setAttributeNS(W, `w:${name}`, value);
const emptyPart = (name: string): Document => parseXml(`<w:${name} xmlns:w="${W}"/>`);

/** The child `name` of an element, made as its first child when it has none. */
function firstChildNamed(parent: Element, name: string): Element {
  const found = wChild(parent, name);
  if (found) return found;
  const made = parent.ownerDocument!.createElementNS(W, `w:${name}`);
  parent.insertBefore(made, parent.firstChild);
  return made;
}

const setParaStyle = (p: Element, styleId: string): void =>
  setVal(firstChildNamed(firstChildNamed(p, "pPr"), "pStyle"), styleId);

/** Sets on each run what hides it by the paragraph's style, which is about to change. */
function keepHidden(p: Element, styles: StyleResolver): void {
  for (const run of all(p, "r")) {
    for (const name of ["vanish", "webHidden"] as const) {
      const rPr = wChild(run, "rPr");
      if (!wChild(rPr, name) && styles.toggle(rPr, paraStyleId(p), name)) firstChildNamed(firstChildNamed(run, "rPr"), name);
    }
  }
}

/** The subtype of each picture's media type that is not its extension. */
const SUBTYPES: Record<string, string> = { jpg: "jpeg", tif: "tiff", svg: "svg+xml", emf: "x-emf", wmf: "x-wmf" };

/** The styles of every file. One that differs from another of its id gets an id of its own. */
class StyleMerger {
  readonly part = emptyPart("styles");
  private readonly root = this.part.documentElement!;
  /** What each id stands for. */
  private readonly taken = new Map<string, string>();
  private defaultId: string | null = null;

  constructor() {
    this.add(
      parseXml(
        `<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="${TITLE_STYLE}">` +
          "<w:name w:val=\"heading 1\"/><w:pPr><w:outlineLvl w:val=\"0\"/></w:pPr></w:style></w:styles>",
      ).documentElement!,
    );
  }

  /** Adds a file's styles and points `roots`, the parts that use them, at the ids they now have. */
  merge(styles: Document | null, roots: Element[]): void {
    const root = styles?.documentElement ?? emptyPart("styles").documentElement!;
    const isDefault = (style: Element): boolean =>
      wAttr(style, "type") === "paragraph" && ["1", "true"].includes(wAttr(style, "default") ?? "");
    let fallback = all(root, "style").filter(isDefault).pop();
    if (!fallback) {
      fallback = root.ownerDocument!.createElementNS(W, "w:style");
      setVal(fallback, "paragraph", "type");
      setVal(fallback, "MergedNormal", "styleId");
      root.appendChild(fallback);
    }
    // One part has one set of document defaults, so each file's go into the styles that inherit them.
    const defaults = wChild(wChild(wChild(root, "docDefaults"), "rPrDefault"), "rPr");
    for (const style of defaults ? all(root, "style") : []) {
      if (wAttr(style, "type") !== "paragraph" || wChild(style, "basedOn")) continue;
      const rPr = wChild(style, "rPr") ?? style.ownerDocument!.createElementNS(W, "w:rPr");
      style.appendChild(rPr);
      for (const property of childElements(defaults!)) {
        if (!wChild(rPr, property.localName!)) rPr.appendChild(property.cloneNode(true));
      }
    }

    const ids = this.add(root);
    const defaultId = ids.get(wAttr(fallback, "styleId") ?? "")!;
    if (this.defaultId === null) {
      this.defaultId = defaultId;
      const merged = all(this.root, "style").find((style) => wAttr(style, "styleId") === defaultId)!;
      setVal(merged, "1", "default");
    }
    for (const part of roots) {
      for (const p of all(part, "p")) {
        const styleId = ids.get(paraStyleId(p)) ?? defaultId;
        if (styleId !== paraStyleId(p) && (paraStyleId(p) || styleId !== this.defaultId)) setParaStyle(p, styleId);
      }
      for (const name of ["rStyle", "tblStyle"]) {
        for (const element of all(part, name)) {
          const styleId = ids.get(wAttr(element, "val") ?? "");
          if (styleId !== undefined) setVal(element, styleId);
        }
      }
    }
  }

  /** Adds the styles of a w:styles element, and returns the id each now has. */
  private add(root: Element): Map<string, string> {
    const styles = new Map(all(root, "style").map((style) => [wAttr(style, "styleId") ?? "", style]));
    const ids = new Map<string, string>();
    const adding = new Set<string>();
    const place = (id: string): string => {
      const known = ids.get(id);
      if (known !== undefined) return known;
      const style = styles.get(id);
      // A chain that runs in a circle stops here, as a missing style would.
      if (!style || adding.has(id)) return id;
      adding.add(id);
      const copy = style.cloneNode(true) as Element;
      const basedOn = wChild(copy, "basedOn");
      if (basedOn) setVal(basedOn, place(wAttr(basedOn, "val") ?? ""));
      for (const unread of ["link", "next", "rsid"]) {
        const element = wChild(copy, unread);
        if (element) copy.removeChild(element);
      }
      copy.removeAttributeNS(W, "default");
      const meaning = serialize(copy);
      let name = id;
      for (let n = 2; this.taken.has(name) && this.taken.get(name) !== meaning; n++) name = `${id}-${n}`;
      if (!this.taken.has(name)) {
        this.taken.set(name, meaning);
        setVal(copy, name, "styleId");
        this.root.appendChild(this.part.importNode(copy, true));
      }
      ids.set(id, name);
      return name;
    };
    for (const id of styles.keys()) place(id);
    return ids;
  }
}

/** The lists of every file, numbered apart so that none counts on from another file's. */
class NumberingMerger {
  readonly part = emptyPart("numbering");
  private readonly root = this.part.documentElement!;
  private count = 0;

  /** Adds a file's lists and points `roots`, the parts that use them, at the ids they now have. */
  merge(numbering: Document | null, roots: Element[]): void {
    const abstracts = new Map<string, string>();
    const nums = new Map<string, string>();
    const renumber = (ids: Map<string, string>, id: string): string => {
      const known = ids.get(id) ?? String(++this.count);
      ids.set(id, known);
      return known;
    };
    const root = numbering?.documentElement ?? null;
    // Word reads the definitions only when they come before the lists.
    const firstNum = wChild(this.root, "num");
    for (const abstract of root ? all(root, "abstractNum") : []) {
      const copy = this.part.importNode(abstract, true);
      setVal(copy, renumber(abstracts, wAttr(abstract, "abstractNumId") ?? ""), "abstractNumId");
      this.root.insertBefore(copy, firstNum);
    }
    for (const num of root ? all(root, "num") : []) {
      const copy = this.part.importNode(num, true);
      setVal(copy, renumber(nums, wAttr(num, "numId") ?? ""), "numId");
      const abstract = wChild(copy, "abstractNumId");
      if (abstract) setVal(abstract, renumber(abstracts, wAttr(abstract, "val") ?? ""));
      this.root.appendChild(copy);
    }
    for (const reference of roots.flatMap((part) => all(part, "numId"))) {
      const id = wAttr(reference, "val") ?? "0";
      if (id !== "0") setVal(reference, renumber(nums, id));
    }
  }
}

/** The footnotes or endnotes of every file, numbered on from one file to the next. */
class NoteMerger {
  readonly part: Document;
  private readonly root: Element;
  private count = 0;

  constructor(private readonly kind: "footnote" | "endnote") {
    this.part = emptyPart(`${kind}s`);
    this.root = this.part.documentElement!;
  }

  get isEmpty(): boolean {
    return this.count === 0;
  }

  merge(notes: Document | null, body: Element): void {
    const ids = new Map<string, string>();
    const root = notes?.documentElement;
    for (const note of root ? all(root, this.kind) : []) {
      const type = wAttr(note, "type");
      if (type !== null && type !== "normal") continue;
      const id = String(++this.count);
      ids.set(wAttr(note, "id") ?? "", id);
      const copy = this.part.importNode(note, true);
      setVal(copy, id, "id");
      this.root.appendChild(copy);
    }
    for (const reference of all(body, `${this.kind}Reference`)) {
      // One without its note takes an id no note has, not one that is another file's.
      setVal(reference, ids.get(wAttr(reference, "id") ?? "") ?? String(++this.count), "id");
    }
  }
}

/** Gives the relationships the ids `rename` makes, and the attributes that name them too. */
function renameRels(root: Element, rels: Relationship[], rename: (id: string) => string): void {
  const known = new Set(rels.map((rel) => rel.id));
  for (const element of Array.from(root.getElementsByTagName("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI === R && known.has(attribute.value)) {
        element.setAttributeNS(R, attribute.name, rename(attribute.value));
      }
    }
  }
}

/** A field's instruction with the bookmark it refers to renamed; its command, switches and other arguments stay. */
function renameReference(instruction: string, names: (name: string) => string): string {
  const rename = (pattern: RegExp): string =>
    instruction.replace(pattern, (_, before: string, quoted: string | undefined, bare: string) =>
      before + (quoted === undefined ? names(bare) : `"${names(quoted)}"`),
    );
  if (/^\s*(?:REF|PAGEREF|NOTEREF)\s/i.test(instruction)) return rename(/^(\s*\w+\s+)(?:"([^"]*)"|([^\s"\\]+))/);
  // After an address, \l names a part of that other document.
  if (/^\s*HYPERLINK\s/i.test(instruction) && fieldLink(instruction)?.bookmark !== undefined) return rename(/(\\l\s+)(?:"([^"]*)"|([^\s"\\]+))/i);
  return instruction;
}

/** The w:instrText elements of each field under `root`, over which Word may split one instruction. */
function fieldInstructions(root: Element): Element[][] {
  const found: Element[][] = [];
  const open: Element[][] = [];
  for (const element of Array.from(root.getElementsByTagNameNS(W, "*"))) {
    if (isW(element, "instrText")) open.at(-1)?.push(element);
    if (!isW(element, "fldChar")) continue;
    const type = wAttr(element, "fldCharType");
    if (type === "begin") found.push(open[open.push([]) - 1]!);
    else if (type === "end") open.pop();
  }
  return found;
}

/** Word's own name for the start of a document. */
const TOP = "_top";

/** The bookmarks of every file, numbered apart, and named apart where two share a name, so that a link leads to its own file's. */
class BookmarkMerger {
  private count = 0;
  /** In lower case, as Word takes names in any case. */
  private readonly taken = new Set<string>();

  /**
   * Renames a file's bookmarks in `roots`, its parts, and what refers to them.
   * Returns the bookmark its links to the top now name, null when it has none.
   */
  merge(roots: Element[]): string | null {
    /** The new names, by the old in lower case. */
    const names = new Map<string, string>();
    const ids = new Map<string, string>();
    const starts = roots.flatMap((root) => all(root, "bookmarkStart"));
    const own = new Set(starts.map((start) => (wAttr(start, "name") ?? "").toLowerCase()));
    const seen = new Set<string>();
    for (const start of starts) {
      const id = String(++this.count);
      ids.set(wAttr(start, "id") ?? "", id);
      setVal(start, id, "id");
      let name = wAttr(start, "name") ?? "";
      const key = name.toLowerCase();
      if (this.taken.has(key)) {
        const free = this.freeName(id, own);
        // The first of a name in its file is the one a link leads to.
        if (!seen.has(key)) names.set(key, free);
        setVal(start, free, "name");
        name = free;
      }
      this.taken.add(name.toLowerCase());
      seen.add(key);
    }
    let top: string | null = null;
    /** What a reference is to name: one without a bookmark in its own file must not find another file's. */
    const renamed = (name: string): string => {
      const key = name.toLowerCase();
      if (!names.has(key) && !own.has(key)) {
        const free = this.freeName(String(++this.count), own);
        names.set(key, free);
        if (key === TOP) top = free;
      }
      return names.get(key) ?? name;
    };
    for (const root of roots) {
      for (const link of all(root, "hyperlink")) {
        const name = wAttr(link, "anchor");
        // With a relationship, the anchor is a part of that other document.
        if (name && !link.hasAttributeNS(R, "id")) setVal(link, renamed(name), "anchor");
      }
      for (const field of all(root, "fldSimple")) setVal(field, renameReference(wAttr(field, "instr") ?? "", renamed), "instr");
      for (const texts of fieldInstructions(root)) {
        const instruction = texts.map((text) => text.textContent ?? "").join("");
        const changed = renameReference(instruction, renamed);
        // The first element takes the whole, as the parts no longer line up.
        if (changed !== instruction) texts.forEach((text, i) => (text.textContent = i ? "" : changed));
      }
    }
    this.renumberEnds(roots, ids);
    return top;
  }

  private renumberEnds(roots: Element[], ids: ReadonlyMap<string, string>): void {
    for (const end of roots.flatMap((root) => all(root, "bookmarkEnd"))) {
      setVal(end, ids.get(wAttr(end, "id") ?? "") ?? String(++this.count), "id");
    }
  }

  private freeName(id: string, own: ReadonlySet<string>): string {
    let free = `_Merged${id}`;
    for (let n = 2; this.taken.has(free.toLowerCase()) || own.has(free.toLowerCase()); n++) free = `_Merged${id}_${n}`;
    this.taken.add(free.toLowerCase());
    return free;
  }

  /** Marks a paragraph as the first of its file, for the builder. */
  markFileStart(p: Element): void {
    this.insert(p, `${FILE_START}${this.count + 1}`);
  }

  insert(p: Element, bookmark: string): void {
    const pPr = wChild(p, "pPr");
    const after = pPr ? pPr.nextSibling : p.firstChild;
    const id = String(++this.count);
    for (const name of ["bookmarkStart", "bookmarkEnd"]) {
      const element = p.ownerDocument!.createElementNS(W, `w:${name}`);
      setVal(element, id, "id");
      if (name === "bookmarkStart") setVal(element, bookmark, "name");
      p.insertBefore(element, after);
    }
  }
}

/** The relationships of each part of the merged document. */
class RelationshipMerger {
  private readonly parts = new Map<string, string[]>();
  private readonly extensions = new Set<string>();
  private pictures = 0;

  constructor(private readonly out: JSZip) {}

  add(part: string, id: string, type: string, target: string, external = false): void {
    const mode = external ? " TargetMode=\"External\"" : "";
    const list = this.parts.get(part) ?? [];
    this.parts.set(part, list);
    list.push(`<Relationship Id="${escapeHtml(id)}" Type="${escapeHtml(type)}" Target="${escapeHtml(target)}"${mode}/>`);
  }

  /** Takes over the links and pictures of `root`, a part of the file `zip`, before it joins `part`. */
  async merge(part: string, root: Element, rels: Relationship[], zip: JSZip, prefix: string): Promise<void> {
    const rename = (id: string): string => `${prefix}-${id}`;
    renameRels(root, rels, rename);
    for (const { id, type, target, external } of rels) {
      if (external) this.add(part, rename(id), type, target, true);
      const file = !external && type.endsWith("/image") ? zip.file(target) : null;
      if (!file) continue;
      const extension = /\.(\w+)$/.exec(target)?.[1]?.toLowerCase() ?? "";
      const path = `media/image${++this.pictures}${extension && `.${extension}`}`;
      if (extension) this.extensions.add(extension);
      this.out.file(`word/${path}`, await file.async("uint8array"));
      this.add(part, rename(id), type, path);
    }
  }

  /** The content type of each kind of picture. */
  get defaults(): string {
    return [...this.extensions]
      .map((extension) => `<Default Extension="${extension}" ContentType="image/${SUBTYPES[extension] ?? extension}"/>`)
      .join("");
  }

  write(): void {
    for (const [part, list] of this.parts) this.out.file(`word/_rels/${part}.xml.rels`, relsXml(list.join("")));
  }
}

const relsXml = (content: string): string => `<Relationships xmlns="${PACKAGE_RELS}">${content}</Relationships>`;

/**
 * Joins the files, in the order given, into one Word document with each file a chapter of its own.
 * The title `planMerge` shows for a file becomes its Heading 1.
 */
export async function mergeDocx(files: MergeFile[]): Promise<Uint8Array> {
  if (!files.length) throw new Error("No files to merge");
  const out = new JSZip();
  const styles = new StyleMerger();
  const numbering = new NumberingMerger();
  const bookmarks = new BookmarkMerger();
  const footnotes = new NoteMerger("footnote");
  const endnotes = new NoteMerger("endnote");
  const relationships = new RelationshipMerger(out);
  let merged: { document: Document; body: Element } | null = null;

  for (const [index, file] of files.entries()) {
    const zip = await JSZip.loadAsync(file.data);
    const { document, rels } = await readMain(zip);
    const body = docxBody({ document });
    const part = (type: string): Promise<Document | null> => readXml(zip, targetOfType(rels, type));
    const own = { styles: await part("styles"), footnotes: await part("footnotes"), endnotes: await part("endnotes") };

    const resolver = new StyleResolver(own.styles);
    const { title, paragraph, tabNames, notes, textless, first } = partTitle(body, resolver, file);
    for (const tabName of tabNames) tabName.parentNode!.removeChild(tabName);
    // Nothing is taken out, as a symbol or hidden text there is still to be reported.
    // At the start of the book the textless ones stay, where the builder reads the front matter's page breaks.
    for (const p of [...notes, ...(index ? textless : [])].reverse()) paragraph!.parentNode!.insertBefore(p, paragraph!.nextSibling);
    const roots = [body, own.footnotes?.documentElement, own.endnotes?.documentElement].filter((root) => !!root) as Element[];
    const top = bookmarks.merge(roots);
    numbering.merge(await part("numbering"), own.styles?.documentElement ? [...roots, own.styles.documentElement] : roots);
    const isStyled = paragraph !== null && styleHeadingKind(resolver, paraStyleId(paragraph)) === 1;
    if (paragraph && !isStyled) keepHidden(paragraph, resolver);
    styles.merge(own.styles, roots);
    if (!paragraph) {
      const heading = document.createElementNS(W, "w:p");
      const text = document.createElementNS(W, "w:t");
      text.appendChild(document.createTextNode(title));
      heading.appendChild(document.createElementNS(W, "w:r")).appendChild(text);
      body.insertBefore(heading, body.firstChild);
      setParaStyle(heading, TITLE_STYLE);
      bookmarks.markFileStart(heading);
      if (top !== null) bookmarks.insert(heading, top);
    } else if (!isStyled) {
      setParaStyle(paragraph, TITLE_STYLE);
    }
    if (first) {
      bookmarks.markFileStart(first);
      if (top !== null) bookmarks.insert(first, top);
    }

    await relationships.merge("document", body, rels, zip, `f${index + 1}`);
    for (const kind of ["footnotes", "endnotes"] as const) {
      const root = own[kind]?.documentElement;
      const path = targetOfType(rels, kind);
      if (root && path) await relationships.merge(kind, root, await readRels(zip, path), zip, `f${index + 1}`);
    }
    footnotes.merge(own.footnotes, body);
    endnotes.merge(own.endnotes, body);

    // The section settings of a file would stand amid the book, and name headers and footers that are not carried over.
    for (const section of all(body, "sectPr")) section.parentNode!.removeChild(section);
    if (!merged) merged = { document, body };
    else for (const element of childElements(body)) merged.body.appendChild(merged.document.importNode(element, true));
  }

  const overrides: string[] = [];
  const addPart = (name: string, contentType: string, part: Document): void => {
    out.file(`word/${name}.xml`, serialize(part));
    overrides.push(`<Override PartName="/word/${name}.xml" ContentType="${WML}.${contentType}+xml"/>`);
    if (name !== "document") relationships.add("document", `rId-${name}`, `${R}/${name}`, `${name}.xml`);
  };
  addPart("document", "document.main", merged!.document);
  addPart("styles", "styles", styles.part);
  addPart("numbering", "numbering", numbering.part);
  if (!footnotes.isEmpty) addPart("footnotes", "footnotes", footnotes.part);
  if (!endnotes.isEmpty) addPart("endnotes", "endnotes", endnotes.part);

  out.file(
    "[Content_Types].xml",
    `<Types xmlns="${CONTENT_TYPES}">` +
      "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>" +
      `<Default Extension="xml" ContentType="application/xml"/>${relationships.defaults}${overrides.join("")}</Types>`,
  );
  out.file("_rels/.rels", relsXml(`<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>`));
  relationships.write();
  return out.generateAsync({ type: "uint8array" });
}
