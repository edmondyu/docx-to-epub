import type { ConservationFinding, ConservationOptions, ConservationResult, LinesLeftOut, TableShown, TypedNotes } from "../types.js";
import { docxBlocks, epubBlocks, norm, normalOf, type Block, type BookBlocks, type SourceBlocks } from "./blocks.js";
import { charLedger, compare } from "./compare.js";
import { parseChineseNumber } from "../rules/chapter-numbers.js";
import { LABEL, LABEL_MAX, PICTURE_CELL } from "../tables/word.js";
import { withoutTitleMarks } from "../text/title-marks.js";

const DEFAULT_MIN_RUN = 8;
const WHERE_MAX_CHARS = 20;
const PICTURE = norm(PICTURE_CELL);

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
  const src = [...withoutTables(moved.body, source, book, opts.tables ?? []), ...source.notes, ...moved.notes];
  const out = [...book.body, ...book.notes];
  restoreTitleMarks(out, opts.strippedTitles ?? []);
  // Words the author let go take nothing else with them, whatever the builder took the line for.
  const chosen = [
    ...(opts.droppedPages ?? []).flatMap(({ paragraphs }) => paragraphs ?? []),
    ...(opts.movedNotes ?? []).flatMap(({ paragraph, notes }) => [paragraph, ...notes.flatMap((note) => note.paragraphs)]),
  ];
  const lost = [
    ...gone.filter(({ holdsMore }) => holdsMore).map(({ text }) => text),
    ...[...new Set(chosen)].flatMap((paragraph) => source.objects.get(paragraph) ?? []),
  ].map((text): ConservationFinding => ({ kind: "object-deleted", text: normalOf(text), where: Array.from(text).slice(0, WHERE_MAX_CHARS).join("") }));
  const judge = (blocks: Block[]): Omit<ConservationResult, "besidesTables"> => {
    const ledger = charLedger(blocks, out);
    const findings = [...lost, ...compare(blocks, out, opts.minRun ?? DEFAULT_MIN_RUN)];
    // Unlike the Python, whose verdict is the ledger alone, a scrambled run fails too; a move does not.
    return { ok: !ledger.deleted && !ledger.added && findings.every((f) => f.kind === "text-moved"), ledger, findings };
  };
  const whole = judge(src);
  const missing = new Set((opts.missingTables ?? []).flat());
  if (whole.ok || !missing.size) return whole;
  // A note that other text refers to as well is in the EPUB all the same.
  const isMissing = ({ paragraph, referredBy }: Block): boolean =>
    referredBy ? referredBy.every((one) => missing.has(one)) : paragraph !== undefined && missing.has(paragraph);
  return { ...whole, besidesTables: judge(src.filter((block) => !isMissing(block))) };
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

/**
 * Whether a text says all the paragraphs, in order and with nothing between
 * but the bars between cells, one number or bullet before each paragraph that Word numbers,
 * and a word for each of the cells that hold `pictures` alone, no more and no fewer.
 */
function saysAll(said: string, paragraphs: number[], textOf: (paragraph: number) => string, numbered: Set<number>, pictures = 0): boolean {
  let at = 0;
  let numbers = 0;
  let pictureCells = pictures;
  const isFilled = (to: number): boolean => {
    let between = said.slice(at, to);
    while ((between = between.replace(/^\|+/, ""))) {
      if (pictureCells && between.startsWith(PICTURE)) {
        pictureCells -= 1;
        between = between.slice(PICTURE.length);
        continue;
      }
      if (!numbers || !LABEL.test(between)) return false;
      numbers -= 1;
      between = between.slice(LABEL.exec(between)![0].length);
    }
    return true;
  };
  for (const paragraph of paragraphs) {
    if (numbered.has(paragraph)) numbers += 1;
    const text = textOf(paragraph);
    if (!text) continue;
    // The text may begin as its number does, as in 1. 1990.
    let found = said.indexOf(text, at);
    const [before, picturesBefore] = [numbers, pictureCells];
    while (found >= 0 && !isFilled(found)) {
      [numbers, pictureCells] = [before, picturesBefore];
      found = found - at < LABEL_MAX * before + (PICTURE.length + 1) * picturesBefore + 1 ? said.indexOf(text, found + 1) : -1;
    }
    if (found < 0) return false;
    at = found + text.length;
    numbers = 0;
  }
  return isFilled(said.length) && !pictureCells;
}

/** The alt texts of a table's pictures as one, less the lines that repeat the first picture's; null where they do not. */
function altsJoined(alts: string[], repeatedLines: number[]): string | null {
  const [first = []] = alts.map((alt) => alt.split("\n"));
  const own = alts.map((alt, i) => {
    const lines = alt.split("\n");
    const repeated = i ? (repeatedLines[i] ?? 0) : 0;
    return lines.slice(0, repeated).every((line, j) => line === first[j]) ? lines.slice(repeated).join("\n") : null;
  });
  return own.includes(null) ? null : own.join("\n");
}

/**
 * The source less the words of tables that the EPUB has elsewhere: in the alt texts of a table's pictures,
 * or among the names of columns said again. A table that fails this keeps its words, so that they show as lost.
 */
function withoutTables(blocks: Block[], { numbered }: SourceBlocks, book: BookBlocks, tables: TableShown[]): Block[] {
  const gone = new Set<number>();
  const byParagraph = new Map(blocks.map((block) => [block.paragraph, block]));
  const textOf = (paragraph: number): string => norm(byParagraph.get(paragraph)?.text ?? "");
  for (const { number, paragraphs, shownAs, names, repeatedLines, pictureCells } of tables) {
    if (shownAs === "rows") {
      const said = [...(book.names.get(String(number)) ?? [])];
      for (const name of names) if (said.some((one) => saysAll(one, name, textOf, numbered))) for (const paragraph of name) gone.add(paragraph);
      continue;
    }
    const alt = altsJoined(book.alts.get(String(number)) ?? [], repeatedLines);
    if (alt !== null && saysAll(norm(alt), paragraphs, textOf, numbered, pictureCells)) for (const paragraph of paragraphs) gone.add(paragraph);
  }
  return blocks.filter(({ paragraph }) => paragraph === undefined || !gone.has(paragraph));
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
