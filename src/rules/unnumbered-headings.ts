import type { ParaInfo } from "../types.js";
import { CONTENTS_ENTRY, chapterNumber, type HeadingLevel } from "./chapter-numbers.js";

const OPENERS = [
  "推薦序", "推荐序", "代序", "自序", "序章", "序言", "序幕", "前言", "導言", "导言", "導讀", "导读", "引子", "引言", "楔子",
];
const CLOSERS = [
  "終章", "终章", "尾聲", "尾声", "結語", "结语", "後記", "后记", "後語", "后语", "致謝", "致谢", "鳴謝", "鸣谢",
  "附錄", "附录",
];
/** These may stand between chapters, while 外傳《…》 is about another work. */
const EXTRAS = ["外傳(?!\\s*[《〈])", "外传(?!\\s*[《〈])", "番外篇", "番外"];
const OPENER = new RegExp(`^(?:${OPENERS.join("|")}|序$)`, "u");
const CLOSER = new RegExp(`^(?:${CLOSERS.join("|")}|跋$)`, "u");
/** A number or a title may follow one of the words, set off from it; 序 and 跋 are too common in names for that. */
const OPENING = new RegExp(`^(?:${[...OPENERS, ...CLOSERS, ...EXTRAS].join("|")})(?:$|[\\s：:─—―－\\-·．.｜|（(《〈「0-9０-９一二三四五六七八九十之])`, "u");
const ALONE = /^[序跋]$/u;
const TITLE_MAX_CHARS = 30;
const SENTENCE = /[。，；！？!?…⋯]["'」』”’）)]*$/u;

const opensPart = (text: string): boolean =>
  ALONE.test(text) || (OPENING.test(text) && Array.from(text).length <= TITLE_MAX_CHARS && !SENTENCE.test(text) && !CONTENTS_ENTRY.test(text));

/**
 * Lines such as 番外 or 後記 that are no heading in a book whose chapters are, for a person to confirm:
 * a chapter may use the same words for a part of its own, which 後記 before the next chapter or 前言 after the first
 * reads as, and which goes one level lower.
 */
export function findUnnumberedHeadings(paragraphs: ParaInfo[], headings: HeadingLevel[]): HeadingLevel[] {
  if (headings.length < 2) return [];
  const level = Math.min(...headings.map((heading) => heading.level)) as HeadingLevel["level"];
  const isHeading = new Set(headings.map(({ index }) => index));
  const lines = paragraphs.filter(({ text }) => text.trim());
  // Neighbours that also read as titles make a typed list of contents.
  const isListed = (line: ParaInfo | undefined): boolean =>
    line !== undefined && !isHeading.has(line.index) && (opensPart(line.text.trim()) || chapterNumber(line.text) !== null);
  const texts = new Map(paragraphs.map(({ index, text }) => [index, text.trim()]));
  const numbered = headings
    .flatMap(({ index }) => {
      const number = chapterNumber(texts.get(index) ?? "");
      return number ? [{ index, ...number }] : [];
    })
    .sort((a, b) => a.index - b.index);
  return lines.flatMap((line, at) => {
    const text = line.text.trim();
    if (line.inTable || isHeading.has(line.index) || !opensPart(text) || isListed(lines[at - 1]) || isListed(lines[at + 1])) return [];
    const previous = numbered.filter(({ index }) => index < line.index).at(-1);
    const next = numbered.find(({ index }) => index > line.index);
    // Ahead of the chapters, a heading's own words are its entry in a list of contents.
    if (!previous && headings.some(({ index }) => index > line.index && texts.get(index) === text)) return [];
    // Numbers that start again, or another counter, begin a new volume.
    const goesOn = previous && next && next.unit === previous.unit && next.n > previous.n;
    const isWithin = (OPENER.test(text) && previous && (goesOn || !next)) || (CLOSER.test(text) && goesOn);
    return [{ index: line.index, level: isWithin ? (Math.min(level + 1, 3) as HeadingLevel["level"]) : level }];
  });
}
