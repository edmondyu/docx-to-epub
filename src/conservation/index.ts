import type { ConservationOptions, ConservationResult } from "../types.js";
import { docxBlocks, epubBlocks } from "./blocks.js";
import { charLedger, compare } from "./compare.js";

const DEFAULT_MIN_RUN = 8;

/**
 * Proves the EPUB adds no text the docx did not give and deletes none it did,
 * as `source_conservation.py` does for a .docx source.
 * The character ledger is the verdict; the findings only say where to look.
 */
export async function checkConservation(
  docx: Uint8Array,
  epub: Uint8Array,
  opts: ConservationOptions = {},
): Promise<ConservationResult> {
  const [source, book] = await Promise.all([docxBlocks(docx), epubBlocks(epub)]);
  // Notes follow the body on both sides, so each stream lines up with its own kind.
  const src = [...source.body, ...source.notes];
  const out = [...book.body, ...book.notes];
  const ledger = charLedger(src, out);
  const findings = compare(src, out, opts.minRun ?? DEFAULT_MIN_RUN);
  const ok = !ledger.deleted && !ledger.added && !findings.some((f) => f.kind === "count-mismatch");
  return { ok, ledger, findings };
}
