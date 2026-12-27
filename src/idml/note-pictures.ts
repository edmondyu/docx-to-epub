import type { ReportItem } from "../types.js";
import { pagesOf } from "./lists.js";
import { lettersOf } from "./print.js";
import type { IdmlBook } from "./read.js";
import { notesOf, textOf } from "./stories.js";
import type { Box } from "./types.js";

/** A picture that may be of a note, with the address it leads to where it is a code. */
export interface NotePicture {
  page: number;
  box: Box;
  address?: string;
}

/** So many letters tell where a note begins on its page. */
const HEAD = 16;
const LEAST = 4;
/** How large the letters of a note are where nothing says. */
const SIZE = 8;
/** Notes that overlap a picture by this share alike may both be meant. */
const ALIKE = 0.9;

/** An address as it is told from others, however it is typed. */
const plain = (address: string): string => {
  let text = address;
  try { text = decodeURI(address); } catch { /* One that is broken is as it is. */ }
  return text.toLowerCase().replace(/\s+/g, "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
};
/** Whether a text, whose address may go on over the end of a line, has this one. */
const hasAddress = (text: string, address: string): boolean => plain(address) !== "" && text.toLowerCase().replace(/\s+/g, "").includes(plain(address));

interface NoteAt {
  id: string;
  text: string;
  y0: number;
  y1: number;
}

/** The notes at the foot of a page, from the top, none where the text goes on under them. */
function notesAt({ paragraphs, notes, print, match }: Pick<IdmlBook, "paragraphs" | "notes" | "print" | "match">, page: number): NoteAt[] {
  const printed = print[page + match.offset];
  if (!printed) return [];
  const ids = new Set(paragraphs.flatMap((para) => (para.page === page || para.page === page - 1 ? notesOf(para) : [])));
  let end = printed.letters.length;
  // From the last up, as two may begin alike.
  const found = [...ids].reverse().flatMap((id): NoteAt[] => {
    const own = notes.get(id) ?? [];
    const text = own.map(textOf).join("");
    const letters = lettersOf(text);
    if (letters.length < LEAST) return [];
    // The text may say the same above.
    const head = letters.slice(0, HEAD);
    const above = end > 0 ? printed.letters.lastIndexOf(head, end - 1) : -1;
    const at = above >= 0 ? above : printed.letters.lastIndexOf(head);
    if (at < 0) return [];
    end = at;
    const lines = printed.y.slice(at, at + letters.length).filter((y) => y >= printed.y[at]!);
    return [{ id, text, y0: printed.y[at]! - (own[0]!.size ?? SIZE), y1: lines.reduce((most, y) => Math.max(most, y), 0) }];
  }).sort((a, b) => a.y0 - b.y0);
  const top = found[0]?.y0 ?? 0;
  const isUnder = paragraphs.some(({ place, isPlaced }) => !isPlaced && place?.page === page + match.offset && printed.y[place.at]! > top);
  return isUnder ? [] : found;
}

/** The note each picture beside the notes of its page is of: the one that has its address, or else the one on its lines. */
export function notesOfPictures<T extends NotePicture>(book: Pick<IdmlBook, "paragraphs" | "notes" | "print" | "match" | "isVertical">, pictures: T[]): { notes: Map<T, string>; unsure: T[] } {
  const out = new Map<T, string>();
  const unsure: T[] = [];
  if (book.isVertical || !book.notes.size) return { notes: out, unsure };
  const byPage = new Map<number, NoteAt[]>();
  for (const one of pictures) {
    const { page, box, address } = one;
    const notes = byPage.get(page) ?? notesAt(book, page);
    byPage.set(page, notes);
    if (!notes.length || (box.y0 + box.y1) / 2 < notes[0]!.y0) continue;
    const named = address ? notes.filter(({ text }) => hasAddress(text, address)) : [];
    const shared = notes.map((note) => ({ note, by: Math.min(box.y1, note.y1) - Math.max(box.y0, note.y0) })).filter(({ by }) => by > 0).sort((a, b) => b.by - a.by);
    const isClear = shared.length > 0 && (shared[1]?.by ?? 0) < ALIKE * shared[0]!.by;
    const note = named.length === 1 ? named[0] : isClear ? shared[0]!.note : undefined;
    if (!note) unsure.push(one);
    out.set(one, (note ?? notes.at(-1)!).id);
  }
  return { notes: out, unsure };
}

/** Tells which pictures went to the last note of their page, as nothing says which they are of. */
export function notePictureItems({ print, match }: Pick<IdmlBook, "print" | "match">, unsure: NotePicture[]): ReportItem[] {
  if (!unsure.length) return [];
  return [{
    level: "yellow", code: "note-picture-unsure", message: `有 ${unsure.length} 張圖在註釋旁邊，未能確定屬哪一條，已放在該頁最後一條註釋之後，請核對`,
    pages: pagesOf(unsure.flatMap(({ page }) => print[page + match.offset]?.number ?? [])),
  }];
}
