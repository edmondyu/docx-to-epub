import type { ContentsPage, ReportItem } from "../types.js";
import { isContentsTitle, LEADERS, NOTE_NUMBERS, plainMarks } from "../docx/contents.js";
import { widthOf } from "./figures.js";
import { CHAPTER_WORDING, CONTENTS_ENTRY } from "../rules/chapter-numbers.js";

export interface ContentsLine {
  text: string;
  /** Whether it heads a chapter or section. */
  isHeading: boolean;
  /** Whether it is anything but plain text, such as a picture, a table or a line with a note. */
  isOther: boolean;
  /** Whether it leads to a place in the book. */
  isLinked: () => boolean;
}

const ENTRIES_MIN = 3;
const PAGES_BETWEEN_MAX = 200;
/** A sentence's end, whatever marks or note number stand after it. */
const SENTENCE_END = /[。！？!?…⋯.][^\p{L}\p{N}]*(?:[([]\d+[)\]])?$/u;
/** A sentence's end with a number right after it, which is its note's sooner than a page. */
const NOTED_END = new RegExp(`(?:[。！？!?]|\\p{Script=Latin}\\.)["'」』”’）)】》\\]]*${NOTE_NUMBERS}$`, "u");
/** With a space between, it may be either: lists of contents have been typed so. */
const SPACED_END = /(?:[。！？!?]|\p{Script=Latin}\.)["'」』”’）)】》\]]*\s\d{1,4}$/u;
/** Lines such as a part's name may stand among the entries. */
const STRAYS_MAX = 2;
const LINE_MAX_WIDTH = 60;
/** How many lines past the end of a list to look for more of it. */
const LINES_AHEAD = 5;
/** A page number run on to the entry's words, as when its tab was lost. */
const GLUED_PAGE = /[^\d\s]\s?(\d{2,4})$/;

/** A title as a list of contents repeats it, whatever its spaces, marks and page number. */
const keyOf = (text: string): string =>
  text.replace(CONTENTS_ENTRY, "").normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/**
 * The lists of contents an author typed or Word made: a line 目錄 or 目次,
 * then short lines that repeat the book's headings or end in page numbers.
 * `missed` gets the titles of those that a sentence leaves too short to be sure of.
 */
export function findContentsPages(lines: ContentsLine[], missed: number[] = []): ContentsPage[] {
  const titles = lines.filter(({ isHeading }) => isHeading).map(({ text }) => keyOf(text));
  const repeatsTitle = (key: string): boolean => titles.some((title) => (key.length > 1 ? title.includes(key) : key !== "" && title === key));
  const pages: ContentsPage[] = [];
  let from = 0;
  while (from < lines.length) {
    const start = from;
    from += 1;
    if (lines[start]!.isOther || !isContentsTitle(lines[start]!.text)) continue;
    const seen = new Set<string>();
    let end = start;
    let strays: number[] = [];
    const within: number[] = [];
    /** Lines taken for entries by nothing but the number they end in. */
    const numbered: number[] = [];
    let isCut = false;
    let lastPage = 0;
    for (let at = start + 1; at < lines.length; at += 1) {
      const { text, isHeading, isOther } = lines[at]!;
      if (!text && !isOther) continue;
      if (isHeading || isOther || (seen.size && isContentsTitle(text))) break;
      const isEntry = CONTENTS_ENTRY.test(text);
      // Prose may end in a number too, but not after a tab or dots.
      isCut = !isEntry && widthOf(text) > LINE_MAX_WIDTH;
      if (isCut) break;
      // The same title again without a page is the chapter itself, whatever number it ends in.
      if (!isEntry && [text, text.replace(CHAPTER_WORDING, "")].some((one) => seen.has(keyOf(one)))) break;
      // Pages only go up, unlike a year or a count that a line happens to end in.
      const glued = Number(GLUED_PAGE.exec(text)?.[1] ?? 0);
      const hasPage = isEntry || (glued > 0 && glued >= lastPage && glued < lastPage + PAGES_BETWEEN_MAX);
      const plain = plainMarks(text);
      const isOwnTitle = isEntry || repeatsTitle(keyOf(plain.replace(/[\d、,–~-]+$/, "")));
      if (NOTED_END.test(plain) && !isOwnTitle) {
        isCut = true;
        break;
      }
      const page = isEntry ? Number(/\d+\s*$/.exec(text.normalize("NFKC"))?.[0] ?? 0) : glued;
      if (page && hasPage) lastPage = page;
      const key = keyOf(glued && hasPage ? text.replace(/\d+$/, "") : text);
      if (hasPage || repeatsTitle(key)) {
        seen.add(key);
        within.push(...strays, ...(SPACED_END.test(plain) && !isOwnTitle ? [at] : []));
        if (hasPage && !isOwnTitle) numbered.push(at);
        strays = [];
        end = at;
        continue;
      }
      isCut = SENTENCE_END.test(plain) && !LEADERS.test(text) && /[\p{L}\p{N}]/u.test(text);
      if (isCut || strays.push(at) > STRAYS_MAX) break;
    }
    const paragraphs = Array.from({ length: end - start + 1 }, (_, i) => start + i).filter((at) => lines[at]!.text);
    const after = lines.slice(end + 1).filter(({ text }) => text).slice(0, LINES_AHEAD);
    const next = after.findIndex(({ text }) => isContentsTitle(text));
    const isMore = (text: string): boolean => {
      const page = Number(GLUED_PAGE.exec(text)?.[1] ?? 0);
      return repeatsTitle(keyOf(text)) || (page > 0 && page >= lastPage && page < lastPage + PAGES_BETWEEN_MAX && !NOTED_END.test(plainMarks(text)));
    };
    const ahead = (next < 0 ? after : after.slice(0, next))
      .filter(({ text, isHeading }) => CONTENTS_ENTRY.test(text) || (isCut && !isHeading && isMore(text)));
    if (seen.size < ENTRIES_MIN) {
      if (isCut && seen.size + ahead.length >= ENTRIES_MIN) missed.push(start);
      continue;
    }
    // Where most entries are typed so, it says nothing about any one of them.
    const unsure = new Set(numbered.length * 2 > paragraphs.length - 1 ? within : [...within, ...numbered]);
    pages.push({
      paragraphs,
      lines: paragraphs.map((at) => lines[at]!.text),
      strays: paragraphs.filter((at) => unsure.has(at) && /[\p{L}\p{N}]/u.test(lines[at]!.text)),
      isPartial: ahead.length > 0,
      isTitleOnly: false,
      hasLinks: paragraphs.filter((at) => lines[at]!.isLinked()).length * 2 > paragraphs.length - 1,
    });
    from = end + 1;
  }
  return pages;
}

const LINES_SHOWN = 20;

/** Asks about the lists of contents found, or says they are gone. */
export function contentsItems(found: ContentsPage[], isDropped: boolean | undefined, missed: number[] = []): ReportItem[] {
  if (isDropped === false) return [];
  const unclear = missed.map((paragraph): ReportItem => ({
    level: "yellow",
    code: "contents-page-unclear",
    message: "這裡似有目錄，但其中夾着句子，未能確定目錄到哪裡為止，已全部保留；如不需要，請在 Word 刪去",
    paragraph,
  }));
  const pages = found.filter(({ isTitleOnly }) => isDropped || !isTitleOnly);
  const left: ReportItem[] = found.filter((page) => !pages.includes(page)).map(({ paragraphs, lines: [title] }) => ({
    level: "yellow",
    code: "contents-title-left",
    message: "Word 自動產生的目錄已移除，其上的短行可能是目錄的標題，仍留在書內；可選擇刪去",
    paragraph: paragraphs[0]!,
    detail: title!,
  }));
  if (!pages.length) return [...left, ...unclear];
  const lines = pages.flatMap((page) => page.lines).map((line) => line.replace(/\s+/g, " "));
  // Lines that are gone are all named, as nothing else shows what went.
  const shown = isDropped ? lines.length : LINES_SHOWN;
  const more = lines.length - shown;
  const detail = [...lines.slice(0, shown), ...(more > 0 ? [`另有 ${more} 行`] : [])].join("\n");
  const partial: ReportItem[] = pages.filter(({ isPartial }) => isPartial).map(({ paragraphs, lines: own }) => ({
    level: "yellow",
    code: "contents-page-partial",
    message: isDropped ? "原稿的目錄可能未刪齊，其後的行仍像目錄，請在 Word 核對" : "原稿的目錄可能未認齊，其後的行仍像目錄，選擇刪去時會留下，請在 Word 核對",
    paragraph: paragraphs.at(-1)!,
    detail: `最後認到的一行：${own.at(-1)!.replace(/\s+/g, " ")}`,
  }));
  const strays: ReportItem[] = pages.filter((page) => page.strays.length).map((page) => ({
    level: "yellow",
    code: "contents-page-strays",
    message: isDropped ? "目錄中間有些行沒有頁碼，或只有行末的數字像頁碼，又不重複章名，已隨目錄刪去，請核對是否屬於目錄" : "目錄中間有些行沒有頁碼，或只有行末的數字像頁碼，又不重複章名，選擇刪去時會一併刪去，請核對是否屬於目錄",
    paragraph: page.strays[0]!,
    detail: page.strays.map((at) => page.lines[page.paragraphs.indexOf(at)]!.replace(/\s+/g, " ")).join("\n"),
  }));
  return isDropped
    ? [{ level: "green", code: "contents-page-dropped", message: `已按選擇刪去原稿內的目錄（${lines.length} 行），由電子書目錄代替`, detail }, ...strays, ...partial, ...unclear]
    : [{ level: "yellow", code: "contents-page-kept", message: `原稿內有目錄頁，${pages.every(({ hasLinks }) => hasLinks) ? "可以點按，但" : ""}頁碼在電子書不適用；電子書另有目錄，可選擇刪去`, paragraph: pages[0]!.paragraphs[0]!, detail }, ...strays, ...partial, ...left, ...unclear];
}
