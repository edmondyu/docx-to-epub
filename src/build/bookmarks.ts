import type { Element } from "@xmldom/xmldom";
import { childElements, contentElements, isInside, isW, wAttr } from "../docx/xml.js";
import { chapterFile } from "../epub/chapter.js";
import { escapeHtml, stripTags, unescapeHtml } from "../text/html.js";
import { chapterMark, listLines } from "../report.js";
import type { Link, ReportItem } from "../types.js";
import type { Page } from "./pages.js";
import { paragraphText } from "./runs.js";

const LISTED_MAX = 20;
/** A link still to be pointed at the file its bookmark ends up in. */
const PENDING = /<a href="#bookmark:([^"]*)">(.*?)<\/a>/gs;
const ANCHOR = / id="(bookmark_\d+)"/g;
/** Word's own name for the start of the document. */
const TOP = "_top";

// Word takes the names of bookmarks in any case.
const keyOf = (name: string): string => name.toLowerCase();

/** The links within the book: each bookmark that one leads to is marked where its paragraph is set. */
export class Bookmarks {
  /** The paragraph of each bookmark that a link leads to. */
  private readonly places = new Map<string, Element>();
  private readonly targets: Set<Element>;
  /** The id that marks each paragraph set so far. */
  private readonly ids = new Map<Element, string>();
  /** Paragraphs with nothing set to mark, whose links lead to the next one. */
  private waiting: Element[] = [];
  /** The links left out, each after the chapter it is in. */
  private readonly lost: string[] = [];

  /** `elements` are the paragraphs of the body in order, `notes` the footnotes, and `links` those of the whole book. */
  constructor(body: Element, elements: Element[], notes: Element | null, links: Iterable<Link>) {
    const wanted = new Set([...links].flatMap(({ bookmark }) => (bookmark === undefined ? [] : [keyOf(bookmark)])));
    if (elements[0] && wanted.has(TOP)) this.places.set(TOP, elements[0]);
    if (wanted.size) {
      this.find(body, elements, wanted);
      // An empty paragraph of a note is not set, so its bookmark goes to the next in that note.
      for (const note of notes ? childElements(notes) : []) this.find(note, childElements(note).filter((p) => isW(p, "p") && paragraphText(p).trim()), wanted);
    }
    this.targets = new Set(this.places.values());
  }

  /** Finds the paragraph of each bookmark under `root` that is wanted and has none yet. */
  private find(root: Element, elements: Element[], wanted: ReadonlySet<string>): void {
    const paragraphs = new Set(elements);
    let current: Element | undefined;
    // Those between paragraphs belong to the next.
    const between: string[] = [];
    const place = (key: string, p: Element): void => {
      if (!this.places.has(key)) this.places.set(key, p);
    };
    for (const element of contentElements(root)) {
      if (paragraphs.has(element)) {
        current = element;
        for (const key of between.splice(0)) place(key, element);
      } else if (isW(element, "bookmarkStart")) {
        const key = keyOf(wAttr(element, "name") ?? "");
        if (!wanted.has(key)) continue;
        if (current && isInside(element, current)) place(key, current);
        else between.push(key);
      }
    }
    const last = elements.at(-1);
    if (last) for (const key of between) place(key, last);
  }

  /** Whether a link leads to a bookmark that the book has. */
  has(link: Link | undefined): boolean {
    return link?.bookmark !== undefined && this.places.has(keyOf(link.bookmark));
  }

  /** The id for what the paragraphs set, null when no link leads to them. */
  idOf(...elements: Element[]): string | null {
    for (const p of elements) this.pass(p);
    return this.mark();
  }

  /** The mark to set at the start of a paragraph, "" when no link leads to it. */
  anchor(p: Element): string {
    const id = this.idOf(p);
    return id === null ? "" : `<span id="${id}"></span>`;
  }

  private mark(): string | null {
    const marked = this.waiting.splice(0);
    if (!marked.length) return null;
    const id = `bookmark_${this.ids.size + 1}`;
    for (const one of marked) this.ids.set(one, id);
    return id;
  }

  /** Goes past a paragraph, which may have set nothing, as an empty one or one left out does not. */
  pass(p: Element): void {
    if (this.targets.has(p) && !this.ids.has(p)) this.waiting.push(p);
  }

  /** The words of a link, to be pointed at its bookmark by `resolve`. */
  link(bookmark: string, words: string): string {
    return `<a href="#bookmark:${escapeHtml(bookmark)}">${words}</a>`;
  }

  /** Notes a link that cannot be set, of which only the words stay. */
  leaveOut(shown: string, chapter: string): void {
    this.lost.push(chapterMark(chapter) + shown);
  }

  /** Points the links at the files their bookmarks are in; one without any keeps its words alone. */
  resolve(pages: Page[]): void {
    // With nothing after them, the end of the book is the nearest.
    const end = this.mark();
    if (end !== null) pages.at(-1)?.parts.push(`<div id="${end}"></div>`);
    const files = new Map<string, string>();
    pages.forEach(({ parts }, i) => {
      for (const part of parts) for (const [, id] of part.matchAll(ANCHOR)) files.set(id!, chapterFile(i));
    });
    pages.forEach((page, i) => {
      page.parts = page.parts.map((part) =>
        part.replace(PENDING, (_, name: string, words: string) => {
          const p = this.places.get(keyOf(unescapeHtml(name)));
          const id = p && this.ids.get(p);
          const file = id && files.get(id);
          if (!file) {
            this.leaveOut(unescapeHtml(stripTags(words)).trim(), page.title);
            return words;
          }
          return `<a href="${file === chapterFile(i) ? "" : file}#${id}">${words}</a>`;
        }),
      );
    });
  }

  get report(): ReportItem[] {
    if (!this.lost.length) return [];
    return [
      {
        level: "yellow",
        code: "internal-link-dropped",
        message: `有 ${this.lost.length} 個書內連結未能保留，只留下文字；如需要，請在 Word 檢查連結的目標`,
        detail: listLines(this.lost, LISTED_MAX),
      },
    ];
  }
}
