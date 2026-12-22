import type { Element } from "@xmldom/xmldom";
import { W, wAttr } from "../docx/xml.js";
import type { RunContext } from "../types.js";
import { runsHtml } from "./runs.js";

export interface FootnoteCollector {
  /** The XHTML to insert where the body refers to this note. */
  ref(noteId: string): string;
}

const SEPARATORS = new Set(["separator", "continuationSeparator"]);

const isW = (node: unknown, name: string): node is Element =>
  (node as Element).namespaceURI === W && (node as Element).localName === name;

/**
 * The XHTML paragraphs of each footnote by its w:id, from a root already through unwrapSdt and stripHidden.
 * Line breaks become spaces, as in the reference build.
 */
export function loadFootnotes(root: Element | null, ctx: RunContext): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  // A reference inside a note is not followed.
  const noteCtx: RunContext = { ...ctx, footnotes: { ref: () => "" } };
  for (const note of Array.from(root?.childNodes ?? [])) {
    if (!isW(note, "footnote")) continue;
    const id = wAttr(note, "id");
    if (SEPARATORS.has(wAttr(note, "type") ?? "") || id === null || Number(id) < 0) continue;
    const paras = Array.from(note.childNodes)
      .filter((p) => isW(p, "p"))
      .map((p) => runsHtml(p as Element, noteCtx).replaceAll("<br/>", " ").trim())
      .filter(Boolean);
    notes.set(id, paras.length ? paras : [""]);
  }
  return notes;
}

/** One note, which the epub:type pair with its reference lets readers show as a popup. */
export function footnoteDiv(n: number, paras: string[]): string {
  const body = (paras.length ? paras : [""])
    .map((text, i) => (i === 0 ? `<a href="#back_note_${n}" title="返回">${n}</a> ${text}` : text))
    .map((text) => `<p class="word-wrap-break-word">${text}</p>`)
    .join("");
  return `<div class="footnote" epub:type="footnote" id="note_${n}">${body}</div>`;
}

/** A reference made in the current chapter: the note's number and w:id. */
export interface NoteUse {
  n: number;
  id: string;
}

/** Numbers notes across the whole book and lists those of each chapter at its end. */
export class Footnotes implements FootnoteCollector {
  private readonly numbers = new Map<string, number>();
  /** References made so far to each note, to keep their ids unique. */
  private readonly refs = new Map<number, number>();
  private used: NoteUse[] = [];

  constructor(private readonly notes: Map<string, string[]>) {}

  get count(): number {
    return this.numbers.size;
  }

  ref(noteId: string): string {
    let n = this.numbers.get(noteId);
    if (n === undefined) {
      n = this.numbers.size + 1;
      this.numbers.set(noteId, n);
    }
    this.used.push({ n, id: noteId });
    const seen = (this.refs.get(n) ?? 0) + 1;
    this.refs.set(n, seen);
    // The note's backlink goes to the first reference.
    const id = seen === 1 ? `back_note_${n}` : `back_note_${n}_${seen}`;
    return (
      `<sup><small><a epub:type="noteref" class="noteref" href="#note_${n}" id="${id}" ` +
      `role="doc-noteref" title="${n}">${n}</a></small></sup>`
    );
  }

  /** How many references the current chapter has made, to detach those made after it. */
  get mark(): number {
    return this.used.length;
  }

  /** Takes back the references made since `mark`, for markup that will land in another chapter. */
  detach(mark: number): NoteUse[] {
    return this.used.splice(mark);
  }

  /** Lists detached references in the chapter that receives their markup. */
  attach(uses: NoteUse[]): void {
    this.used.push(...uses);
  }

  /** The note list of the chapter now ending, "" when it refers to none. */
  flush(): string {
    if (!this.used.length) return "";
    const seen = new Set<number>();
    const divs = this.used
      .sort((a, b) => a.n - b.n)
      .filter(({ n }) => !seen.has(n) && seen.add(n))
      .map(({ n, id }) => footnoteDiv(n, this.notes.get(id) ?? [""]));
    this.used = [];
    return `<div class="endnoteline"></div>\n<div class="endnote">\n${divs.join("\n")}\n</div>`;
  }
}
