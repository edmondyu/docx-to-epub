import type { ConservationOptions, ConservationResult, ContentsPage } from "../types.js";
import { docxBlocks, epubBlocks, norm, normalOf, type Block } from "./blocks.js";
import { charLedger, compare } from "./compare.js";
import { withoutTitleMarks } from "../text/title-marks.js";

const DEFAULT_MIN_RUN = 8;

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
  const src = [...withoutPages(source.body, opts.droppedPages ?? []), ...source.notes];
  const out = [...book.body, ...book.notes];
  restoreTitleMarks(out, opts.strippedTitles ?? []);
  const ledger = charLedger(src, out);
  const findings = compare(src, out, opts.minRun ?? DEFAULT_MIN_RUN);
  // Unlike the Python, whose verdict is the ledger alone, a scrambled run fails too; a move does not.
  const ok = !ledger.deleted && !ledger.added && findings.every((f) => f.kind === "text-moved");
  return { ok, ledger, findings };
}

/** The blocks without the pages left out, each only where its lines stand together, so that any others lost still show. */
function withoutPages(blocks: Block[], pages: ContentsPage[]): Block[] {
  return pages.reduce((left, { lines }) => {
    const page = lines.map(normalOf).filter(Boolean);
    const at = left.findIndex((_, i) => page.every((line, j) => left[i + j]?.n === line));
    return at < 0 || !page.length ? left : [...left.slice(0, at), ...left.slice(at + page.length)];
  }, blocks);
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
