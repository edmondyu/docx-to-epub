import type { ConservationFinding, ConservationOptions, ConservationResult, LinesLeftOut, TypedNotes } from "../types.js";
import { docxBlocks, epubBlocks, norm, normalOf, type Block } from "./blocks.js";
import { charLedger, compare } from "./compare.js";
import { parseChineseNumber } from "../rules/chapter-numbers.js";
import { withoutTitleMarks } from "../text/title-marks.js";

const DEFAULT_MIN_RUN = 8;
const WHERE_MAX_CHARS = 20;

/**
 * Proves the EPUB adds no text the docx did not give and deletes none it did,
 * as `source_conservation.py` does for a .docx source.
 * The verdict is the character ledger and every finding but a move.
 */
export async function checkConservation(
  docx: Uint8Array,
  epub: Uint8Array,
  opts: ConservationOptions = {},
): Promise<ConservationResult> {
  const [source, book] = await Promise.all([docxBlocks(docx), epubBlocks(epub)]);
  // Notes follow the body on both sides, so each stream lines up with its own kind.
  const gone: Block[] = [];
  const moved = moveNotes(withoutPages(source.body, opts.droppedPages ?? [], gone), opts.movedNotes ?? []);
  const src = [...moved.body, ...source.notes, ...moved.notes];
  const out = [...book.body, ...book.notes];
  restoreTitleMarks(out, opts.strippedTitles ?? []);
  const ledger = charLedger(src, out);
  // Words the author let go take nothing else with them, whatever the builder took the line for.
  const chosen = [
    ...(opts.droppedPages ?? []).flatMap(({ paragraphs }) => paragraphs ?? []),
    ...(opts.movedNotes ?? []).flatMap(({ paragraph, notes }) => [paragraph, ...notes.flatMap((note) => note.paragraphs)]),
  ];
  const lost = [
    ...gone.filter(({ holdsMore }) => holdsMore).map(({ text }) => text),
    ...[...new Set(chosen)].flatMap((paragraph) => source.objects.get(paragraph) ?? []),
  ].map((text): ConservationFinding => ({ kind: "object-deleted", text: normalOf(text), where: Array.from(text).slice(0, WHERE_MAX_CHARS).join("") }));
  const findings = [...lost, ...compare(src, out, opts.minRun ?? DEFAULT_MIN_RUN)];
  // Unlike the Python, whose verdict is the ledger alone, a scrambled run fails too; a move does not.
  const ok = !ledger.deleted && !ledger.added && findings.every((f) => f.kind === "text-moved");
  return { ok, ledger, findings };
}

/**
 * The blocks without the pages left out, so that any others lost still show.
 * Each line goes only from the paragraph it was, as another may say the same,
 * or where the paragraphs are not given, only where the lines stand together, which then go to `gone`.
 */
function withoutPages(blocks: Block[], pages: LinesLeftOut[], gone: Block[]): Block[] {
  return pages.reduce((left, { lines, paragraphs }) => {
    if (paragraphs) {
      const own = new Map(paragraphs.map((paragraph, i) => [paragraph, normalOf(lines[i] ?? "")]));
      return left.filter(({ n, paragraph }) => paragraph === undefined || own.get(paragraph) !== n);
    }
    const page = lines.map(normalOf).filter(Boolean);
    const at = left.findIndex((_, i) => page.every((line, j) => left[i + j]?.n === line));
    if (at < 0 || !page.length) return left;
    gone.push(...left.slice(at, at + page.length));
    return [...left.slice(0, at), ...left.slice(at + page.length)];
  }, blocks);
}

/**
 * The source with typed notes among the notes and their marks out of the text, as the author chose.
 * Only a mark that stands where it was found and gives its note's own number goes, one for each note,
 * so that any other number lost still shows.
 */
function moveNotes(blocks: Block[], moves: TypedNotes[]): { body: Block[]; notes: Block[] } {
  let body = blocks;
  const notes: Block[] = [];
  for (const { paragraph, title, notes: typed, marks, texts } of moves) {
    const lines = [title, ...typed.flatMap((note) => note.lines)];
    const left = withoutPages(body, [{ lines, paragraphs: [paragraph, ...typed.flatMap((note) => note.paragraphs)] }], []);
    if (left.length === body.length || marks.length !== typed.length) continue;
    body = [...left];
    for (const { prefix, lines: own } of typed) {
      for (const [i, line] of own.entries()) {
        const text = i ? line : line.slice(prefix.length);
        notes.push({ where: "", tag: "note", text, n: normalOf(text) });
      }
    }
    for (const [paragraph, text] of Object.entries(texts)) {
      let bare = text;
      for (const { n, at, mark } of marks.filter((one) => one.paragraph === Number(paragraph)).sort((a, b) => b.at - a.at)) {
        const digits = /[0-9]+|[一二三四五六七八九十百]+/.exec(mark.normalize("NFKC"))?.[0] ?? "";
        if (bare.startsWith(mark, at) && parseChineseNumber(digits) === n) bare = bare.slice(0, at) + bare.slice(at + mark.length);
      }
      const at = body.findIndex((block) => block.n === normalOf(text));
      if (at >= 0) body[at] = { ...body[at]!, text: bare, n: normalOf(bare) };
    }
  }
  return { body: body.filter(({ n }) => n), notes };
}

/** Gives the headings their marks back, in the titles' order, so that any others lost still show. */
function restoreTitleMarks(blocks: Block[], titles: string[]): void {
  let next = 0;
  for (const block of blocks) {
    if (next < titles.length && /^h[1-6]$/.test(block.tag) && block.n === norm(withoutTitleMarks(titles[next]!))) {
      block.n = norm(titles[next]!);
      next += 1;
    }
  }
}
