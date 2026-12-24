import type { Element } from "@xmldom/xmldom";
import { bodyParagraphs, docxBody } from "./docx/body.js";
import { openDocx } from "./docx/package.js";
import { StyleResolver, styleHeadingKind } from "./docx/styles.js";
import { ancestor, contentElements, isW, leafText, paraStyleId, wChild } from "./docx/xml.js";
import type { MergeFile, MergePart, MergePlan } from "./types.js";

const TITLE_MAX_CHARS = 40;
/** The name Google Docs gives a document's tab, exported as its first heading. */
const TAB_NAME = /^(?:分頁|标签页|Tab)\s*\d+$/i;
const FRONT = /^(?:(?:[代自總总譯译原]|推薦|推荐|作者|編者|编者|新版|再版|初版)?序|前言|導[言讀論]|导[言读论]|引[言子]|緒論|绪论|楔子)/;
const BACK = /^(?:後記|后记|跋|結[語論]|结[语论]|尾聲|尾声|附錄|附录|參考|参考|鳴謝|鸣谢|致謝|致谢)/;
const OUTLINE_NAME = /^(?:(?:全書|全书)?(?:大綱|大纲|綱要|纲要)|目錄|目录|目次)$/;
/** An outline has at least this many lines, more than half of them other files' titles. */
const OUTLINE_MIN_LINES = 3;
const OUTLINE_LINE_MAX = 60;
/** A title shorter than this turns up in any text. */
const OUTLINE_TITLE_MIN = 3;

/** The text a reader sees in a paragraph, without its hidden runs. */
function visibleText(p: Element, styles: StyleResolver): string {
  const styleId = paraStyleId(p);
  let text = "";
  for (const run of contentElements(p)) {
    if (!isW(run, "r") || styles.toggle(wChild(run, "rPr"), styleId, "vanish")) continue;
    for (let child = run.firstChild; child; child = child.nextSibling) text += leafText(child) ?? (isW(child, "br") ? " " : "");
  }
  return text.replace(/\s+/g, " ").trim();
}

export interface PartTitle {
  title: string;
  from: MergePart["titleFrom"];
  /** The paragraph that is the title, null when the file name is. */
  paragraph: Element | null;
  /** Google Docs' tab names above it, which are no part of the text. */
  tabNames: Element[];
  /** The visible text of each paragraph below the tab names, blank ones left out. */
  lines: string[];
}

const baseName = (name: string): string => name.replace(/^.*[/\\]/, "").replace(/\.docx?$/i, "").trim();

/** The number a file name opens with, by its parts: 1.10 is [1, 10]. */
const NUMBER = /^\s*第?\s*(\d+(?:\.\d+)*)(?!\d)\s*[章回節节篇]?/;

/** The name less its number and extension, or the whole name where nothing else is left. */
function nameTitle(name: string): string {
  const base = baseName(name);
  return base.replace(NUMBER, "").replace(/^[\s._\-–—、:：]+/, "").trim() || base;
}

/**
 * The chapter title of one file: its first paragraph when that is a heading or short enough to be one,
 * else the file name, so that no text ever joins the chapter of the file before.
 */
export function partTitle(body: Element, styles: StyleResolver, name: string): PartTitle {
  const shown = bodyParagraphs(body)
    .map((p) => ({ p, text: visibleText(p, styles) }))
    .filter(({ text }) => text);
  const start = shown.findIndex(({ text }) => !TAB_NAME.test(text));
  const own = start < 0 ? [] : shown.slice(start);
  const tabNames = shown.slice(0, shown.length - own.length).map(({ p }) => p);
  const lines = own.map(({ text }) => text);
  const first = own[0];
  if (first && !ancestor(first.p, "tbl")) {
    const kind = styleHeadingKind(styles, paraStyleId(first.p));
    const found = { title: first.text, paragraph: first.p, tabNames, lines };
    if (kind === 1 || kind === "title") return { ...found, from: "heading" };
    if ([...first.text].length <= TITLE_MAX_CHARS && !/[。，；]$/.test(first.text)) return { ...found, from: "text" };
  }
  return { title: nameTitle(name), from: "name", paragraph: null, tabNames, lines };
}

const compareNumbers = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? -1) - (b[i] ?? -1);
    if (difference) return difference;
  }
  return 0;
};

/** The numbers skipped between two that follow each other: 7 and 9 skip 8, 1.7 and 2.1 none. */
function skipped(a: number[], b: number[]): string[] {
  const at = a.findIndex((n, i) => n !== b[i]);
  if (at < 0 || b[at] === undefined) return [];
  const count = b[at]! - a[at]! - 1;
  // A name that opens with a year or a date is no sequence.
  if (count > 20) return [];
  return Array.from({ length: Math.max(0, count) }, (_, i) => [...a.slice(0, at), a[at]! + 1 + i].join("."));
}

interface Entry extends Pick<PartTitle, "title" | "from" | "lines"> {
  index: number;
  name: string;
  number: number[] | null;
  /** Front matter 0, numbered files 1, files no rule places 2, back matter 3. */
  place: number;
}

const lettersOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "");

/** Whether most lines name another file's title, with its number or author, as in the outline of the book. */
function isOutline(lines: string[], others: string[]): boolean {
  const titles = others.filter((title) => [...title].length >= OUTLINE_TITLE_MIN);
  const naming = lines.filter((line) => {
    const letters = lettersOf(line);
    return [...line].length <= OUTLINE_LINE_MAX && titles.some((title) => letters.includes(title));
  });
  return lines.length >= OUTLINE_MIN_LINES && naming.length * 2 > lines.length;
}

/**
 * How to join the files of a book that came as one file a chapter: their order, by the numbers of the file names,
 * and each one's chapter title. Word's own temporary files are left out.
 */
export async function planMerge(files: MergeFile[]): Promise<MergePlan> {
  const entries: Entry[] = [];
  for (const [index, { name, data }] of files.entries()) {
    if (/^[~.]/.test(name.replace(/^.*[/\\]/, ""))) continue;
    const pkg = await openDocx(data, { media: false }).catch((error: Error) => {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    });
    const { title, from, lines } = partTitle(docxBody(pkg), new StyleResolver(pkg.styles), name);
    const digits = NUMBER.exec(baseName(name))?.[1];
    const number = digits === undefined ? null : digits.split(".").map(Number);
    const words = [nameTitle(name), title];
    const place = number ? 1 : words.some((word) => FRONT.test(word)) ? 0 : words.some((word) => BACK.test(word)) ? 3 : 2;
    entries.push({ index, name, title, from, lines, number, place });
  }
  entries.sort(
    (a, b) =>
      a.place - b.place ||
      (a.number && b.number ? compareNumbers(a.number, b.number) : 0) ||
      a.name.localeCompare(b.name, "zh-Hant", { numeric: true }),
  );

  const missing: string[] = [];
  const duplicates = new Set<string>();
  const numbered = entries.flatMap(({ number }) => (number ? [number] : []));
  numbered.slice(1).forEach((number, i) => {
    const before = numbered[i]!;
    if (compareNumbers(before, number) === 0) duplicates.add(number.join("."));
    else missing.push(...skipped(before, number));
  });

  const parts = entries.map((entry): MergePart => {
    const others = entries.filter((other) => other !== entry).map((other) => lettersOf(other.title));
    return {
      index: entry.index,
      name: entry.name,
      title: entry.title,
      titleFrom: entry.from,
      isOutline: OUTLINE_NAME.test(entry.title) || OUTLINE_NAME.test(nameTitle(entry.name)) || isOutline(entry.lines, others),
      isUnplaced: entry.place === 2,
    };
  });
  return { parts, missing, duplicates: [...duplicates] };
}
