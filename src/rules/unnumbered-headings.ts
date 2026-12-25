import { withoutTitleMarks } from "../text/title-marks.js";
import type { ParaInfo } from "../types.js";
import { CONTENTS_ENTRY, chapterNumber, isEndMark, type HeadingLevel } from "./chapter-numbers.js";

const OPENERS = [
  "推薦序", "推荐序", "代序", "自序", "序章", "序言", "序幕", "前言", "導言", "导言", "導讀", "导读", "引子", "引言", "楔子",
];
const CLOSERS = [
  "終章", "终章", "尾聲", "尾声", "結語", "结语", "後記", "后记", "後語", "后语", "後話", "后话", "最終回", "最终回", "最終章", "最终章", "致謝", "致谢", "鳴謝", "鸣谢",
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

/** Whether a line reads as the title of a preface, an afterword or the like. */
export const opensPart = (text: string): boolean =>
  ALONE.test(text) || (OPENING.test(text) && Array.from(text).length <= TITLE_MAX_CHARS && !SENTENCE.test(text) && !CONTENTS_ENTRY.test(text));

/** Lines such as 番外 or 後記 that are no heading, less those of a typed list of contents. */
export function unnumberedLines(paragraphs: ParaInfo[], headings: HeadingLevel[]): ParaInfo[] {
  const isHeading = new Set(headings.map(({ index }) => index));
  const lines = paragraphs.filter(({ text }) => text.trim());
  // Neighbours that also read as titles make a typed list of contents.
  const isListed = (line: ParaInfo | undefined): boolean =>
    line !== undefined && !isHeading.has(line.index) && (opensPart(withoutTitleMarks(line.text)) || chapterNumber(line.text) !== null);
  const texts = new Map(paragraphs.map(({ index, text }) => [index, text.trim()]));
  const firstNumbered = Math.min(...headings.filter(({ index }) => chapterNumber(texts.get(index) ?? "")).map(({ index }) => index));
  return lines.filter((line, at) => {
    const text = line.text.trim();
    if (line.inTable || isHeading.has(line.index) || !opensPart(withoutTitleMarks(text)) || isEndMark(withoutTitleMarks(text)) || isListed(lines[at - 1]) || isListed(lines[at + 1])) return false;
    // Ahead of the chapters, a heading's own words are its entry in a list of contents.
    return line.index > firstNumbered || !headings.some(({ index }) => index > line.index && texts.get(index) === text);
  });
}

/**
 * Lines such as 番外 or 後記 that are no heading in a book whose chapters are, for a person to confirm:
 * a chapter may use the same words for a part of its own, which 後記 before the next chapter or 前言 after the first
 * reads as, and which goes one level lower.
 */
export function findUnnumberedHeadings(paragraphs: ParaInfo[], headings: HeadingLevel[]): HeadingLevel[] {
  if (headings.length < 2) return [];
  const level = Math.min(...headings.map((heading) => heading.level)) as HeadingLevel["level"];
  const texts = new Map(paragraphs.map(({ index, text }) => [index, text.trim()]));
  const ordered = [...headings]
    .sort((a, b) => a.index - b.index)
    .map((heading) => ({ ...heading, number: chapterNumber(texts.get(heading.index) ?? "") }));
  const numbered = ordered.flatMap(({ number, ...heading }) => (number ? [{ ...heading, ...number }] : []));

  /** The level of the numbered chapters or volumes that go on around a line, null where none do. */
  const levelAround = (index: number): HeadingLevel["level"] | null => {
    let above = Infinity;
    for (const next of numbered.filter((heading) => heading.index > index)) {
      // Only what stands above the ones already looked at holds the line too.
      if (next.level >= above) continue;
      above = next.level;
      const previous = numbered.filter((heading) => heading.index < index && heading.level === next.level).at(-1);
      // Numbers that start again, or a heading above them, begin a new volume.
      const isSplit = ordered.some((h) => previous && h.index > previous.index && h.index < next.index && h.level < next.level);
      if (previous?.unit === next.unit && next.n > previous.n && !isSplit) return next.level;
    }
    return null;
  };
  const below = (above: number): HeadingLevel["level"] => Math.min(above + 1, 3) as HeadingLevel["level"];
  const levelOf = (text: string, index: number): HeadingLevel["level"] => {
    const around = levelAround(index);
    const isOpener = OPENER.test(text);
    if (around !== null) return isOpener || CLOSER.test(text) ? below(around) : around;
    if (!isOpener) return level;
    const next = numbered.find((heading) => heading.index > index);
    // Under a volume, numbered or not, it is one of the volume's chapters.
    const nearest = ordered.filter((heading) => heading.index < index).at(-1);
    if (!next) {
      // A section numbered 第一節 is no more than the end of the chapter around it.
      const holder = /^[節节]$/.test(nearest?.number?.unit ?? "")
        ? ordered.filter((heading) => heading.index < nearest!.index && heading.level < nearest!.level).at(-1) ?? nearest
        : nearest;
      return holder ? below(holder.level) : level;
    }
    return nearest && next.level > nearest.level ? next.level : level;
  };

  return unnumberedLines(paragraphs, headings).map(({ index, text }) => ({ index, level: levelOf(withoutTitleMarks(text), index) }));
}
