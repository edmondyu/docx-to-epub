import type { ReportItem, TypedMark, TypedNote, TypedNotes } from "../types.js";
import { MARK_STYLES, SURE_STYLES, noteMarks, noteStart, type NoteMark } from "../text/note-marks.js";

export interface NoteLine {
  text: string;
  /** Which characters of the text are superscript. */
  isRaised: boolean[];
  /** The number Word shows before it, as an item of a plain list. */
  item: number | null;
  /** Whether it opens a chapter, where the one before it ends. */
  isChapter: boolean;
  isHeading: boolean;
  /** The level of a heading, null for anything else. */
  level: number | null;
  /** Whether it holds a picture, is in a table, or is left out. */
  isOther: boolean;
  hasFootnote: boolean;
}

const TITLE = /^(?:[註注][釋释解]|[附尾][註注]|[註注][腳脚]|[腳脚][註注]|(?:foot|end)?notes)$/i;
/** Also heads the remarks under a table or a recipe, so it counts only where every note is surely referred to. */
const SHORT_TITLE = /^[註注]$/;
const CONTEXT_CHARS = 15;
/** Lines such as a chapter's name or a remark that may stand between the title and the first note. */
const LEAD_LINES_MAX = 3;

const numbers = (list: number[]): string => [...new Set(list)].join("、");

/** What is wrong with notes numbered `notes` and referred to by `marks`, nothing when they pair off one by one. */
function mismatches(notes: number[], marks: number[]): string[] {
  const missing = notes.filter((n) => !marks.includes(n));
  const extra = marks.filter((n) => !notes.includes(n));
  const twice = marks.filter((n, i) => notes.includes(n) && marks.indexOf(n) !== i);
  const problems = [
    missing.length ? `有註文沒有註號：${numbers(missing)}` : "",
    extra.length ? `有註號沒有註文：${numbers(extra)}` : "",
    twice.length ? `註號重複：${numbers(twice)}` : "",
  ].filter(Boolean);
  return problems.length || marks.every((n, i) => n === notes[i]) ? problems : ["註號次序不對"];
}

/**
 * The notes an author typed instead of using Word's footnotes: under a line that says only 註釋 or the like,
 * each opening with its number, which a mark in the text above repeats.
 * Those with `problems` do not pair off one by one, and are only to be reported.
 */
export function findTypedNotes(lines: NoteLine[]): TypedNotes[] {
  const found: TypedNotes[] = [];
  const isTitle = (line: NoteLine, pattern: RegExp): boolean =>
    !line.isOther && pattern.test(line.text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, ""));
  const isAnyTitle = (line: NoteLine): boolean => isTitle(line, TITLE) || isTitle(line, SHORT_TITLE);
  let chapterAt = -1;
  /** Where the text these notes belong to begins. */
  let from = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.isChapter && !isAnyTitle(line)) {
      chapterAt = at;
      from = at + 1;
    }
    if (!isAnyTitle(line)) continue;

    const isBookwide = line.isChapter;
    const isUnder = (one: NoteLine): boolean => line.level !== null && one.level !== null && one.level > line.level;
    // Notes for the whole book may be sorted under the names of its chapters.
    const isGroupName = (i: number): boolean =>
      lines[i]!.isHeading && isUnder(lines[i]!) && (isBookwide || lines.slice(at + 1, i).every(({ text }) => !text.trim()));
    let end = at + 1;
    while (end < lines.length && (isGroupName(end) || (!lines[end]!.isHeading && !lines[end]!.isChapter))) end += 1;
    const notes: TypedNote[] = [];
    const problems = new Set<string>();
    let trailing = false;
    let lead = 0;
    let isGrouped = false;
    for (let i = at + 1; i < end; i += 1) {
      const { text, item, isOther, hasFootnote, isHeading } = lines[i]!;
      if (isOther || hasFootnote) problems.add("註文內有圖片、表格或 Word 註腳");
      if (!text.trim() || isOther) continue;
      const start = isHeading ? null : item === null ? noteStart(text) : { n: item, prefix: "" };
      if (start) {
        if (trailing && start.n === 1) isGrouped = true;
        else if (notes.length && start.n !== notes.at(-1)!.n + 1) problems.add("註文編號不連續");
        notes.push({ n: start.n, prefix: start.prefix, paragraphs: [i], lines: [text] });
        trailing = false;
      } else if (notes.length) {
        notes.at(-1)!.paragraphs.push(i);
        notes.at(-1)!.lines.push(text);
        trailing = true;
      } else if ((lead += 1) > LEAD_LINES_MAX) break;
    }
    if (!notes.length) continue;
    if (isGrouped || (isBookwide && lead)) problems.add("註文按章分組");
    else if (lead) problems.add("標題和第一條註文之間有其他文字");
    // It may be a date, a signature or the text going on.
    if (trailing) problems.add("最後一條註文之後還有沒有編號的段落");

    // The text may go on under a later section that has no notes of its own.
    let tail = end;
    while (tail < lines.length && !lines[tail]!.isChapter && !isAnyTitle(lines[tail]!)) tail += 1;
    const hasMoreNotes = tail < lines.length && isAnyTitle(lines[tail]!) && !lines[tail]!.isChapter;
    const range = (start: number, stop: number): number[] => Array.from({ length: Math.max(stop - start, 0) }, (_, i) => start + i);
    const text = isBookwide ? range(0, at) : [...range(from, at), ...(hasMoreNotes ? [] : range(end, tail))];
    if ([...text, at, ...(isBookwide || chapterAt < 0 ? [] : [chapterAt])].some((i) => lines[i]!.hasFootnote)) problems.add("該章已有 Word 註腳");
    const marks = text
      .filter((i) => !lines[i]!.isHeading && !lines[i]!.isOther)
      .flatMap((i) => noteMarks(lines[i]!.text, lines[i]!.isRaised).map((mark) => ({ ...mark, paragraph: i })));

    const wanted = notes.map(({ n }) => n);
    const styles = MARK_STYLES.map((style) => ({ style, marks: marks.filter((mark) => mark.style === style) }));
    const hits = (list: NoteMark[]): number => new Set(list.map(({ n }) => n).filter((n) => wanted.includes(n))).size;
    const paired = styles.find((one) => one.marks.length && !mismatches(wanted, one.marks.map(({ n }) => n)).length);
    // Where none pairs off, the one that comes nearest tells the author what to look at.
    const best = paired ?? styles.reduce((a, b) => (hits(b.marks) > hits(a.marks) ? b : a));
    const isSure = SURE_STYLES.includes(best.style);
    if (!hits(best.marks) || (isTitle(line, SHORT_TITLE) && !(paired && isSure))) continue;

    // Numbers written another way may be the real marks, or refer to a list of books.
    const isRival = (one: (typeof styles)[number]): boolean =>
      SURE_STYLES.includes(one.style) ? hits(one.marks) > 0
      : one.style === "bare" ? hits(one.marks) > 1
      : hits(one.marks) > 0 && !mismatches(wanted, one.marks.map(({ n }) => n)).length;
    if (styles.some((one) => one !== best && isRival(one))) problems.add("正文有兩種寫法的號碼，未能確定哪一種是註號");
    if (isBookwide) problems.add("註文集中在書末");
    else for (const problem of mismatches(wanted, best.marks.map(({ n }) => n))) problems.add(problem);
    found.push({
      paragraph: at,
      chapter: chapterAt < 0 || isBookwide ? "" : lines[chapterAt]!.text.trim().replace(/\s+/g, " "),
      title: line.text,
      notes,
      marks: isBookwide ? [] : best.marks.map((mark): TypedMark => {
        const { text: whole } = lines[mark.paragraph]!;
        const after = mark.at + mark.mark.length;
        return {
          n: mark.n,
          paragraph: mark.paragraph,
          at: mark.at,
          mark: mark.mark,
          before: whole.slice(Math.max(mark.at - CONTEXT_CHARS, 0), mark.at).trimStart(),
          after: whole.slice(after, after + CONTEXT_CHARS).trimEnd(),
        };
      }),
      texts: isBookwide ? {} : Object.fromEntries(best.marks.map(({ paragraph }) => [paragraph, lines[paragraph]!.text])),
      isSure,
      problems: [...problems],
    });
    from = end;
    at = end - 1;
  }
  return withNumbering(found);
}

/** Notes start again from 1 each time, or go on through the whole book, but not both. */
function withNumbering(found: TypedNotes[]): TypedNotes[] {
  const chapters = found.filter(({ problems }) => !problems.includes("註文集中在書末"));
  const startsAgain = chapters.every(({ notes }) => notes[0]!.n === 1);
  const goesOn = chapters.every(({ notes }, i) => notes[0]!.n === (i ? chapters[i - 1]!.notes.at(-1)!.n + 1 : 1));
  if (startsAgain || goesOn) return found;
  return found.map((one) => (chapters.includes(one) ? { ...one, problems: [...one.problems, "各章的註文編號既不是都由 1 起，亦不是全書接續"] } : one));
}

const placeOf = ({ chapter, paragraph }: TypedNotes): string => chapter || `第 ${paragraph + 1} 段`;

/** Asks about the typed notes that pair off, says what is wrong with the rest, and lists those made footnotes. */
export function typedNotesItems(found: TypedNotes[], chosen: number[] | undefined): ReportItem[] {
  const isMade = (one: TypedNotes): boolean => !one.problems.length && (chosen?.includes(one.paragraph) ?? false);
  const made = found.filter(isMade);
  const open = found.filter((one) => !one.problems.length && !isMade(one));
  const wrong = found.filter(({ problems }) => problems.length);
  const items: ReportItem[] = [];
  if (open.length && !chosen) {
    items.push({
      level: "yellow",
      code: "typed-notes",
      message: `有 ${open.length} 章的註釋是手打的，已照原文輸出；可選擇轉成註腳`,
      paragraph: open[0]!.paragraph,
      detail: open.map((one) => `${placeOf(one)}：${one.notes.length} 條`).join("\n"),
    });
  }
  if (wrong.length) {
    items.push({
      level: "yellow",
      code: "typed-notes-unmatched",
      message: `有 ${wrong.length} 章似乎有手打的註釋，但未能逐一配對，已照原文輸出；請在 Word 改用「插入註腳」功能`,
      paragraph: wrong[0]!.paragraph,
      detail: wrong.map((one) => `${placeOf(one)}：${one.problems.join("；")}`).join("\n"),
    });
  }
  if (made.length) {
    const countsOf = (list: TypedNotes[]): string[] => list.map((one) => `${placeOf(one)}：${one.notes.length} 條`);
    items.push({
      level: "green",
      code: "typed-notes-converted",
      message: `已按選擇把手打的註釋轉成註腳，共 ${made.reduce((sum, { notes }) => sum + notes.length, 0)} 條${open.length ? `；另有 ${open.length} 章沒有選擇，仍是手打` : ""}`,
      detail: [...countsOf(made), ...(open.length ? ["仍是手打：", ...countsOf(open)] : [])].join("\n"),
    });
  }
  return items;
}
