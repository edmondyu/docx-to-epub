import { typed } from "./marks.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import type { Inline } from "./types.js";

/** What a paragraph begins with that is apart from the rest of it. */
export interface Label {
  /** Whoever says the rest, or a label that the rest follows on its line or under it. */
  kind: "name" | "beside" | "above";
  /** After how many letters of it the label ends. */
  end: number;
  /** For a name, whether another spoke last. */
  isOther?: boolean;
}

/** So many letters at most are the name of a speaker. */
const NAME_CHARS = 8;
/** Talk has so many lines with names among so many paragraphs, with two of the names each there twice. */
const NAMED = 4;
const AMONG = 10;
const NAME = new RegExp(`^(\\s*)([\\p{L}\\p{N}・·]{1,${NAME_CHARS}})\\s*[：:]`, "u");
/** The heads of facts and of steps are no names. */
const HEAD = /(?:地址|地點|時間|日期|電話|網址|電郵|票價|費用|交通|目的|目標|方法|材料|步驟|對象|人數|備註|經文|金句)$|^第.+[步章節條點日天週]$/u;
/** In a novel the words of someone follow what tells of them. */
const TOLD = /[說道]$/u;

/** A label is no wider than this, in full letters, and there are so many lines with one. */
const LABEL_WIDE = 12;
const ROWS = 3;
/** What is mostly no longer than this stands beside its label. */
const SHORT = 20;
/** The number or sign of a list is no label, but a year is. */
const WORDS = /\p{L}.*\p{L}|^\d{4}(?!\d)/u;
const LATIN = /^[^\p{Script=Han}]*\p{Script=Latin}[^\p{Script=Han}]*$/u;
const HAN = /\p{Script=Han}/u;

/** How wide some text is in full letters, a Latin one or a number being half of one. */
export const wideOf = (text: string): number => [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) < 0x2e80 ? 0.5 : 1), 0);

/** The words of a paragraph without what InDesign draws, by which a label is measured. */
const wordsOf = ({ inlines }: BookPara): string => textOf({ inlines: typed(inlines) });

/** The name a paragraph begins with, with a colon or a tab after it. */
function nameOf(para: BookPara): { name: string; end: number } | null {
  if (para.look.mark) return null;
  const text = wordsOf(para);
  const [, lead = "", before] = NAME.exec(text) ?? [];
  const name = before ?? (para.tab ? text.slice(0, para.tab).trim() : "");
  if (!name || name.length > NAME_CHARS || !/^[\p{L}\p{N}・·]+$/u.test(name) || !/\p{L}/u.test(name) || HEAD.test(name)) return null;
  const start = before === undefined ? text.indexOf(name) : lead.length;
  if (TOLD.test(name) && /^\s*[：:]?\s*[「『“"]/u.test(text.slice(start + name.length))) return null;
  return { name, end: start + name.length };
}

/** The lines of talk that begin with whoever says them, as in an interview or a play. */
function speakersIn(run: BookPara[], labels: Map<BookPara, Label>): void {
  const named = run.map(nameOf);
  const spoken = new Set<number>();
  named.forEach((one, from) => {
    if (!one) return;
    const near = named.slice(from, from + AMONG).flatMap((other, i) => (other ? [{ name: other.name, at: from + i }] : []));
    const counts = new Map<string, number>();
    for (const { name } of near) counts.set(name, (counts.get(name) ?? 0) + 1);
    if (near.length < NAMED || [...counts.values()].filter((count) => count > 1).length < 2) return;
    // One named once is of the talk only where it goes on after them.
    const twice = near.filter(({ name }) => counts.get(name)! > 1).map(({ at }) => at);
    for (const { at } of near) if (at >= twice[0]! && at <= twice.at(-1)!) spoken.add(at);
  });
  let last: string | null = null;
  for (const at of [...spoken].sort((a, b) => a - b)) {
    const { name, end } = named[at]!;
    labels.set(run[at]!, { kind: "name", end, isOther: name !== last });
    last = name;
  }
}

/** Where the only tab of a paragraph parts a label from the rest. */
function rowOf(para: BookPara): { end: number; label: string; rest: string } | null {
  if (para.look.mark || para.align) return null;
  const text = wordsOf(para);
  const lead = text.length - text.trimStart().length;
  const columns = para.columnsAt?.map((at) => at + lead) ?? (para.tab ? [para.tab] : []);
  if (columns.length !== 1 || (para.tab && para.tab > lead && para.tab !== columns[0])) return null;
  const [label, rest] = [text.slice(0, columns[0]).trim(), text.slice(columns[0]).trim()];
  return rest && WORDS.test(label) ? { end: columns[0]!, label, rest } : null;
}

/** The lines of a label and what is said of it, a tab apart, which are all set alike. */
function rowsIn(run: BookPara[], labels: Map<BookPara, Label>): void {
  const rows = run.map((para) => (labels.has(para) ? null : rowOf(para)));
  // The words of one language in another are always on a line, however far apart these are.
  const words = rows.flatMap((row, at) => (row && LATIN.test(row.label) && HAN.test(row.rest) ? [at] : []));
  if (words.length >= ROWS) for (const at of words) labels.set(run[at]!, { kind: "beside", end: rows[at]!.end });
  for (let from = 0; from < run.length; from += 1) {
    let to = from;
    while (to < run.length && rows[to] && !labels.has(run[to]!) && wideOf(rows[to]!.label) <= LABEL_WIDE && run[to]!.story === run[from]!.story) to += 1;
    if (to - from >= ROWS) {
      const own = rows.slice(from, to);
      const kind = own.filter((row) => wideOf(row!.rest) <= SHORT).length * 2 > own.length ? "beside" : "above";
      own.forEach((row, i) => labels.set(run[from + i]!, { kind, end: row!.end }));
    }
    from = Math.max(from, to - 1);
  }
}

/** The labels that paragraphs begin with, `runs` being those that follow each other with nothing between them. */
export function labelsIn(runs: BookPara[][]): Map<BookPara, Label> {
  const labels = new Map<BookPara, Label>();
  // Small titles may part what is asked from what was before it.
  speakersIn(runs.flat(), labels);
  for (const run of runs) rowsIn(run, labels);
  return labels;
}

/** Some runs cut where so many letters are before, leaving out what InDesign draws. */
function cut(inlines: Inline[], end: number): [Inline[], Inline[]] {
  const parts: [Inline[], Inline[]] = [[], []];
  let start = 0;
  for (const one of inlines) {
    if (one.kind === "text" && one.isAuto) {
      parts[start < end || !parts[1].length ? 0 : 1].push(one);
      continue;
    }
    const { length } = textOf({ inlines: [one] });
    const at = end - start;
    start += length;
    if (one.kind !== "text" || at >= length || at <= 0) parts[at > 0 ? 0 : 1].push(one);
    else {
      parts[0].push({ ...one, text: one.text.slice(0, at) });
      parts[1].push({ ...one, text: one.text.slice(at) });
    }
  }
  return parts;
}

/** Some runs without the spaces at one side of them. */
function trimmed(inlines: Inline[], side: "start" | "end"): Inline[] {
  const own = [...inlines];
  while (own.length) {
    const at = side === "start" ? 0 : own.length - 1;
    const one = own[at]!;
    if (one.kind !== "text") break;
    const text = side === "start" ? one.text.trimStart() : one.text.trimEnd();
    if (text) {
      own[at] = { ...one, text };
      break;
    }
    own.splice(at, 1);
  }
  return own;
}

/** What is said after a name, with no space after the colon, as a tab there stands for none. */
function afterColon(rest: Inline[]): Inline[] {
  const at = rest.findIndex((one) => one.kind !== "text" || one.text.trim() !== "");
  const one = rest[at];
  if (one?.kind !== "text") return rest;
  const [, colon] = /^\s*([：:])/.exec(one.text) ?? [];
  if (!colon) return rest;
  const after = one.text.trimStart().slice(1);
  return after.trim() ? [{ ...one, text: colon + after.trimStart() }, ...rest.slice(at + 1)] : [{ ...one, text: colon }, ...trimmed(rest.slice(at + 1), "start")];
}

/** The runs of a paragraph with its label as an EPUB has it: a name in bold, or the rest a space or a line apart. */
export function withLabel(inlines: Inline[], { kind, end }: Label): Inline[] {
  const [label, rest] = cut(inlines, end);
  if (kind === "name" && label.every((one) => one.kind !== "text" || one.marks.bold)) return /^\s*[：:]\s/.test(textOf({ inlines: rest })) ? [...label, ...afterColon(rest)] : inlines;
  if (kind === "name") return [...label.map((one): Inline => (one.kind === "text" ? { ...one, marks: { ...one.marks, bold: true } } : one)), ...afterColon(rest)];
  const said = trimmed(rest, "start");
  if (kind === "above") return [...trimmed(label, "end"), { kind: "break" }, ...said];
  const last = trimmed(label, "end");
  const font = last.at(-1);
  return font?.kind === "text" ? [...last, { kind: "text", text: "\u3000", marks: font.marks }, ...said] : inlines;
}
