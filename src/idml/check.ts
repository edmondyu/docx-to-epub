import JSZip from "jszip";
import { charLedger } from "../conservation/compare.js";
import { epubBlocks, norm as normOf, normalOf as normalOfBlock, type Block } from "../conservation/blocks.js";
import { stripTags, unescapeHtml } from "../text/html.js";
import { circledNumber } from "../text/note-marks.js";
import type { ReportItem } from "../types.js";
import { AUTO } from "./inline.js";
import { ARROWS } from "./order.js";
import { runsDown } from "./package.js";
import { GLYPH, signWithoutCode, UNCODED, withSigns } from "./signs.js";
import { IdmlStyles, wholeOf } from "./styles.js";
import type { LeftOut, TypedNote } from "./types.js";
import { parseChineseNumber } from "../rules/chapter-numbers.js";
import { UNSEEN } from "./unseen.js";

// Reads the IDML by its tags alone, never through the reader the build uses,
// so that a mistake there cannot hide itself. Layers and frames are not known here:
// all text of the file is counted, and what the build left out must be named by it, word for word.

/** A minus sign is as the low line that some type for the charge of an ion, which the build writes as one. */
const folded = (text: string): string => text.replaceAll("\u2212", "_");
const norm = (text: string): string => folded(normOf(text));
const normalOf = (text: string): string => folded(normalOfBlock(text));

interface NoteUse {
  /** The letters before the reference in its paragraph. */
  before: string;
  text: string;
}

interface Source {
  blocks: string[];
  /** The first block of each note, by its position. */
  heads: Set<number>;
  notes: NoteUse[];
}

const TOKEN = /<!--.*?-->|<\?[^>]*\?>|<!\[CDATA\[(.*?)\]\]>|<(\/?)([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>|([^<]+)/gs;
const BEFORE = 8;

const attribute = (attributes: string, name: string): string => unescapeXml(new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? "");
const unescapeXml = (text: string): string =>
  // Both kinds at once, as what one gives may look like the other.
  text.replace(/&(?:#(x[\da-f]+|\d+)|\w+);/gi, (entity, code?: string) => (code ? String.fromCodePoint(/^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code)) : unescapeHtml(entity)));
const isIgnored = (name: string, attributes: string): boolean => name === "Note" || (name === "Change" && attribute(attributes, "ChangeType") === "DeletedText");

// The comparison takes [tip] and the like for marks of a Word manuscript, which here are words of the book.
const BRACKET = "\ue000";
// A dash may be written as two signs where the file has one, whichever sign it is of.
const kept = (text: string): string => text.replace(/[[［]/g, BRACKET).replace(/[─―\u2e3a]/g, "—");
const shown = (text: string): string => text.replaceAll(BRACKET, "[");

/** The numbers and signs that print has and the file does not. */
const DRAWN = new RegExp(`<span class="${AUTO}">[^<]*</span>`, "g");

/** The words of a paragraph with the sign © where a letter without a code can only be that; the build tells of the others. */
const named = (text: string): string => text.replaceAll(UNCODED, (_, at: number) => signWithoutCode(text.slice(0, at), text.slice(at + 1)) ?? "");

/** The EPUB without its pictures, its brackets kept from the comparison. */
async function readable(epub: Uint8Array): Promise<Uint8Array> {
  const out = new JSZip();
  for (const [path, file] of Object.entries((await JSZip.loadAsync(epub)).files)) {
    if (file.dir || /\/Images\//.test(path)) continue;
    const text = await file.async("string");
    out.file(path, /\/chapter_\d+\.xhtml$/.test(path) ? kept(text.replace(DRAWN, "")) : text);
  }
  return out.generateAsync({ type: "uint8array" });
}

async function readSource(idml: Uint8Array): Promise<Source> {
  const zip = await JSZip.loadAsync(idml);
  const blocks: string[] = [];
  const heads = new Set<number>();
  const bodies = new Map<string, string>();
  const refs: { id: string; before: string }[] = [];
  const styles = new IdmlStyles(await zip.file("Resources/Styles.xml")!.async("string"));
  for (const [path, file] of Object.entries(zip.files)) {
    if (!path.startsWith("Stories/") || file.dir) continue;
    const xml = await file.async("string");
    const isVertical = runsDown(xml);
    /** The ranges open, of paragraphs and of characters, each with what it sets itself. */
    const ranges: { isParagraph: boolean; own: Map<string, string> }[] = [];
    // The file has a sign by its code in its own font, as ² for ◈ of Wingdings 2.
    const said = (raw: string): string => {
      const text = raw.replace(UNSEEN, "");
      const paragraph = [...ranges].reverse().find(({ isParagraph }) => isParagraph)?.own ?? new Map<string, string>();
      const last = ranges.at(-1);
      const own = last && !last.isParagraph ? last.own : new Map<string, string>();
      const under = new Map([...styles.of(paragraph.get("AppliedParagraphStyle") ?? ""), ...paragraph]);
      const whole = wholeOf(under, styles.of(own.get("AppliedCharacterStyle") ?? ""), own);
      return kept(withSigns(text, whole, isVertical).text);
    };
    let isFont = false;
    let text = "";
    let isContent = false;
    let ignored = 0;
    const noteId = (attributes: string): string => attribute(attributes, "Self") || `${path}-${refs.length}`;
    /** The notes and cells open, each with the paragraph it stands in. */
    const open: { name: string; id: string; text: string; from: number }[] = [];
    const end = (): void => {
      if (norm(text)) blocks.push(named(text));
      text = "";
    };
    let endnote: { id: string; from: number } | null = null;
    for (const [token, cdata, close, name = "", attributes = "", isEmpty, words] of xml.matchAll(TOKEN)) {
      if (ignored) {
        if (name && !isEmpty) ignored += close ? -1 : 1;
        continue;
      }
      if (words !== undefined || cdata !== undefined) {
        const own = cdata ?? unescapeXml(words!);
        if (isContent) own.split("\u2029").forEach((line, i) => {
          if (i) end();
          text += said(line);
        });
        else if (isFont) ranges.at(-1)?.own.set("AppliedFont", own.trim());
        continue;
      }
      if (isContent && token.toLowerCase() === `<?ace ${GLYPH}?>`) text += UNCODED;
      if (!close && isIgnored(name, attributes)) {
        if (!isEmpty) ignored = 1;
        continue;
      }
      if (name === "ParagraphStyleRange" || name === "CharacterStyleRange") {
        if (close) ranges.pop();
        else if (!isEmpty) ranges.push({ isParagraph: name === "ParagraphStyleRange", own: new Map([...attributes.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, key, value]) => [key!, unescapeXml(value!)])) });
      }
      if (name === "AppliedFont") isFont = !close && !isEmpty;
      else if (name === "Content") isContent = !close && !isEmpty;
      else if (name === "Br") end();
      else if (name === "TextVariableInstance" && !close) text += said(attribute(attributes, "ResultText"));
      else if (name === "Endnote" && !close) refs.push({ id: attribute(attributes, "Self"), before: text });
      else if (name === "ParagraphStyleRange" && close) end();
      else if (name === "EndnoteRange") {
        end();
        if (!close) {
          endnote = { id: attribute(attributes, "SourceEndnote"), from: blocks.length };
          heads.add(blocks.length);
        }
        else if (endnote) bodies.set(endnote.id, (bodies.get(endnote.id) ?? "") + blocks.slice(endnote.from).join(""));
      } else if ((name === "Footnote" || name === "Table") && !isEmpty) {
        if (!close) {
          const id = noteId(attributes);
          if (name === "Footnote") {
            refs.push({ id, before: text });
            heads.add(blocks.length);
            // A table parts the text around it.
          } else end();
          open.push({ name, id, text, from: blocks.length });
          text = "";
        } else {
          end();
          const around = open.pop()!;
          if (name === "Footnote") bodies.set(around.id, blocks.slice(around.from).join(""));
          text = around.text;
        }
      }
    }
    end();
  }
  return { blocks, heads, notes: refs.map(({ id, before }) => ({ before: norm(named(before)), text: norm(bodies.get(id) ?? "") })) };
}

/** Each reference to a note in the EPUB with the words before it, and the note it leads to. */
async function readNotes(epub: Uint8Array): Promise<NoteUse[]> {
  const zip = await JSZip.loadAsync(epub);
  const plain = (html: string): string => norm(unescapeHtml(stripTags(html.replace(/<sup><small><a epub:type="noteref".*?<\/a><\/small><\/sup>/gs, "").replace(/<rt>.*?<\/rt>/gs, ""))));
  const bodies = new Map<string, string>();
  const refs: { n: string; before: string }[] = [];
  for (const [path, file] of Object.entries(zip.files)) {
    if (!/\/chapter_\d+\.xhtml$/.test(path)) continue;
    const html = await file.async("string");
    for (const [, n, body] of html.matchAll(/<div class="footnote"[^>]* id="note_(\d+)">(.*?)<\/div>/gs)) bodies.set(n!, plain(body!.replace(/<a href="#back_note_[^>]*>\d+<\/a>/, "")));
    for (const found of html.matchAll(/<sup><small><a epub:type="noteref"[^>]*href="[^"]*#note_(\d+)"/g)) {
      const start = Math.max(...["<p", "<h1", "<h2", "<h3"].map((tag) => html.lastIndexOf(tag, found.index)));
      refs.push({ n: found[1]!, before: plain(html.slice(start, found.index)) });
    }
  }
  return refs.map(({ n, before }) => ({ before, text: bodies.get(n) ?? "" }));
}

const asBlock = (text: string): Block => ({ where: "", tag: "", text, n: normalOf(text) });
const WAYS = 500;

/** A paragraph less the words hidden within it, in every way they may have stood there. */
function without(text: string, hidden: string[]): string[] {
  const own = hidden.filter((piece) => piece && text.includes(piece));
  let ways = new Set([text]);
  for (const piece of own) {
    const next = new Set(ways);
    for (const way of ways) for (let at = way.indexOf(piece); at >= 0 && next.size < WAYS; at = way.indexOf(piece, at + 1)) next.add(way.slice(0, at) + way.slice(at + piece.length));
    ways = next;
  }
  // However many ways there are, the one without any of them is among them.
  ways.add(own.reduce((rest, piece) => rest.replace(piece, ""), text));
  ways.delete(text);
  return [...ways];
}

/** The one number in a mark or before a note, however it is written, as 1, １, ¹, ① or 註一. */
function numberIn(text: string): number | null {
  const circled = circledNumber(text.trim());
  if (circled !== null) return circled;
  const found = text.normalize("NFKC").match(/\d+|[一二三四五六七八九十百]+/g) ?? [];
  return found.length === 1 ? parseChineseNumber(found[0]!) : null;
}

/**
 * What the book must have where the build made notes of what is typed in the text, worked out from the file's own words: how each
 * paragraph reads without its marks and numbers, up to each mark too, and where each note goes. What is not in the file, or has other than one number, is `false`.
 */
function readTyped(typed: TypedNote[], blocks: string[], hidden: string[]): { changed: [from: string, to: string][]; heads: [from: string, to: string][]; uses: NoteUse[]; false: NoteUse[] } {
  const own = typed.map((one) => ({ ...one, paragraph: kept(one.paragraph), before: kept(one.before), mark: kept(one.mark), body: one.body.map(kept) }));
  const plain = blocks.map(normalOf).flatMap((text) => [text, ...without(text, hidden)]).join("\n");
  const isInFile = (text: string): boolean => plain.includes(normalOf(text));
  const out: ReturnType<typeof readTyped> = { changed: [], heads: [], uses: [], false: [] };
  const cuts = new Map<string, { from: number; to: number }[]>();
  for (const { paragraph, before, mark, body: [first = "", ...rest], number, isNumberApart, drawn, drawnMark } of own) {
    const n = drawnMark ?? numberIn(mark);
    const isTrue = [paragraph, first, ...rest, ...(isNumberApart ? [number] : [])].every(isInFile) && paragraph.startsWith(before + mark) && (isNumberApart || first.startsWith(number)) && n !== null && n === (drawn ?? numberIn(number));
    const text = [isNumberApart ? first : first.slice(number.length), ...rest];
    if (!isTrue) {
      out.false.push({ before: norm(before), text: norm(text.join("")) });
      continue;
    }
    // The book may have the same paragraph twice.
    const at = cuts.get(paragraph) ?? [];
    if (!at.some(({ from }) => from === before.length)) cuts.set(paragraph, [...at, { from: before.length, to: before.length + mark.length }]);
    if (!isNumberApart) out.changed.push([normalOf(first), normalOf(text[0]!)]);
  }
  const cut = (text: string, at: { from: number; to: number }[]): string => [...at].sort((a, b) => b.from - a.from).reduce((left, { from, to }) => left.slice(0, from) + left.slice(to), text);
  for (const [paragraph, at] of cuts) {
    out.changed.push([normalOf(paragraph), normalOf(cut(paragraph, at))]);
    for (const { to } of at) out.heads.push([norm(paragraph.slice(0, to)), norm(cut(paragraph.slice(0, to), at.filter((one) => one.to <= to)))]);
  }
  // The longest first, which has the others in it.
  out.heads.sort((a, b) => b[0].length - a[0].length);
  for (const { paragraph, before, body: [first = "", ...rest], number, isNumberApart } of own) {
    const at = cuts.get(paragraph)?.filter(({ to }) => to <= before.length);
    if (at) out.uses.push({ before: norm(cut(before, at)), text: norm([isNumberApart ? first : first.slice(number.length), ...rest].join("")) });
  }
  return out;
}

const EXCERPT = 40;
const LISTED = 20;

/** Proves that the EPUB has all the text of the IDML but what is named in `leftOut`, nothing more, and each note where it belongs. `lines` are those of paragraphs whose lines the build set apart, which may each stand elsewhere, and `added` the titles that only print has. */
export async function checkIdml(idml: Uint8Array, built: Uint8Array, omitted: LeftOut[], typedNotes: TypedNote[] = [], lines: string[] = [], added: string[] = []): Promise<{ notes: number; report: ReportItem[] }> {
  const epub = await readable(built);
  const leftOut = omitted.map((one) => ({ ...one, text: kept(one.text) }));
  const [source, book, uses] = await Promise.all([readSource(idml), epubBlocks(epub), readNotes(epub)]);
  const written = [...book.body, ...book.notes].map((one) => ({ ...one, n: folded(one.n) }));
  // A run of marks beside a title is not the scene break it would be by itself.
  const out = leftOut.map(({ reason, text }) => (reason === "title-ornament" ? { ...asBlock(text), n: norm(text) } : asBlock(text)));
  const ledger = charLedger([...source.blocks, ...added].map(asBlock), [...written, ...out]);
  const report: ReportItem[] = [];

  const all = [...written, ...out].map(({ n }) => n).join("");
  const isThere = (n: string): boolean => all.includes(n);
  // A number typed at the head of a note is named on its own.
  const typed = new Set(leftOut.filter(({ reason }) => reason === "note-number").map(({ text }) => normalOf(text)));
  const isNoteThere = (n: string): boolean => [...typed].some((number) => n.startsWith(number) && isThere(n.slice(number.length)));
  const hidden = leftOut.filter(({ reason }) => reason === "hidden" || reason === "unpainted" || reason === "title-ornament" || reason === "no-glyph").map(({ text }) => norm(text));
  const typedIn = typedNotes.length ? readTyped(typedNotes, source.blocks, hidden) : { changed: [], heads: [], uses: [], false: [] };
  const apart = new Set(lines.map((text) => normalOf(kept(text))));
  const lost = source.blocks.filter((text, at) => {
    const plain = normalOf(text);
    // Nearly all are there as they stand, and the other ways take long to tell.
    if (isThere(plain)) return false;
    // The arrows of a line may stand between the steps they lead to.
    if (ARROWS.test(plain) && [...plain.replace(/\s/g, "")].every(isThere)) return false;
    const waysOf = (n: string): string[] => [n, ...without(n, hidden)].flatMap((way) => [way, ...typedIn.changed.flatMap(([from, to]) => (way.includes(from) ? [way.replace(from, () => to)] : []))]);
    const own = text.split("\u2028").map(normalOf).filter(Boolean);
    if (own.length > 1 && own.every((line) => waysOf(line).some((way) => apart.has(way) && isThere(way)))) return false;
    const ways = waysOf(plain);
    return !ways.some(isThere) && !(source.heads.has(at) && ways.some(isNoteThere));
  });
  if (ledger.deleted || ledger.added || lost.length) {
    report.push({
      level: "red", code: "conservation-failed", message: "EPUB 與 INDD 的文字不一致，請檢查",
      detail: [`刪 ${ledger.deleted} 字，增 ${ledger.added} 字`, ...lost.slice(0, LISTED).map((text) => `「${shown(text.trim().slice(0, EXCERPT))}」`)].join("\n"),
    });
  }
  const left = [...uses];
  const hiddenText = hidden.join("");
  const wrong = [...source.notes, ...typedIn.uses].filter(({ before, text }) => {
    // A number typed at the head of a note is left out.
    const head = typedIn.heads.find(([from]) => before.startsWith(from));
    const near = [before, ...(head ? [head[1] + before.slice(head[0].length)] : [])].flatMap((way) => [way, ...without(way, hidden)]).map((way) => way.slice(-BEFORE));
    const bodies = [text, ...without(text, hidden)];
    const at = left.findIndex((use) => near.some((way) => use.before.endsWith(way)) && bodies.some((body) => body.endsWith(use.text) && /^\p{N}*\p{P}*\p{S}*$/u.test(body.slice(0, body.length - use.text.length))));
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  // A story that is left out takes its notes along, and so do hidden words.
  const outside = leftOut.map(({ text }) => norm(text)).join("");
  const real = [...typedIn.false, ...wrong].filter(({ before, text }) => !(outside.includes(before.slice(-BEFORE)) && outside.includes(text)) && !(text && hiddenText.includes(text)));
  if (real.length || left.length) {
    report.push({
      level: "red", code: "note-mismatch", message: `有 ${real.length + left.length} 個註號與註釋內容對不上，請檢查`,
      detail: [...real, ...left].slice(0, LISTED).map(({ before, text }) => `「${shown(before.slice(-BEFORE))}」→「${shown(text.slice(0, EXCERPT))}」`).join("\n"),
    });
  }
  return { notes: uses.length, report };
}
