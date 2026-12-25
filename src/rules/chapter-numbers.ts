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
  /** In a book whose chapters are numbered: unstyled headings that read as sentences, and a lone 「第一集」 on the front. */
  doubtful: number[];
}

const DIGITS: Record<string, number> = {
  〇: 0, 零: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const SHORT_TENS: Record<string, string> = { 廿: "二十", 卅: "三十" };

const NUMERALS = "[0-9０-９〇零一二兩两三四五六七八九十廿卅百千]+";
const COUNTERS = "[章回節节卷部篇話话幕集]";
/** How a numbered heading opens, its number and counter captured. */
export const CHAPTER_WORDING = new RegExp(`^第\\s*(${NUMERALS})\\s*(${COUNTERS})`, "u");
const HEADING = new RegExp(`${CHAPTER_WORDING.source}(.*)$`, "su");
const TITLE_MAX_CHARS = 40;
/** No book counts this far, and a number past it would make its gap endless. */
const NUMBER_MAX = 9999;
// A contents entry ends in its page number, after a tab, dots or a run of spaces.
export const CONTENTS_ENTRY = /(?:\t|[.．·…⋯]{2,}|\s{2,})\s*[0-9０-９]+\s*$/u;
const SENTENCE_END = /[。，；]["'」』”’）)]*$/u;

const END_WORDS = "(?:未?完待[續续]|待[續续]|[劇剧][終终]|完[結结]?|[終终]|the\\s*end|to\\s*be\\s*continued|fin)";
const WHOLE = "(?:全[書书文篇劇剧]|[本正][書书文篇]|[上中下][部卷冊册集篇])";
const PARTS = "[部卷冊册篇集季輯辑]";
const NAMED = `(?:後記|后记|番外篇?(?:\\s*${NUMERALS})?)`;
const END_MARK = new RegExp(
  `^(?:《[^《》]{1,30}》\\s*)?(?:(?:${WHOLE}\\s*)?${END_WORDS}|第\\s*${NUMERALS}\\s*(?:${PARTS}\\s*|[章回節节話话幕])${END_WORDS}|(?:${PARTS}\\s*${NUMERALS}|${NAMED})\\s*${END_WORDS})$`,
  "iu",
);
/** 完 and 終 on their own may be the title of the last chapter, but not in brackets or between marks. */
const BARE = /^(?:完[結结]?|[終终])$/u;

/** Whether a line only says that a part or the book ends, such as 第二部完, （全書完） or 待續, and so heads nothing. */
export function isEndMark(text: string): boolean {
  const line = text.trim();
  const words = line.replace(/^[^\p{L}\p{N}《]+|[^\p{L}\p{N}》]+$/gu, "");
  return END_MARK.test(words) && !BARE.test(line);
}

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
  if (!match || isEndMark(line) || Array.from(line).length > TITLE_MAX_CHARS || CONTENTS_ENTRY.test(line)) return null;
  const rest = match[3]!;
  // 「第三章裡提過⋯⋯。」 runs straight on, while a title follows a space or mark, or stands alone.
  if (SENTENCE_END.test(rest)) return null;
  const n = parseChineseNumber(match[1]!);
  return n === null || n > NUMBER_MAX ? null : { unit: match[2]!, n };
}

const AFTER_COUNTER = "[\\s:：、.．—–\\-·・|｜「『《〈（(【“]";
// 第二章誰在敲鐘 runs on without a mark, which only 章 is sure enough for.
const NUMBERED_NAME = new RegExp(`^第\\s*${NUMERALS}\\s*(?:${COUNTERS}(?=$|${AFTER_COUNTER})|章(?![裡里內内中的是有和與与及]))`, "u");
const LISTED_NAME = new RegExp(`^(?:[（(]${NUMERALS}[）)]|${NUMERALS}(?:[、\\u3000]|[:：.．](?![0-9０-９])))(?!${NUMERALS}、)`, "u");
const ENGLISH_NAME = /^chapter\s+\d+(?=$|\s*[:.—–\-|])|^chapter\s+\d+\s(?!.*\.["'”’)]*$)/iu;
const STATEMENT_END = /[。．.][」』”’"'）)\]】]*$/u;
const ENGLISH_MAX_CHARS = 120;

/** Whether a line opens as a numbered title does, however its name reads: 第二章 誰在敲鐘？ or 二、誰在敲鐘？, but not 第一回見面是甚麼時候？ or 二、我不同意。 */
export function isNumberedTitle(text: string): boolean {
  const line = text.trim();
  const { length } = Array.from(line);
  if (ENGLISH_NAME.test(line)) return length <= ENGLISH_MAX_CHARS;
  return length <= TITLE_MAX_CHARS && (NUMBERED_NAME.test(line) || (LISTED_NAME.test(line) && !STATEMENT_END.test(line)));
}

// 「書名──第五章──題目」 or 《第五回》: the counter stands between separators or brackets.
const SEPARATORS = "\\s─—–―－\\-~～：:｜|·・•／/";
const PREFIXED = new RegExp(
  `^([^。！？!?，；]{0,30}?(?:[${SEPARATORS}]|[《〈【\\[（(「『]))` +
    `(第\\s*${NUMERALS}\\s*${COUNTERS})(?=$|[${SEPARATORS}》〉】\\]）)」』])(.*)$`,
  "su",
);
const PREFIXED_MAX_CHARS = 60;
const REPEATS_MIN = 3;

/** The line's opening and number when the number stands behind a book or volume name, or in brackets. */
function prefixedNumber(text: string): (ChapterNumber & { prefix: string }) | null {
  const line = text.trim();
  const match = PREFIXED.exec(line);
  if (!match || isEndMark(line) || Array.from(line).length > PREFIXED_MAX_CHARS) return null;
  if (CONTENTS_ENTRY.test(line) || SENTENCE_END.test(match[3]!)) return null;
  const number = chapterNumber(match[2]!);
  return number && { ...number, prefix: match[1]!.replace(/\s+/g, "") };
}

/** Each paragraph's number; one behind a prefix counts only when several numbers share that prefix. */
function readNumbers(paragraphs: ParaInfo[]): (ChapterNumber | null)[] {
  const prefixed = paragraphs.map((p) => (p.inTable ? null : prefixedNumber(p.text)));
  const shared = new Map<string, Set<number>>();
  const keyOf = ({ prefix, unit }: { prefix: string; unit: string }): string => `${prefix}\n${unit}`;
  for (const number of prefixed) {
    if (number) shared.set(keyOf(number), (shared.get(keyOf(number)) ?? new Set()).add(number.n));
  }
  return paragraphs.map((p, i) => {
    if (p.inTable) return null;
    const number = prefixed[i];
    if (number && shared.get(keyOf(number))!.size >= REPEATS_MIN) return { unit: number.unit, n: number.n };
    return chapterNumber(p.text);
  });
}

/** How deep each counter usually sits, volumes above chapters above sections. */
const RANKS: Record<string, number> = { 章: 1, 回: 1, 話: 1, 话: 1, 節: 2, 节: 2 };
const rankOf = (unit: string): number => RANKS[unit] ?? 0;

const BRACKETED_TITLE = /^(?:《[^《》]+》|【[^【】]+】)$/u;
const LABEL_ALONE = /^第[^\s：:]{1,6}$/u;
const SPOKEN_END = /[。！？!?…⋯，；]["'」』”’）)]*$/u;
/** This many numbered headings show how the book words its titles. */
const NUMBERED_BOOK_MIN = 10;

const looks = (p: ParaInfo): string => [p.fontSizePt, p.bold, p.centered].join("|");

/** Checks numbered headings against their own sequence; it only ever points at paragraphs that exist. */
export function reviewChapterNumbers(paragraphs: ParaInfo[], headings: HeadingLevel[]): ChapterNumberReview {
  const review: ChapterNumberReview = { added: [], relevelled: [], gaps: [], doubtful: [] };
  const numbers = readNumbers(paragraphs);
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

  /** A counter's lines in counting order, restarts included; one out of order is a mention in the text. */
  const sequence = (unit: string): number[] => {
    const found: number[] = [];
    let last = 0;
    numbers.forEach((number, at) => {
      if (number?.unit !== unit || (isListed(at) && !isHeading.has(paragraphs[at]!.index))) return;
      const follows = !found.length || number.n === 1 || (number.n > last && number.n <= last + REPEATS_MIN);
      if (!follows || (found.length && number.n === last)) return;
      found.push(at);
      last = number.n;
    });
    return found;
  };

  const parents: { rank: number; level: number }[] = [];
  const units = [...new Set(numbers.flatMap((number) => (number ? [number.unit] : [])))];
  for (const unit of units.sort((a, b) => rankOf(a) - rankOf(b))) {
    let run = numbered.filter((heading) => heading.unit === unit);
    if (run.length < 2) {
      // With no more than one heading to go by, the lines themselves have to make a sequence.
      const lines = sequence(unit);
      if (lines.length < REPEATS_MIN) continue;
      const parent = parents.filter(({ rank }) => rank < rankOf(unit)).at(-1);
      const level = run[0]?.level ?? (Math.min(3, (parent?.level ?? 0) + 1) as HeadingLevel["level"]);
      run = lines.map((position) => ({ index: paragraphs[position]!.index, level, position, ...numbers[position]! }));
      for (const { index } of run) {
        if (!isHeading.has(index)) review.added.push({ index, level });
        isHeading.add(index);
      }
    }
    const tally = new Map<HeadingLevel["level"], number>();
    for (const { level } of run) tally.set(level, (tally.get(level) ?? 0) + 1);
    const [[level, count]] = [...tally].sort((a, b) => b[1] - a[1]) as [[HeadingLevel["level"], number]];
    if (count * 2 > run.length) {
      for (const heading of run) if (heading.level !== level) review.relevelled.push({ index: heading.index, level });
    }

    const candidates = new Map<number, number[]>();
    numbers.forEach((number, at) => {
      if (number?.unit !== unit || isHeading.has(paragraphs[at]!.index) || isListed(at)) return;
      const same = candidates.get(number.n);
      if (same) same.push(at);
      else candidates.set(number.n, [at]);
    });
    const styles = new Set(run.map(({ position }) => looks(paragraphs[position]!)));
    /** The best unlabelled paragraph numbered `n` between two positions, both excluded. */
    const find = (n: number, from: number, to: number): number | null => {
      const found = (candidates.get(n) ?? []).filter((at) => at > from && at < to);
      return found.find((at) => styles.has(looks(paragraphs[at]!))) ?? found[0] ?? null;
    };
    const add = (position: number): void => {
      review.added.push({ index: paragraphs[position]!.index, level });
    };

    parents.push({ rank: rankOf(unit), level });
    run.forEach((heading, i) => {
      const next = run[i + 1];
      const previous = run[i - 1];
      // The first of the book, or of a volume that counts from 1 again, may have lost those before it.
      if (!previous || heading.n <= previous.n) {
        let to = heading.position;
        for (let n = heading.n - 1; n >= 1; n--) {
          const at = find(n, previous?.position ?? -1, to);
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

  // 《題目》 alone on a line, time and again, titles the pieces of a book that numbers nothing.
  const isTitle = paragraphs.map((p) => !p.inTable && p.text.length <= TITLE_MAX_CHARS && BRACKETED_TITLE.test(p.text.trim()));
  const titles = paragraphs.filter((_, at) => {
    let next = at + 1;
    while (paragraphs[next] && !paragraphs[next]!.text.trim()) next += 1;
    return isTitle[at] && !isTitle[next] && next < paragraphs.length;
  });
  const others = headings.filter(({ index }) => !titles.some((p) => p.index === index)).length;
  if (!numbered.length && !review.added.length && titles.length >= REPEATS_MIN && others < REPEATS_MIN) {
    const level = headings.find(({ index }) => titles.some((p) => p.index === index))?.level ?? 1;
    for (const { index } of titles) if (!isHeading.has(index)) review.added.push({ index, level });
  }

  const numberedCount = numbered.length + review.added.length;
  for (const { index } of numberedCount >= NUMBERED_BOOK_MIN ? headings : []) {
    const position = positions.get(index);
    const para = position === undefined ? undefined : paragraphs[position]!;
    if (para && para.headingLevel === 0 && !numbers[position!] && SPOKEN_END.test(para.text.trim())) {
      review.doubtful.push(index);
    }
  }
  // 「第一集」 by itself before the chapters says which book of a series this is.
  const chapters = [...numbered.filter(({ unit }) => rankOf(unit) > 0), ...review.added];
  const labels = numbered.filter(({ unit }) => unit !== "篇" && rankOf(unit) === 0);
  const label = labels[0];
  if (label && labels.length === 1 && chapters.length >= REPEATS_MIN && chapters.every(({ index }) => index > label.index)) {
    if (LABEL_ALONE.test(paragraphs[label.position]!.text.trim())) review.doubtful.push(label.index);
  }
  review.added.sort((a, b) => a.index - b.index);
  return review;
}
