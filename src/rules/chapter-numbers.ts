import type { ParaInfo } from "../types.js";

export interface ChapterNumber {
  /** The counter, such as 章 or 回. */
  unit: string;
  n: number;
}

export interface HeadingLevel {
  index: number;
  level: 1 | 2 | 3;
}

export interface ChapterGap {
  /** The numbered headings on either side of the gap. */
  after: number;
  before: number;
  unit: string;
  missing: number[];
}

export interface ChapterNumberReview {
  /** Unlabelled paragraphs that fill a hole in the numbering. */
  added: HeadingLevel[];
  /** Numbered headings whose level differs from most others of their unit, with that level. */
  relevelled: HeadingLevel[];
  /** Holes that no paragraph fills. */
  gaps: ChapterGap[];
}

const DIGITS: Record<string, number> = {
  〇: 0, 零: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const SHORT_TENS: Record<string, string> = { 廿: "二十", 卅: "三十" };

const HEADING = /^第\s*([0-9０-９〇零一二兩两三四五六七八九十廿卅百千]+)\s*([章回節节卷部篇話话幕集])(.*)$/su;
const TITLE_MAX_CHARS = 40;
// A contents entry ends in its page number, after a tab, dots or a run of spaces.
const CONTENTS_ENTRY = /(?:\t|[.．·…⋯]{2,}|\s{2,})\s*[0-9０-９]+\s*$/u;
const SENTENCE_END = /[。，；]["'」』”’）)]*$/u;

/** 七十八, 一百零三, 一〇三, 廿一 or 78 as a number, null when it is none. */
export function parseChineseNumber(value: string): number | null {
  const ascii = value.replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
  if (/^[0-9]+$/.test(ascii)) return Number(ascii);
  const chars = Array.from(ascii.replace(/[廿卅]/g, (char) => SHORT_TENS[char]!));
  if (!chars.length || chars.some((char) => !(char in DIGITS) && !(char in UNITS))) return null;
  if (!chars.some((char) => char in UNITS)) return Number(chars.map((char) => DIGITS[char]).join(""));
  let total = 0;
  let digit = 0;
  for (const char of chars) {
    const unit = UNITS[char];
    if (unit === undefined) digit = DIGITS[char]!;
    else {
      total += (digit || 1) * unit;
      digit = 0;
    }
  }
  return total + digit;
}

/** The number a line opens with when it reads as a numbered heading, not a sentence or contents entry. */
export function chapterNumber(text: string): ChapterNumber | null {
  const line = text.trim();
  const match = HEADING.exec(line);
  if (!match || Array.from(line).length > TITLE_MAX_CHARS || CONTENTS_ENTRY.test(line)) return null;
  const rest = match[3]!;
  // 「第三章裡提過⋯⋯。」 runs straight on, while a title follows a space or mark, or stands alone.
  if (SENTENCE_END.test(rest)) return null;
  const n = parseChineseNumber(match[1]!);
  return n === null ? null : { unit: match[2]!, n };
}

const looks = (p: ParaInfo): string => [p.fontSizePt, p.bold, p.centered].join("|");

/** Checks numbered headings against their own sequence; it only ever points at paragraphs that exist. */
export function reviewChapterNumbers(paragraphs: ParaInfo[], headings: HeadingLevel[]): ChapterNumberReview {
  const review: ChapterNumberReview = { added: [], relevelled: [], gaps: [] };
  const numbers = paragraphs.map((p) => (p.inTable ? null : chapterNumber(p.text)));
  const positions = new Map(paragraphs.map((p, position) => [p.index, position]));
  const isHeading = new Set(headings.map(({ index }) => index));

  // Entries of a contents list stand next to each other, while chapters have text between them.
  const isListed = (position: number): boolean =>
    [-1, 1].some((step) => {
      let at = position + step;
      while (paragraphs[at] && !paragraphs[at]!.text.trim()) at += step;
      return numbers[at]?.unit === numbers[position]!.unit;
    });

  const numbered = headings
    .flatMap(({ index, level }) => {
      const position = positions.get(index);
      const number = position === undefined ? null : numbers[position]!;
      return number ? [{ index, level, position: position!, ...number }] : [];
    })
    .sort((a, b) => a.position - b.position);

  for (const unit of new Set(numbered.map((heading) => heading.unit))) {
    const run = numbered.filter((heading) => heading.unit === unit);
    const tally = new Map<HeadingLevel["level"], number>();
    for (const { level } of run) tally.set(level, (tally.get(level) ?? 0) + 1);
    const [[level, count]] = [...tally].sort((a, b) => b[1] - a[1]) as [[HeadingLevel["level"], number]];
    if (count * 2 > run.length) {
      for (const heading of run) if (heading.level !== level) review.relevelled.push({ index: heading.index, level });
    }

    const styles = new Set(run.map(({ position }) => looks(paragraphs[position]!)));
    /** The best unlabelled paragraph numbered `n` between two positions, both excluded. */
    const find = (n: number, from: number, to: number): number | null => {
      const found: number[] = [];
      for (let at = from + 1; at < to; at++) {
        const number = numbers[at];
        if (number?.unit !== unit || number.n !== n || isHeading.has(paragraphs[at]!.index) || isListed(at)) continue;
        found.push(at);
      }
      return found.find((at) => styles.has(looks(paragraphs[at]!))) ?? found[0] ?? null;
    };
    const add = (position: number): void => {
      review.added.push({ index: paragraphs[position]!.index, level });
    };

    // Needs a sequence to go by, so one numbered line never pulls in others.
    if (run.length < 2) continue;
    run.forEach((heading, i) => {
      const next = run[i + 1];
      const previous = run[i - 1];
      if (!previous) {
        let to = heading.position;
        for (let n = heading.n - 1; n >= 1; n--) {
          const at = find(n, -1, to);
          if (at === null) break;
          add(at);
          to = at;
        }
      }
      // A number that does not rise starts a new volume, so nothing is missing before it.
      if (!next || next.n <= heading.n) {
        let from = heading.position;
        const to = next?.position ?? paragraphs.length;
        for (let n = heading.n + 1; ; n++) {
          const at = find(n, from, to);
          if (at === null) break;
          add(at);
          from = at;
        }
        return;
      }
      const missing: number[] = [];
      let from = heading.position;
      for (let n = heading.n + 1; n < next.n; n++) {
        const at = find(n, from, next.position);
        if (at === null) missing.push(n);
        else {
          add(at);
          from = at;
        }
      }
      if (missing.length) review.gaps.push({ after: heading.index, before: next.index, unit, missing });
    });
  }
  review.added.sort((a, b) => a.index - b.index);
  return review;
}
