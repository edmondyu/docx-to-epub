import type { ParaInfo } from "../types.js";
import { chapterNumber, type HeadingLevel } from "./chapter-numbers.js";

const WORDS = [
  "推薦序", "推荐序", "代序", "自序", "序章", "序言", "序幕", "前言", "導言", "导言", "導讀", "导读", "引子", "引言", "楔子",
  "終章", "终章", "尾聲", "尾声", "結語", "结语", "後記", "后记", "後語", "后语", "致謝", "致谢", "鳴謝", "鸣谢",
  "附錄", "附录", "外傳", "外传", "番外篇", "番外",
];
/** A number or a title may follow one of the words, set off from it; 序 and 跋 are too common in names for that. */
const OPENING = new RegExp(`^(?:${WORDS.join("|")})(?:$|[\\s：:─—―－\\-·．.｜|（(《〈「0-9０-９一二三四五六七八九十之])`, "u");
const ALONE = /^[序跋]$/u;
const TITLE_MAX_CHARS = 30;
const SENTENCE = /[。，；！？!?…⋯]["'」』”’）)]*$/u;

const opensPart = (text: string): boolean =>
  ALONE.test(text) || (OPENING.test(text) && Array.from(text).length <= TITLE_MAX_CHARS && !SENTENCE.test(text));

/**
 * Lines such as 番外 or 後記 that are no heading in a book whose chapters are, for a person to confirm:
 * a chapter may use the same words for a part of its own.
 */
export function findUnnumberedHeadings(paragraphs: ParaInfo[], headings: HeadingLevel[]): HeadingLevel[] {
  if (headings.length < 2) return [];
  const level = Math.min(...headings.map((heading) => heading.level)) as HeadingLevel["level"];
  const isHeading = new Set(headings.map(({ index }) => index));
  const lines = paragraphs.filter(({ text }) => text.trim());
  // Neighbours that also read as titles make a typed list of contents.
  const isListed = (line: ParaInfo | undefined): boolean =>
    line !== undefined && !isHeading.has(line.index) && (opensPart(line.text.trim()) || chapterNumber(line.text) !== null);
  return lines.flatMap((line, at) =>
    line.inTable || isHeading.has(line.index) || !opensPart(line.text.trim()) || isListed(lines[at - 1]) || isListed(lines[at + 1])
      ? []
      : [{ index: line.index, level }],
  );
}
