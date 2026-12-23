import type { ConservationFinding } from "../types.js";
import type { Block } from "./blocks.js";

type Opcode = [tag: "replace" | "delete" | "insert" | "equal", i1: number, i2: number, j1: number, j2: number];
type Match = [i: number, j: number, size: number];

/** The first position in the ascending `list` whose value is at least `min`. */
function lowerBound(list: readonly number[], min: number): number {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid]! < min) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A port of Python's `difflib.SequenceMatcher` with no junk and `autojunk=False`. */
export class SequenceMatcher {
  private readonly b2j = new Map<string, number[]>();

  constructor(
    private readonly a: readonly string[],
    private readonly b: readonly string[],
  ) {
    b.forEach((element, j) => {
      const list = this.b2j.get(element);
      if (list) list.push(j);
      else this.b2j.set(element, [j]);
    });
  }

  private findLongestMatch(alo: number, ahi: number, blo: number, bhi: number): Match {
    const { a, b } = this;
    let [besti, bestj, bestsize] = [alo, blo, 0];
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i += 1) {
      const newj2len = new Map<number, number>();
      const js = this.b2j.get(a[i]!) ?? [];
      // The positions are ascending, so those below blo are skipped by search.
      for (let at = lowerBound(js, blo); at < js.length; at += 1) {
        const j = js[at]!;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) ?? 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) [besti, bestj, bestsize] = [i - k + 1, j - k + 1, k];
      }
      j2len = newj2len;
    }
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
      [besti, bestj, bestsize] = [besti - 1, bestj - 1, bestsize + 1];
    }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
      bestsize += 1;
    }
    return [besti, bestj, bestsize];
  }

  private matchingBlocks(): Match[] {
    const [la, lb] = [this.a.length, this.b.length];
    const queue: [number, number, number, number][] = [[0, la, 0, lb]];
    const blocks: Match[] = [];
    while (queue.length) {
      const [alo, ahi, blo, bhi] = queue.pop()!;
      const match = this.findLongestMatch(alo, ahi, blo, bhi);
      const [i, j, k] = match;
      if (!k) continue;
      blocks.push(match);
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
    blocks.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);

    // Adjacent matches are collapsed into one.
    const merged: Match[] = [];
    let [i1, j1, k1] = [0, 0, 0];
    for (const [i2, j2, k2] of blocks) {
      if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
      else {
        if (k1) merged.push([i1, j1, k1]);
        [i1, j1, k1] = [i2, j2, k2];
      }
    }
    if (k1) merged.push([i1, j1, k1]);
    merged.push([la, lb, 0]);
    return merged;
  }

  getOpcodes(): Opcode[] {
    let [i, j] = [0, 0];
    const answer: Opcode[] = [];
    for (const [ai, bj, size] of this.matchingBlocks()) {
      if (i < ai && j < bj) answer.push(["replace", i, ai, j, bj]);
      else if (i < ai) answer.push(["delete", i, ai, j, bj]);
      else if (j < bj) answer.push(["insert", i, ai, j, bj]);
      [i, j] = [ai + size, bj + size];
      if (size) answer.push(["equal", ai, i, bj, j]);
    }
    return answer;
  }
}

/** Adds up how often each character occurs. */
function tally(blocks: Block[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const b of blocks) for (const c of b.n) counts.set(c, (counts.get(c) ?? 0) + 1);
  return counts;
}

/** How many characters `a` holds more of than `b`. */
const surplus = (a: Map<string, number>, b: Map<string, number>): number =>
  [...a].reduce((sum, [c, n]) => sum + Math.max(0, n - (b.get(c) ?? 0)), 0);

/**
 * The verdict: how many characters the two sides do not share, as Python's `char_ledger`.
 * A multiset difference, so joining, splitting or moving blocks does not move it.
 */
export function charLedger(src: Block[], epub: Block[]): { deleted: number; added: number } {
  const a = tally(src);
  const b = tally(epub);
  return { deleted: surplus(a, b), added: surplus(b, a) };
}

/**
 * Groups block-level opcodes into regions of divergence, as Python's `_regions`.
 * Runs of equal blocks shorter than `minAnchor` are absorbed rather than split a region,
 * so a join or split of blocks does not fragment into tiny findings.
 */
export function regions(a: string[], b: string[], minAnchor: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let cur: [number, number, number, number] | null = null;
  for (const [op, i1, i2, j1, j2] of new SequenceMatcher(a, b).getOpcodes()) {
    if (op === "equal" && i2 - i1 >= minAnchor) {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    if (cur) [cur[1], cur[3]] = [i2, j2];
    else cur = [i1, i2, j1, j2];
  }
  if (cur) out.push(cur);
  return out;
}

const EXCERPT_CHARS = 20;

const where = (file: string | undefined, text: string | undefined): string => {
  const excerpt = Array.from(text ?? "").slice(0, EXCERPT_CHARS).join("");
  return `${file ?? ""}${excerpt ? `「${excerpt}」` : ""}`;
};

/** Where each block's text starts in the joined text of all, in code points, with the total last. */
function offsets(blocks: Block[]): number[] {
  const starts = [0];
  for (const b of blocks) starts.push(starts.at(-1)! + Array.from(b.n).length);
  return starts;
}

/**
 * The block of `blocks` from `start` on that holds the character at `offset` of their joined text,
 * given their `offsets`.
 */
function blockAt(blocks: Block[], starts: number[], start: number, offset: number): Block | undefined {
  // starts[i + 1] is where block i ends, so the block is the one before the first start past the character.
  const i = lowerBound(starts, starts[start]! + offset + 1) - 1;
  return i >= start && i < blocks.length ? blocks[i] : undefined;
}

/**
 * Locates divergence at block level, then judges it at character level, as Python's `compare`.
 * A deletion and an addition of the same text are paired off as a move.
 */
export function compare(src: Block[], epub: Block[], minRun: number, minAnchor = 2): ConservationFinding[] {
  const a = src.map((b) => b.n);
  const b = epub.map((e) => e.n);
  // Only paragraph boundaries differ, which the block counts below would misread as copies.
  if (a.join("") === b.join("")) return [];
  const [srcStarts, epubStarts] = [offsets(src), offsets(epub)];

  const deleted: ConservationFinding[] = [];
  const added: ConservationFinding[] = [];
  for (const [i1, i2, j1, j2] of regions(a, b, minAnchor)) {
    const [joinedA, joinedB] = [a.slice(i1, i2).join(""), b.slice(j1, j2).join("")];
    if (joinedA === joinedB) continue;
    // Code points, as Python indexes strings.
    const [sa, sb] = [Array.from(joinedA), Array.from(joinedB)];
    // A deletion has no EPUB block of its own, so it takes the file of the nearest one.
    const file = (epub[j1] ?? epub[j1 - 1])?.where;
    for (const [op, x1, x2, y1, y2] of new SequenceMatcher(sa, sb).getOpcodes()) {
      if ((op === "delete" || op === "replace") && x2 - x1 >= minRun) {
        const text = sa.slice(x1, x2).join("");
        deleted.push({ kind: "text-deleted", text, where: where(file, blockAt(src, srcStarts, i1, x1)?.text) });
      }
      if ((op === "insert" || op === "replace") && y2 - y1 >= minRun) {
        const at = blockAt(epub, epubStarts, j1, y1);
        added.push({ kind: "text-added", text: sb.slice(y1, y2).join(""), where: where(at?.where, at?.text) });
      }
    }
  }

  // A relocated block reads as a deletion here and an insertion there;
  // order is not this check's question.
  const findings: ConservationFinding[] = [];
  const moved: ConservationFinding[] = [];
  const taken = new Set<ConservationFinding>();
  for (const del of deleted) {
    const hit = added.find((add) => add.text === del.text && !taken.has(add));
    if (hit) {
      taken.add(hit);
      moved.push({ kind: "text-moved", text: del.text, where: hit.where });
    } else findings.push(del);
  }
  findings.push(...added.filter((add) => !taken.has(add)));

  // The draft-duplicate signature: a block the source holds once and the EPUB twice,
  // which a region diff can miss when matching text separates the copies.
  // Unlike the Python, a block missing from one side is left to the ledger,
  // so a block the build joins or splits fails nothing.
  const count = (list: string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const n of list) counts.set(n, (counts.get(n) ?? 0) + 1);
    return counts;
  };
  const [ca, cb] = [count(a), count(b)];
  for (const [n, inSource] of ca) {
    const inEpub = cb.get(n) ?? 0;
    if (Array.from(n).length < minRun || !inEpub || inEpub === inSource) continue;
    const at = epub.find((e) => e.n === n);
    findings.push({
      kind: "count-mismatch",
      text: Array.from(n).slice(0, 90).join(""),
      where: where(at?.where, at?.text),
    });
  }
  return [...findings, ...moved];
}
