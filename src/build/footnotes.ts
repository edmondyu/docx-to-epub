import type { Element } from "@xmldom/xmldom";
import { childElements, isW, wAttr } from "../docx/xml.js";
import { escapeHtml } from "../text/html.js";
import type { RunContext } from "../types.js";
import { runsHtml } from "./runs.js";

export interface FootnoteCollector {
  /** The XHTML to insert where the body refers to this note. */
  ref(noteId: string): string;
}

/** A note's paragraphs as XHTML. A reference inside a note is not followed. */
export const noteParagraphs = (paragraphs: Element[], ctx: RunContext): string[] =>
  paragraphs.map((p) => runsHtml(p, { ...ctx, footnotes: { ref: () => "" } }).replaceAll("<br/>", " ").trim()).filter(Boolean);

const SEPARATORS = new Set(["separator", "continuationSeparator"]);

/**
 * The XHTML paragraphs of each footnote by its w:id, from a root already through unwrapSdt and stripHidden.
 * Line breaks become spaces, as in the reference build.
 */
export function loadFootnotes(root: Element | null, ctx: RunContext): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  for (const note of root ? childElements(root) : []) {
    if (!isW(note, "footnote")) continue;
    const id = wAttr(note, "id");
    if (SEPARATORS.has(wAttr(note, "type") ?? "") || id === null || Number(id) < 0) continue;
    notes.set(id, noteParagraphs(childElements(note).filter((p) => isW(p, "p")), ctx));
  }
  return notes;
}

/**
 * One note, which the epub:type pair with its reference lets readers show as a popup.
 * `back` is the id of the reference its number links back to, and `shown` its number in print where that is another.
 */
export function footnoteDiv(n: number, paras: string[], back = `back_note_${n}`, shown = n): string {
  const body = (paras.length ? paras : [""])
    .map((text, i) => (i === 0 ? `<a href="#${back}" title="返回">${shown}</a> ${text}` : text))
    .map((text) => `<p class="word-wrap-break-word">${text}</p>`)
    .join("");
  return `<div class="footnote" epub:type="footnote" id="note_${n}">${body}</div>`;
}

/** The class of what a list of notes is called, over the first of them. */
export const NOTE_TITLE = "note-title";
/** One for each list, as many may be called the same. */
export interface NoteTitle {
  text: string;
}

/** A reference made in the current chapter: the note's number, its w:id and the reference's own id. */
export interface NoteUse {
  n: number;
  id: string;
  anchor: string;
}

/** Numbers notes across the whole book and lists those of each chapter at its end. */
export class Footnotes implements FootnoteCollector {
  private readonly numbers = new Map<string, number>();
  /** References made so far to each note, to keep their ids unique. */
  private readonly refs = new Map<number, number>();
  private used: NoteUse[] = [];
  /** The file each note is listed in, which is the first to refer to it. */
  private readonly homes = new Map<number, string>();
  /** Those that are in the book already, as one list may have the notes of several chapters. */
  private readonly titled = new Set<NoteTitle>();

  /** `printed` has the number each note is shown by, which is the one it is counted by unless given, and `titles` what the list it is from is called, if anything. */
  constructor(private readonly notes: Map<string, string[]>, private readonly printed: ReadonlyMap<string, number> = new Map(), private readonly titles: ReadonlyMap<string, NoteTitle> = new Map()) {}

  /** Adds a note that is not Word's own, by an id of the caller's. */
  add(id: string, paras: string[]): void {
    this.notes.set(id, paras);
  }

  get count(): number {
    return this.numbers.size;
  }

  ref(noteId: string): string {
    let n = this.numbers.get(noteId);
    if (n === undefined) {
      n = this.numbers.size + 1;
      this.numbers.set(noteId, n);
    }
    const seen = (this.refs.get(n) ?? 0) + 1;
    this.refs.set(n, seen);
    const shown = this.printed.get(noteId) ?? n;
    const anchor = seen === 1 ? `back_note_${n}` : `back_note_${n}_${seen}`;
    this.used.push({ n, id: noteId, anchor });
    return (
      `<sup><small><a epub:type="noteref" class="noteref" href="#note_${n}" id="${anchor}" ` +
      `role="doc-noteref" title="${shown}">${shown}</a></small></sup>`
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

  /**
   * Ends the chapter in `file`, whose markup is `parts`.
   * Lists there each note it is the first to refer to, linking back to its first reference there;
   * a reference to a note listed in an earlier file is pointed at that file.
   */
  flush(file: string, parts: string[]): void {
    const first = new Map<number, NoteUse>();
    for (const use of this.used) if (!first.has(use.n)) first.set(use.n, use);
    this.used = [];
    const divs: string[] = [];
    let title: NoteTitle | undefined;
    for (const { n, id, anchor } of [...first.values()].sort((a, b) => a.n - b.n)) {
      const home = this.homes.get(n);
      if (home === undefined) {
        this.homes.set(n, file);
        const own = this.titles.get(id);
        if (own && own !== title) divs.push(`<p class="${NOTE_TITLE}"${this.titled.has(own) ? ' data-source="name"' : ""}>${escapeHtml(own.text)}</p>`);
        if (own) this.titled.add(own);
        title = own ?? title;
        divs.push(footnoteDiv(n, this.notes.get(id) ?? [], anchor, this.printed.get(id)));
      } else {
        for (let i = 0; i < parts.length; i++) parts[i] = parts[i]!.replaceAll(`href="#note_${n}"`, `href="${home}#note_${n}"`);
      }
    }
    if (divs.length) parts.push(`<div class="endnoteline"></div>\n<div class="endnote">\n${divs.join("\n")}\n</div>`);
  }
}
