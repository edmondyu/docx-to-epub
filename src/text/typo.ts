import type { HouseTypoIssue, HouseTypoResult } from "../types.js";
import { stripTags } from "./html.js";

// House typography, applied to every built page:
// one U+0020 each side of a note marker, except beside punctuation, a line or block edge, or another marker,
// the ASCII apostrophe inside Latin words, as a CJK font draws U+2019 full-width,
// and U+2026 for U+22EF, which Kobo's Chinese font lacks.
// The ellipsis pass runs after pangu, so the swapped characters gain no trailing space.

const MARKER = /<sup\b[^>]*>(?:(?!<\/sup>)[^])*?noteref(?:(?!<\/sup>)[^])*?<\/sup>/g;
/** A tag that ends a line or a block: the marker has no neighbour on that side. */
const BOUNDARY =
  /^<\/?(p|div|br|li|ul|ol|h[1-6]|td|th|tr|table|body|section|aside|blockquote|figure|figcaption|dt|dd|dl|hr|nav|header|footer)\b/i;
const SPACES = " \t\n\r\u00a0\u3000\u2009\u200a\u2002\u2003";
const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": "\"",
  "&apos;": "'",
  "&nbsp;": "\u00a0",
};
const PUNCTUATION = /\p{P}/u;
const SYMBOL_PUNCTUATION = "～~·•※*＊/／|｜§¶";

const isPunct = (c: string): boolean => PUNCTUATION.test(c) || SYMBOL_PUNCTUATION.includes(c);

interface Neighbour {
  kind: "char" | "space" | "edge" | "marker";
  c: string;
  index: number;
}

type Span = [start: number, end: number];

const textNeighbour = (c: string, index: number): Neighbour => ({
  kind: SPACES.includes(c) ? "space" : "char",
  c,
  index,
});

/** The first thing met from `pos` in direction `step`, skipping inline tags. */
function neighbour(html: string, pos: number, step: 1 | -1, markers: Span[]): Neighbour {
  const inMarker = (at: number): boolean => markers.some(([a, b]) => a <= at && at < b);
  let i = pos;
  while (i >= 0 && i < html.length) {
    const c = html[i]!;
    if (c === (step < 0 ? ">" : "<")) {
      const other = step < 0 ? html.lastIndexOf("<", i) : html.indexOf(">", i);
      if (other < 0) return { kind: "edge", c: "", index: i };
      const start = Math.min(i, other);
      if (inMarker(start)) return { kind: "marker", c: "", index: start };
      if (BOUNDARY.test(html.slice(start, Math.max(i, other) + 1))) return { kind: "edge", c: "", index: start };
      i = other + step;
      continue;
    }
    if (c === ";" && step < 0) {
      const start = html.lastIndexOf("&", i);
      const entity = start >= 0 && i - start <= 8 ? html.slice(start, i + 1) : "";
      if (/^&#?\w+;$/.test(entity)) return textNeighbour(ENTITIES[entity] ?? "&", start);
    }
    if (c === "&" && step > 0) {
      const entity = /^&#?\w+;/.exec(html.slice(i, i + 10))?.[0];
      if (entity) return textNeighbour(ENTITIES[entity] ?? "&", i);
    }
    // A character outside the BMP is read whole, from either of its halves.
    const at = step < 0 && /[\udc00-\udfff]/.test(c) ? i - 1 : i;
    return textNeighbour(String.fromCodePoint(html.codePointAt(at)!), i);
  }
  return { kind: "edge", c: "", index: i };
}

/** The neighbour on the far side of a run of plain spaces. */
function beyondSpace(html: string, index: number, step: 1 | -1, markers: Span[]): Neighbour {
  let i = index;
  while (i >= 0 && i < html.length && (html[i] === " " || html[i] === "\t")) i += step;
  return neighbour(html, i, step, markers);
}

interface Edit {
  pos: number;
  remove: number;
  insert: string;
}

const markerSpans = (html: string): Span[] =>
  Array.from(html.matchAll(MARKER), (m): Span => [m.index, m.index + m[0].length]);

/** What one marker needs changed on its two sides. */
function markerEdits(html: string, [a, b]: Span, markers: Span[]): Edit[] {
  const edits: Edit[] = [];
  for (const step of [-1, 1] as const) {
    const near = neighbour(html, step < 0 ? a - 1 : b, step, markers);
    if (near.kind === "char") {
      if (!isPunct(near.c)) edits.push({ pos: step < 0 ? a : b, remove: 0, insert: " " });
    } else if (near.kind === "space" && near.c === " ") {
      const far = beyondSpace(html, near.index, step, markers);
      if (far.kind !== "marker" && !(far.kind === "char" && isPunct(far.c))) continue;
      // Delete the run of plain spaces next to the marker.
      let start = near.index;
      let end = near.index;
      if (step < 0) while (html[start - 1] === " ") start -= 1;
      else while (html[end + 1] === " ") end += 1;
      edits.push({ pos: start, remove: end - start + 1, insert: "" });
    }
  }
  return edits;
}

function fixNoterefSpacing(html: string): { html: string; added: number; removed: number } {
  const markers = markerSpans(html);
  // Keyed by position, as two adjacent markers propose the same edit between them.
  const edits = new Map<number, Edit>();
  for (const marker of markers) {
    for (const edit of markerEdits(html, marker, markers)) edits.set(edit.pos, edit);
  }
  // The edits never overlap, so the page is rebuilt from the stretches between them.
  let out = "";
  let at = 0;
  let added = 0;
  let removed = 0;
  for (const { pos, remove, insert } of [...edits.values()].sort((x, y) => x.pos - y.pos)) {
    out += html.slice(at, pos) + insert;
    at = pos + remove;
    if (insert) added += 1;
    else removed += 1;
  }
  return { html: out + html.slice(at), added, removed };
}

const LATIN = "A-Za-z\u00c0-\u024f";
const INTRA_WORD = new RegExp(`(?<=[${LATIN}])[‘’](?=[${LATIN}])`, "g");
const WORD_INITIAL = new RegExp(`(?<![${LATIN}‘’'])’(?=[${LATIN}])`, "g");
const POSSESSIVE = new RegExp(`(?<=[${LATIN}][sS])’(?![${LATIN}])`, "g");
const OPENING_QUOTE = new RegExp(`(?<![${LATIN}])‘(?=[${LATIN}])`, "g");
const ANY_OPENING_QUOTE = new RegExp(`(?<![${LATIN}])‘`, "g");
const CLOSING_QUOTE = new RegExp(`’(?![${LATIN}])`, "g");

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Every replacement is one character for one, so the text keeps its length. */
export function fixText(text: string): { text: string; count: number; review: string[] } {
  let fixes = 0;
  const apostrophe = (): string => {
    fixes += 1;
    return "'";
  };
  const inside = text.replace(INTRA_WORD, apostrophe).replace(WORD_INITIAL, apostrophe);
  // The quotes before each possessive, counted as the scan moves on rather than from the start each time.
  const positions = (pattern: RegExp): number[] => Array.from(inside.matchAll(pattern), (m) => m.index);
  const [openings, closings] = [positions(ANY_OPENING_QUOTE), positions(CLOSING_QUOTE)];
  let [opened, closed] = [0, 0];
  const out = inside.replace(POSSESSIVE, (quote: string, at: number) => {
    while (opened < openings.length && openings[opened]! < at) opened += 1;
    while (closed < closings.length && closings[closed]! < at) closed += 1;
    // An s’ that closes an English ‘…’ quotation stays.
    return opened > closed ? quote : apostrophe();
  });
  const review: string[] = [];
  // A ‘ before a letter cannot be told from an opening quote, so it is only reported.
  for (const { index } of out.matchAll(OPENING_QUOTE)) {
    const rest = out.slice(index + 1, index + 81).split("\n")[0]!;
    if (!rest.includes("’")) review.push(out.slice(Math.max(0, index - 12), index + 17));
  }
  return { text: out, count: fixes, review };
}

/**
 * The page as tags and text, and one stream of its text in which inline tags are transparent
 * and block tags are a newline, as InDesign exports put a lone ’ in its own span.
 */
function textStream(html: string): { parts: string[]; stream: string; spans: Map<number, Span> } {
  const parts = html.split(/(<[^>]+>)/);
  const spans = new Map<number, Span>();
  let stream = "";
  parts.forEach((part, i) => {
    if (i % 2 === 0) {
      spans.set(i, [stream.length, stream.length + part.length]);
      stream += part;
    } else if (BOUNDARY.test(part)) {
      stream += "\n";
    }
  });
  return { parts, stream, spans };
}

/** Rewrites text only, never attributes. */
function fixApostrophes(html: string): { html: string; count: number; review: string[] } {
  const { parts, stream, spans } = textStream(html);
  const fixed = fixText(stream);
  for (const [i, [a, b]] of spans) parts[i] = fixed.text.slice(a, b);
  return { html: parts.join(""), count: fixed.count, review: fixed.review };
}

const MIDLINE_ELLIPSIS = /\u22ef/g;

/** The ellipsis rule alone, for files that are not body pages, such as nav, NCX and OPF. */
export const fixEllipsis = (text: string): string => text.replace(MIDLINE_ELLIPSIS, "\u2026");

export function applyHouseTypo(xhtml: string): HouseTypoResult {
  const spaced = fixNoterefSpacing(xhtml);
  const apostrophes = fixApostrophes(spaced.html);
  return {
    xhtml: fixEllipsis(apostrophes.html),
    changes: {
      noteSpaces: spaced.added + spaced.removed,
      apostrophes: apostrophes.count,
      ellipses: count(apostrophes.html, MIDLINE_ELLIPSIS),
    },
    review: apostrophes.review,
  };
}

/** The violations left in a page, which is not modified. */
export function auditHouseTypo(xhtml: string): HouseTypoIssue[] {
  const found: HouseTypoIssue[] = [];
  const markers = markerSpans(xhtml);
  // Unlike the Python, the whole page is read, as a window can cut the neighbouring marker in two.
  for (const span of markers) {
    if (!markerEdits(xhtml, span, markers).length) continue;
    const [a, b] = span;
    const before = stripTags(xhtml.slice(Math.max(0, a - 60), a)).slice(-8);
    const after = stripTags(xhtml.slice(b, b + 60)).slice(0, 8);
    found.push(["note-spacing", `${before}[${stripTags(xhtml.slice(a, b))}]${after}`]);
  }
  const { stream } = textStream(xhtml);
  const fixed = fixText(stream);
  if (fixed.count) {
    for (let i = 0; i < stream.length; i += 1) {
      if (stream[i] === fixed.text[i]) continue;
      found.push(["curly-apostrophe", stream.slice(Math.max(0, i - 10), i + 10).replace(/\n/g, " ")]);
    }
  }
  for (const run of xhtml.matchAll(/\u22ef+/g)) {
    const context = xhtml.slice(Math.max(0, run.index - 10), run.index + run[0].length + 10);
    found.push(["midline-ellipsis", stripTags(context).replace(/\n/g, " ")]);
  }
  for (const snippet of fixed.review) found.push(["check-opening-quote", snippet]);
  return found;
}
